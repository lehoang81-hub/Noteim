/**
 * P1 Phase 1.12 — Máy chủ ủy quyền OAuth 2.1 tối giản cho Noteim MCP.
 *
 * Quy tắc bảo mật cứng:
 * - Access token, refresh token, và authorization code KHÔNG BAO GIỜ lưu bản rõ (chỉ lưu SHA-256).
 * - Mã `code` dùng một lần (cập nhật nguyên tử `used_at IS NULL`), hết hạn 10 phút, gắn PKCE S256.
 * - Refresh token xoay vòng trong MỘT giao dịch (`db.transaction`); phát hiện dùng lại token cũ -> thu hồi TOÀN BỘ chuỗi (`family_id`).
 * - Danh sách trắng `redirect_uri` nghiêm ngặt (Claude, ChatGPT chính thức, loopback RFC 8252).
 * - Kiểm tra `resource` (RFC 8707) khớp chính xác `<origin>/api/mcp` nếu client gửi.
 * - Giới hạn tần suất IP trên cả `/api/oauth/register` và `/api/oauth/token`.
 * - Không ghi token, mã code, hay nội dung buổi vào log / audit_log.
 */
import { randomUUID } from "node:crypto";
import { and, desc, eq, gt, isNotNull, isNull, lt, or, sql } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/lib/db";
import { withReadRetry } from "@/lib/db/with-retry";
import { mcpAuthCodes, mcpClients, mcpTokens, users } from "@/lib/db/schema";
import { recordAuditLog } from "@/lib/data/server/audit";
import { ApiError, ensureUserWorkspace, type ServerContext } from "@/lib/data/server/context";
import { hitRateLimit } from "@/lib/data/server/rate-limit";

import {
  generateOpaqueToken,
  hashOpaqueToken,
  hasRequiredScope,
  isAllowedRedirectUri,
  isValidMcpResource,
  isValidPkceChallenge,
  MCP_ACCESS_TOKEN_TTL_MS,
  MCP_AUTH_CODE_TTL_MS,
  MCP_ERROR_CODES,
  MCP_REFRESH_TOKEN_TTL_MS,
  MCP_SCOPE_READ,
  verifyPkceS256,
} from "./security";

const REGISTER_RATE_MAX = 20;
const REGISTER_RATE_WINDOW_MS = 60 * 60 * 1000; // 20 client/giờ/IP
const TOKEN_RATE_MAX = 60;
const TOKEN_RATE_WINDOW_MS = 10 * 60 * 1000; // 60 lượt/10 phút/IP
const LAST_USED_THROTTLE_MS = 5 * 60 * 1000; // chỉ ghi last_used_at nếu cách > 5 phút
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function getServerOrigin(request: Request): string {
  const fwdProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const fwdHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  if (fwdProto && fwdHost && (fwdProto === "https" || fwdProto === "http")) {
    return `${fwdProto}://${fwdHost}`;
  }
  try {
    return new URL(request.url).origin;
  } catch {
    return process.env.NEXTAUTH_URL?.replace(/\/+$/, "") || "http://127.0.0.1:3000";
  }
}

export function getOriginFromHeaders(hdrs: Headers): string {
  const fwdProto = hdrs.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const fwdHost = hdrs.get("x-forwarded-host")?.split(",")[0]?.trim();
  if (fwdProto && fwdHost && (fwdProto === "https" || fwdProto === "http")) {
    return `${fwdProto}://${fwdHost}`;
  }
  const host = hdrs.get("host")?.trim();
  if (host) {
    const proto = host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https";
    return `${proto}://${host}`;
  }
  return process.env.NEXTAUTH_URL?.replace(/\/+$/, "") || "http://localhost:3000";
}

function getClientIpHash(request: Request): string {
  const rawIp =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    "unknown";
  return hashOpaqueToken(rawIp).slice(0, 16);
}

/** Kiểm tra giới hạn tần suất theo IP trên `/api/oauth/token` (60 lượt / 10 phút). */
export async function checkOAuthTokenRateLimit(request: Request): Promise<void> {
  if (!isDatabaseConfigured()) return;
  const ipHash = getClientIpHash(request);
  const allowed = await hitRateLimit(`mcp:tok:${ipHash}`, TOKEN_RATE_MAX, TOKEN_RATE_WINDOW_MS);
  if (!allowed) {
    throw new ApiError(429, MCP_ERROR_CODES.RATE_LIMITED, "rate_limited");
  }
}

export type RegisteredMcpClient = {
  client_id: string;
  client_name: string;
  redirect_uris: string[];
  grant_types: string[];
  response_types: string[];
  token_endpoint_auth_method: "none";
  client_id_issued_at: number;
};

/** RFC 7591 — Đăng ký client động với danh sách trắng redirect_uri và giới hạn theo IP. */
export async function registerMcpClient(
  request: Request,
  body: unknown,
): Promise<RegisteredMcpClient> {
  if (!isDatabaseConfigured()) {
    throw new ApiError(503, MCP_ERROR_CODES.SERVER_ERROR, "service_unavailable");
  }

  const ipHash = getClientIpHash(request);
  const allowed = await hitRateLimit(`mcp:reg:${ipHash}`, REGISTER_RATE_MAX, REGISTER_RATE_WINDOW_MS);
  if (!allowed) {
    throw new ApiError(429, MCP_ERROR_CODES.RATE_LIMITED, "rate_limited");
  }

  if (!body || typeof body !== "object") {
    throw new ApiError(400, MCP_ERROR_CODES.INVALID_REQUEST, "invalid_request");
  }
  const obj = body as Record<string, unknown>;

  const rawUris = obj.redirect_uris;
  if (!Array.isArray(rawUris) || rawUris.length === 0 || rawUris.length > 10) {
    throw new ApiError(400, MCP_ERROR_CODES.INVALID_REDIRECT_URI, "invalid_redirect_uri");
  }

  const redirectUris: string[] = [];
  for (const item of rawUris) {
    if (typeof item !== "string" || !isAllowedRedirectUri(item)) {
      throw new ApiError(400, MCP_ERROR_CODES.INVALID_REDIRECT_URI, "invalid_redirect_uri");
    }
    if (!redirectUris.includes(item)) redirectUris.push(item);
  }

  const rawName = typeof obj.client_name === "string" ? obj.client_name.trim() : "";
  const clientName = (rawName || "MCP Client").slice(0, 100);
  const clientId = `mcp_${generateOpaqueToken(18)}`;
  const now = new Date();

  const db = getDb();
  // Ép kiểu jsonb tường minh để đảm bảo jsonb_typeof(redirect_uris) luôn là 'array' trên mọi driver
  await db.insert(mcpClients).values({
    clientId,
    clientName,
    redirectUris: sql`${JSON.stringify(redirectUris)}::jsonb` as unknown as string[],
    createdAt: now,
  });

  return {
    client_id: clientId,
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    client_id_issued_at: Math.floor(now.getTime() / 1000),
  };
}

export type ValidatedAuthorizeRequest = {
  clientId: string;
  clientName: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  scope: string;
  resource: string | null;
};

/** Kiểm tra toàn bộ tham số GET /authorize & POST /api/oauth/authorize. */
export async function validateAuthorizeRequest(
  params: {
    response_type?: string | null;
    client_id?: string | null;
    redirect_uri?: string | null;
    state?: string | null;
    code_challenge?: string | null;
    code_challenge_method?: string | null;
    scope?: string | null;
    resource?: string | null;
  },
  serverOrigin: string,
): Promise<ValidatedAuthorizeRequest> {
  if (!isDatabaseConfigured()) {
    throw new ApiError(503, MCP_ERROR_CODES.SERVER_ERROR, "service_unavailable");
  }
  if (params.response_type !== "code") {
    throw new ApiError(400, MCP_ERROR_CODES.INVALID_REQUEST, "invalid_response_type");
  }
  const clientId = params.client_id?.trim() ?? "";
  if (!clientId || clientId.length > 120) {
    throw new ApiError(400, MCP_ERROR_CODES.INVALID_CLIENT, "invalid_client");
  }
  const redirectUri = params.redirect_uri ?? "";
  if (!isAllowedRedirectUri(redirectUri)) {
    throw new ApiError(400, MCP_ERROR_CODES.INVALID_REDIRECT_URI, "invalid_redirect_uri");
  }
  const state = params.state?.trim() ?? "";
  if (!state || state.length > 512) {
    throw new ApiError(400, MCP_ERROR_CODES.INVALID_REQUEST, "missing_state");
  }
  if (!isValidPkceChallenge(params.code_challenge_method, params.code_challenge)) {
    throw new ApiError(400, MCP_ERROR_CODES.INVALID_REQUEST, "pkce_s256_required");
  }
  if (!isValidMcpResource(params.resource, serverOrigin)) {
    throw new ApiError(400, MCP_ERROR_CODES.INVALID_TARGET, "invalid_target");
  }

  const rawScope = (params.scope ?? "").trim();
  if (rawScope) {
    const requestedScopes = rawScope.split(/\s+/).filter(Boolean);
    const hasInvalid = requestedScopes.some((s) => s !== MCP_SCOPE_READ);
    if (hasInvalid || !requestedScopes.includes(MCP_SCOPE_READ)) {
      throw new ApiError(400, MCP_ERROR_CODES.INVALID_SCOPE, "invalid_scope");
    }
  }

  const db = getDb();
  const client = (
    await db.select().from(mcpClients).where(eq(mcpClients.clientId, clientId)).limit(1)
  )[0];
  if (!client) {
    throw new ApiError(400, MCP_ERROR_CODES.INVALID_CLIENT, "invalid_client");
  }
  // Lớp đọc phòng thủ thứ 2 (dữ liệu chuẩn trong DB luôn là jsonb array)
  const storedUris = Array.isArray(client.redirectUris)
    ? client.redirectUris
    : typeof client.redirectUris === "string"
      ? (JSON.parse(client.redirectUris) as unknown)
      : [];
  if (!Array.isArray(storedUris) || !storedUris.includes(redirectUri)) {
    throw new ApiError(400, MCP_ERROR_CODES.INVALID_REDIRECT_URI, "redirect_uri_mismatch");
  }

  const resource = params.resource?.trim() ? params.resource.trim() : null;

  return {
    clientId: client.clientId,
    clientName: client.clientName,
    redirectUri,
    state,
    codeChallenge: params.code_challenge!,
    scope: MCP_SCOPE_READ,
    resource,
  };
}

/** Cấp mã ủy quyền dùng một lần (hết hạn 10 phút), chỉ lưu SHA-256 trong DB. */
export async function issueMcpAuthCode(
  ctx: ServerContext,
  req: ValidatedAuthorizeRequest,
): Promise<string> {
  const db = getDb();
  const rawCode = generateOpaqueToken(32);
  const codeHash = hashOpaqueToken(rawCode);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + MCP_AUTH_CODE_TTL_MS);

  await db.insert(mcpAuthCodes).values({
    codeHash,
    clientId: req.clientId,
    userId: ctx.userId,
    codeChallenge: req.codeChallenge,
    redirectUri: req.redirectUri,
    scope: req.scope,
    resource: req.resource,
    expiresAt,
    usedAt: null,
    createdAt: now,
  });

  await recordAuditLog({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    action: "mcp_authorized",
    targetType: "mcp_client",
    targetId: req.clientId,
    meta: { scope: req.scope },
  });

  return rawCode;
}

export type OAuthTokenResponse = {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
};

/** Đổi authorization code + PKCE S256 verifier lấy cặp access/refresh token. */
export async function exchangeMcpAuthCode(
  params: {
    code?: string | null;
    client_id?: string | null;
    redirect_uri?: string | null;
    code_verifier?: string | null;
    resource?: string | null;
  },
  serverOrigin: string,
): Promise<OAuthTokenResponse> {
  if (!isDatabaseConfigured()) {
    throw new ApiError(503, MCP_ERROR_CODES.SERVER_ERROR, "service_unavailable");
  }
  const rawCode = params.code?.trim() ?? "";
  const clientId = params.client_id?.trim() ?? "";
  const redirectUri = params.redirect_uri ?? "";
  const verifier = params.code_verifier?.trim() ?? "";

  if (!rawCode || !clientId || !redirectUri || !verifier) {
    throw new ApiError(400, MCP_ERROR_CODES.INVALID_REQUEST, "invalid_request");
  }
  if (!isValidMcpResource(params.resource, serverOrigin)) {
    throw new ApiError(400, MCP_ERROR_CODES.INVALID_TARGET, "invalid_target");
  }

  const db = getDb();
  const codeHash = hashOpaqueToken(rawCode);
  const now = new Date();

  // Dùng một lần NGUYÊN TỬ: chỉ 1 request duy nhất đánh dấu được used_at
  const [claimed] = await db
    .update(mcpAuthCodes)
    .set({ usedAt: now })
    .where(
      and(
        eq(mcpAuthCodes.codeHash, codeHash),
        isNull(mcpAuthCodes.usedAt),
        gt(mcpAuthCodes.expiresAt, now),
      ),
    )
    .returning();

  if (!claimed) {
    throw new ApiError(400, MCP_ERROR_CODES.INVALID_GRANT, "invalid_grant");
  }
  if (claimed.clientId !== clientId || claimed.redirectUri !== redirectUri) {
    throw new ApiError(400, MCP_ERROR_CODES.INVALID_GRANT, "invalid_grant");
  }
  if (claimed.resource && params.resource?.trim() && claimed.resource !== params.resource.trim()) {
    throw new ApiError(400, MCP_ERROR_CODES.INVALID_TARGET, "invalid_target");
  }
  if (!verifyPkceS256(verifier, claimed.codeChallenge)) {
    throw new ApiError(400, MCP_ERROR_CODES.INVALID_GRANT, "invalid_grant");
  }

  const accessToken = generateOpaqueToken(32);
  const refreshToken = generateOpaqueToken(32);
  const familyId = randomUUID();
  const expiresAt = new Date(now.getTime() + MCP_ACCESS_TOKEN_TTL_MS);
  const refreshExpiresAt = new Date(now.getTime() + MCP_REFRESH_TOKEN_TTL_MS);

  await db.insert(mcpTokens).values({
    accessTokenHash: hashOpaqueToken(accessToken),
    refreshTokenHash: hashOpaqueToken(refreshToken),
    familyId,
    clientId: claimed.clientId,
    userId: claimed.userId,
    scope: claimed.scope,
    resource: claimed.resource ?? (params.resource?.trim() || null),
    expiresAt,
    refreshExpiresAt,
    revokedAt: null,
    rotatedAt: null,
    lastUsedAt: null,
    createdAt: now,
  });

  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: Math.floor(MCP_ACCESS_TOKEN_TTL_MS / 1000),
    refresh_token: refreshToken,
    scope: claimed.scope,
  };
}

/**
 * Xoay vòng refresh token trong MỘT giao dịch (`db.transaction`).
 * Nếu phát hiện refresh token đã xoay vòng hoặc đã thu hồi được gửi lại -> thu hồi TOÀN BỘ chuỗi `family_id`.
 */
export async function rotateMcpRefreshToken(
  params: {
    refresh_token?: string | null;
    client_id?: string | null;
    resource?: string | null;
  },
  serverOrigin: string,
): Promise<OAuthTokenResponse> {
  if (!isDatabaseConfigured()) {
    throw new ApiError(503, MCP_ERROR_CODES.SERVER_ERROR, "service_unavailable");
  }
  const rawRefresh = params.refresh_token?.trim() ?? "";
  const clientId = params.client_id?.trim() ?? "";
  if (!rawRefresh || !clientId) {
    throw new ApiError(400, MCP_ERROR_CODES.INVALID_REQUEST, "invalid_request");
  }
  if (!isValidMcpResource(params.resource, serverOrigin)) {
    throw new ApiError(400, MCP_ERROR_CODES.INVALID_TARGET, "invalid_target");
  }

  const db = getDb();
  const refreshHash = hashOpaqueToken(rawRefresh);
  const now = new Date();

  const existing = (
    await db
      .select()
      .from(mcpTokens)
      .where(eq(mcpTokens.refreshTokenHash, refreshHash))
      .limit(1)
  )[0];

  if (!existing || existing.clientId !== clientId) {
    throw new ApiError(400, MCP_ERROR_CODES.INVALID_GRANT, "invalid_grant");
  }

  // Phát hiện dùng lại token cũ đã xoay vòng hoặc đã thu hồi -> thu hồi cả chuỗi family_id!
  if (existing.revokedAt !== null || existing.rotatedAt !== null) {
    await db
      .update(mcpTokens)
      .set({ revokedAt: now })
      .where(and(eq(mcpTokens.familyId, existing.familyId), isNull(mcpTokens.revokedAt)));
    throw new ApiError(400, MCP_ERROR_CODES.INVALID_GRANT, "invalid_grant");
  }

  if (existing.refreshExpiresAt <= now) {
    throw new ApiError(400, MCP_ERROR_CODES.INVALID_GRANT, "invalid_grant");
  }

  const nextAccess = generateOpaqueToken(32);
  const nextRefresh = generateOpaqueToken(32);
  const expiresAt = new Date(now.getTime() + MCP_ACCESS_TOKEN_TTL_MS);
  const refreshExpiresAt = new Date(now.getTime() + MCP_REFRESH_TOKEN_TTL_MS);

  // Đánh dấu token cũ đã xoay vòng + chèn token mới trong CÙNG 1 giao dịch
  const rotatedOk = await db.transaction(async (tx) => {
    const [marked] = await tx
      .update(mcpTokens)
      .set({ rotatedAt: now })
      .where(
        and(
          eq(mcpTokens.id, existing.id),
          isNull(mcpTokens.rotatedAt),
          isNull(mcpTokens.revokedAt),
        ),
      )
      .returning({ id: mcpTokens.id });

    if (!marked) {
      return false;
    }

    await tx.insert(mcpTokens).values({
      accessTokenHash: hashOpaqueToken(nextAccess),
      refreshTokenHash: hashOpaqueToken(nextRefresh),
      familyId: existing.familyId,
      clientId: existing.clientId,
      userId: existing.userId,
      scope: existing.scope,
      resource: existing.resource,
      expiresAt,
      refreshExpiresAt,
      revokedAt: null,
      rotatedAt: null,
      lastUsedAt: null,
      createdAt: now,
    });
    return true;
  });

  if (!rotatedOk) {
    await db
      .update(mcpTokens)
      .set({ revokedAt: now })
      .where(and(eq(mcpTokens.familyId, existing.familyId), isNull(mcpTokens.revokedAt)));
    throw new ApiError(400, MCP_ERROR_CODES.INVALID_GRANT, "invalid_grant");
  }

  return {
    access_token: nextAccess,
    token_type: "Bearer",
    expires_in: Math.floor(MCP_ACCESS_TOKEN_TTL_MS / 1000),
    refresh_token: nextRefresh,
    scope: existing.scope,
  };
}

export type AuthenticatedMcpCaller = {
  userId: string;
  email: string;
  displayName: string | null;
  plan: "free" | "pro";
  workspaceId: string;
  tokenId: string;
  familyId: string;
  clientId: string;
  scope: string;
};

/**
 * Xác thực Bearer token gửi tới `/api/mcp`.
 * Trả về thông tin người dùng hoặc `null` nếu token thiếu / sai / hết hạn / bị thu hồi / thiếu scope.
 */
export async function authenticateMcpBearer(request: Request): Promise<AuthenticatedMcpCaller | null> {
  if (!isDatabaseConfigured()) return null;
  const authHeader = request.headers.get("authorization") ?? "";
  const m = /^Bearer\s+([^\s]+)$/i.exec(authHeader.trim());
  if (!m?.[1]) return null;

  const rawToken = m[1];
  if (rawToken.length < 20 || rawToken.length > 512) return null;

  const db = getDb();
  const accessHash = hashOpaqueToken(rawToken);
  const now = new Date();

  const row = (
    await withReadRetry(
      (d) =>
        d
          .select({
            tokenId: mcpTokens.id,
            familyId: mcpTokens.familyId,
            clientId: mcpTokens.clientId,
            userId: mcpTokens.userId,
            scope: mcpTokens.scope,
            expiresAt: mcpTokens.expiresAt,
            revokedAt: mcpTokens.revokedAt,
            rotatedAt: mcpTokens.rotatedAt,
            lastUsedAt: mcpTokens.lastUsedAt,
            email: users.email,
            displayName: users.displayName,
            plan: users.plan,
          })
          .from(mcpTokens)
          .innerJoin(users, eq(mcpTokens.userId, users.id))
          .where(eq(mcpTokens.accessTokenHash, accessHash))
          .limit(1),
      { label: "mcp.tokenLookup" },
    )
  )[0];

  if (!row) return null;
  if (row.revokedAt !== null || row.rotatedAt !== null) return null;
  if (row.expiresAt <= now) return null;
  if (!hasRequiredScope(row.scope, MCP_SCOPE_READ)) return null;

  // Chờ cập nhật last_used_at (tránh bị bỏ rơi trên serverless), chỉ ghi nếu giá trị cũ cách > 5 phút
  const shouldTouch =
    !row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > LAST_USED_THROTTLE_MS;
  if (shouldTouch) {
    try {
      await db.update(mcpTokens).set({ lastUsedAt: now }).where(eq(mcpTokens.id, row.tokenId));
    } catch {
      // Lỗi cập nhật dấu thời gian không được làm hỏng lệnh đọc của người dùng
    }
  }

  const ctx = await ensureUserWorkspace(row.userId, row.email ?? "");

  return {
    userId: row.userId,
    email: row.email ?? "",
    displayName: row.displayName ?? null,
    plan: row.plan === "pro" ? "pro" : "free",
    workspaceId: ctx.workspaceId,
    tokenId: row.tokenId,
    familyId: row.familyId,
    clientId: row.clientId,
    scope: row.scope,
  };
}

export type McpConnectionItem = {
  family_id: string;
  client_id: string;
  client_name: string;
  scope: string;
  created_at: string;
  last_used_at: string | null;
};

/** Liệt kê các kết nối MCP đang hoạt động của chính người dùng (gom theo family_id). */
export async function listUserMcpConnections(userId: string): Promise<McpConnectionItem[]> {
  const db = getDb();
  const rows = await db
    .select({
      familyId: mcpTokens.familyId,
      clientId: mcpTokens.clientId,
      clientName: mcpClients.clientName,
      scope: mcpTokens.scope,
      createdAt: sql<Date>`min(${mcpTokens.createdAt})`,
      lastUsedAt: sql<Date | null>`max(${mcpTokens.lastUsedAt})`,
    })
    .from(mcpTokens)
    .innerJoin(mcpClients, eq(mcpTokens.clientId, mcpClients.clientId))
    .where(and(eq(mcpTokens.userId, userId), isNull(mcpTokens.revokedAt)))
    .groupBy(mcpTokens.familyId, mcpTokens.clientId, mcpClients.clientName, mcpTokens.scope)
    .orderBy(desc(sql`min(${mcpTokens.createdAt})`));

  return rows.map((r) => ({
    family_id: r.familyId,
    client_id: r.clientId,
    client_name: r.clientName,
    scope: r.scope,
    created_at: new Date(r.createdAt).toISOString(),
    last_used_at: r.lastUsedAt ? new Date(r.lastUsedAt).toISOString() : null,
  }));
}

/** Thu hồi ngay lập tức cả access token và refresh token thuộc family_id của chính người dùng. */
export async function revokeUserMcpConnection(ctx: ServerContext, familyId: string): Promise<void> {
  if (!UUID_RE.test(familyId)) {
    throw new ApiError(404, MCP_ERROR_CODES.NOT_FOUND, "Không tìm thấy kết nối này.");
  }
  const db = getDb();
  const now = new Date();
  const updated = await db
    .update(mcpTokens)
    .set({ revokedAt: now })
    .where(
      and(
        eq(mcpTokens.familyId, familyId),
        eq(mcpTokens.userId, ctx.userId),
        isNull(mcpTokens.revokedAt),
      ),
    )
    .returning({ id: mcpTokens.id, clientId: mcpTokens.clientId });

  if (updated.length === 0) {
    throw new ApiError(404, MCP_ERROR_CODES.NOT_FOUND, "Không tìm thấy kết nối này.");
  }

  await recordAuditLog({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    action: "mcp_revoked",
    targetType: "mcp_connection",
    targetId: familyId,
    meta: { client_id: updated[0]!.clientId, tokens_revoked: updated.length },
  });
}

/**
 * Dọn dẹp định kỳ cho cron hằng ngày `/api/cron/audio-expiry` (không thêm lịch cron mới):
 * - Xóa mã ủy quyền (`mcp_auth_codes`) hết hạn quá 1 ngày.
 * - Xóa client đăng ký động (`mcp_clients`) tạo quá 7 ngày mà chưa từng phát sinh token.
 */
export async function cleanupExpiredMcpOAuth(): Promise<{
  deletedCodes: number;
  deletedClients: number;
  deletedTokens: number;
}> {
  if (!isDatabaseConfigured()) return { deletedCodes: 0, deletedClients: 0, deletedTokens: 0 };
  const db = getDb();
  const now = Date.now();
  const codeCutoff = new Date(now - 24 * 60 * 60 * 1000);
  const clientCutoff = new Date(now - 7 * 24 * 60 * 60 * 1000);

  const deletedCodes = await db
    .delete(mcpAuthCodes)
    .where(lt(mcpAuthCodes.expiresAt, codeCutoff))
    .returning({ codeHash: mcpAuthCodes.codeHash });

  const deletedClients = await db
    .delete(mcpClients)
    .where(
      and(
        lt(mcpClients.createdAt, clientCutoff),
        sql`NOT EXISTS (SELECT 1 FROM "noteim"."mcp_tokens" t WHERE t.client_id = ${mcpClients.clientId})`,
        sql`NOT EXISTS (SELECT 1 FROM "noteim"."mcp_auth_codes" c WHERE c.client_id = ${mcpClients.clientId})`,
      ),
    )
    .returning({ clientId: mcpClients.clientId });

  // Mỗi lần xoay refresh tạo thêm một dòng: xóa dòng token đã vô dụng để bảng không phình mãi.
  // Giữ dòng đã xoay tới khi refresh hết hạn (cần cho phát hiện dùng lại), dòng bị thu hồi giữ thêm 7 ngày.
  const tokenExpiredCutoff = new Date(now - 24 * 60 * 60 * 1000);
  const tokenRevokedCutoff = new Date(now - 7 * 24 * 60 * 60 * 1000);
  const deletedTokens = await db
    .delete(mcpTokens)
    .where(
      or(
        lt(mcpTokens.refreshExpiresAt, tokenExpiredCutoff),
        and(isNotNull(mcpTokens.revokedAt), lt(mcpTokens.revokedAt, tokenRevokedCutoff)),
      ),
    )
    .returning({ id: mcpTokens.id });

  return {
    deletedCodes: deletedCodes.length,
    deletedClients: deletedClients.length,
    deletedTokens: deletedTokens.length,
  };
}

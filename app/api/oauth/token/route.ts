/**
 * OAuth 2.1 Token Endpoint — POST /api/oauth/token (P1 Phase 1.12).
 * Hỗ trợ `authorization_code` (PKCE S256) và `refresh_token` (xoay vòng + phát hiện dùng lại).
 * Chấp nhận cả `application/x-www-form-urlencoded` (chuẩn RFC 6749) và `application/json`.
 */
import { ApiError } from "@/lib/data/server/context";
import {
  checkOAuthTokenRateLimit,
  exchangeMcpAuthCode,
  getServerOrigin,
  rotateMcpRefreshToken,
} from "@/lib/mcp/oauth";
import { MCP_ERROR_CODES } from "@/lib/mcp/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function parseTokenBody(request: Request): Promise<Record<string, string>> {
  const ct = (request.headers.get("content-type") ?? "").toLowerCase();
  if (ct.includes("application/json")) {
    const raw = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!raw || typeof raw !== "object") return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (typeof v === "string") out[k] = v;
    }
    return out;
  }
  const text = await request.text().catch(() => "");
  const params = new URLSearchParams(text);
  const out: Record<string, string> = {};
  for (const [k, v] of params.entries()) {
    out[k] = v;
  }
  return out;
}

/** Log chẩn đoán an toàn: chỉ mã lỗi cố định và cờ có/không, KHÔNG ghi mã, token, verifier hay giá trị resource. */
function logTokenEvent(
  event: "ok" | "fail",
  request: Request,
  extra: { status: number; code?: string; grant?: string; hasResource?: boolean; clientPrefix?: string },
) {
  try {
    console.info(
      "[oauth/token]",
      JSON.stringify({
        event,
        ...extra,
        contentType: (request.headers.get("content-type") ?? "").split(";")[0].slice(0, 60),
      }),
    );
  } catch {
    // log không bao giờ được làm hỏng phản hồi
  }
}

export async function POST(request: Request) {
  const headers: Record<string, string> = {
    "Cache-Control": "no-store",
    Pragma: "no-cache",
  };
  let grantForLog = "";
  let resourceForLog = false;
  let clientForLog = "";
  try {
    await checkOAuthTokenRateLimit(request);
    const serverOrigin = getServerOrigin(request);
    const body = await parseTokenBody(request);
    const grantType = body.grant_type ?? "";
    grantForLog = grantType.slice(0, 30);
    resourceForLog = Boolean(body.resource);
    clientForLog = (body.client_id ?? "").slice(0, 8);

    if (grantType === "authorization_code") {
      const result = await exchangeMcpAuthCode(
        {
          code: body.code,
          client_id: body.client_id,
          redirect_uri: body.redirect_uri,
          code_verifier: body.code_verifier,
          resource: body.resource,
        },
        serverOrigin,
      );
      logTokenEvent("ok", request, { status: 200, grant: grantForLog, hasResource: resourceForLog, clientPrefix: clientForLog });
      return Response.json(result, { status: 200, headers });
    }

    if (grantType === "refresh_token") {
      const result = await rotateMcpRefreshToken(
        {
          refresh_token: body.refresh_token,
          client_id: body.client_id,
          resource: body.resource,
        },
        serverOrigin,
      );
      return Response.json(result, { status: 200, headers });
    }

    logTokenEvent("fail", request, { status: 400, code: MCP_ERROR_CODES.UNSUPPORTED_GRANT_TYPE, grant: grantForLog, hasResource: resourceForLog, clientPrefix: clientForLog });
    return Response.json(
      { error: MCP_ERROR_CODES.UNSUPPORTED_GRANT_TYPE },
      { status: 400, headers },
    );
  } catch (err) {
    const failBase = { grant: grantForLog, hasResource: resourceForLog, clientPrefix: clientForLog };
    logTokenEvent("fail", request, {
      ...failBase,
      status: err instanceof ApiError ? err.status : 500,
      code: err instanceof ApiError ? err.code : "server_error",
    });
    if (err instanceof ApiError) {
      if (err.status === 429) headers["Retry-After"] = "600";
      return Response.json({ error: err.code }, { status: err.status, headers });
    }
    return Response.json({ error: MCP_ERROR_CODES.SERVER_ERROR }, { status: 500, headers });
  }
}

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

export async function POST(request: Request) {
  const headers: Record<string, string> = {
    "Cache-Control": "no-store",
    Pragma: "no-cache",
  };
  try {
    await checkOAuthTokenRateLimit(request);
    const serverOrigin = getServerOrigin(request);
    const body = await parseTokenBody(request);
    const grantType = body.grant_type ?? "";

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

    return Response.json(
      { error: MCP_ERROR_CODES.UNSUPPORTED_GRANT_TYPE },
      { status: 400, headers },
    );
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.status === 429) headers["Retry-After"] = "600";
      return Response.json({ error: err.code }, { status: err.status, headers });
    }
    return Response.json({ error: MCP_ERROR_CODES.SERVER_ERROR }, { status: 500, headers });
  }
}

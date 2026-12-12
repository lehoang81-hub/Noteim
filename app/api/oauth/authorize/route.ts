/**
 * POST /api/oauth/authorize — Xử lý quyết định Cho phép / Từ chối từ trang đồng ý `/authorize`.
 * - Yêu cầu phiên đăng nhập Noteim (`requireContext`).
 * - Kiểm tra Origin cùng nguồn (chống CSRF).
 * - Trả URL chuyển hướng kèm `iss` (RFC 9207) và `state`.
 */
import { z } from "zod";

import { ApiError, requireContext, routeHandler } from "@/lib/data/server/context";
import { getServerOrigin, issueMcpAuthCode, validateAuthorizeRequest } from "@/lib/mcp/oauth";
import { MCP_ERROR_CODES } from "@/lib/mcp/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ConsentBodySchema = z
  .object({
    decision: z.enum(["approve", "deny"]),
    response_type: z.string(),
    client_id: z.string(),
    redirect_uri: z.string(),
    state: z.string(),
    code_challenge: z.string(),
    code_challenge_method: z.string(),
    scope: z.string().optional(),
    resource: z.string().nullable().optional(),
  })
  .strict();

export const POST = routeHandler(async (request: Request) => {
  const ctx = await requireContext();
  const serverOrigin = getServerOrigin(request);

  // Chống CSRF: yêu cầu Origin (hoặc Sec-Fetch-Site) phải cùng nguồn với Noteim
  const reqOrigin = request.headers.get("origin");
  if (reqOrigin && reqOrigin !== serverOrigin) {
    throw new ApiError(403, MCP_ERROR_CODES.INVALID_ORIGIN, "invalid_origin");
  }

  const raw = await request.json().catch(() => null);
  const parsed = ConsentBodySchema.safeParse(raw);
  if (!parsed.success) {
    throw new ApiError(400, MCP_ERROR_CODES.INVALID_REQUEST, "invalid_request");
  }

  const validated = await validateAuthorizeRequest(parsed.data, serverOrigin);
  const target = new URL(validated.redirectUri);
  target.searchParams.set("state", validated.state);
  target.searchParams.set("iss", serverOrigin);

  if (parsed.data.decision === "deny") {
    target.searchParams.set("error", MCP_ERROR_CODES.ACCESS_DENIED);
    return Response.json(
      { redirect_to: target.toString() },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const code = await issueMcpAuthCode(ctx, validated);
  target.searchParams.set("code", code);

  return Response.json(
    { redirect_to: target.toString() },
    { headers: { "Cache-Control": "no-store" } },
  );
});

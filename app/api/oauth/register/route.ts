/**
 * RFC 7591 — Đăng ký client động cho Noteim MCP (P1 Phase 1.12).
 * Chỉ chấp nhận redirect_uris trong danh sách cho phép nghiêm ngặt + giới hạn theo IP.
 */
import { ApiError } from "@/lib/data/server/context";
import { registerMcpClient } from "@/lib/mcp/oauth";
import { MCP_ERROR_CODES } from "@/lib/mcp/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const registered = await registerMcpClient(request, body);
    return Response.json(registered, {
      status: 201,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    if (err instanceof ApiError) {
      const headers: Record<string, string> = { "Cache-Control": "no-store" };
      if (err.status === 429) headers["Retry-After"] = "3600";
      return Response.json(
        { error: err.code },
        { status: err.status, headers },
      );
    }
    return Response.json(
      { error: MCP_ERROR_CODES.SERVER_ERROR },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}

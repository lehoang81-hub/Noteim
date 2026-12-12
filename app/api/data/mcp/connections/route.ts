/**
 * GET /api/data/mcp/connections — Liệt kê các kết nối MCP đang hoạt động của chính người dùng (P1 Phase 1.12).
 */
import { requireContext, routeHandler } from "@/lib/data/server/context";
import { listUserMcpConnections } from "@/lib/mcp/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = routeHandler(async () => {
  const ctx = await requireContext();
  const connections = await listUserMcpConnections(ctx.userId);
  return Response.json(
    { connections },
    { headers: { "Cache-Control": "no-store" } },
  );
});

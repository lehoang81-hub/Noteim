/**
 * DELETE /api/data/mcp/connections/[familyId] — Thu hồi ngay kết nối MCP của chính người dùng (P1 Phase 1.12).
 */
import { requireContext, routeHandler } from "@/lib/data/server/context";
import { revokeUserMcpConnection } from "@/lib/mcp/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ familyId: string }> };

export const DELETE = routeHandler(async (_request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { familyId } = await params;
  await revokeUserMcpConnection(ctx, familyId);
  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
});

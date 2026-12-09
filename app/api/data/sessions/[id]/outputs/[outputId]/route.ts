/**
 * P1 Phase 1.2 — DELETE /api/data/sessions/[id]/outputs/[outputId].
 * Chỉ chủ buổi xóa được (401/403/404).
 */
import { routeHandler, requireContext } from "@/lib/data/server/context";
import { deleteSessionOutput } from "@/lib/data/server/outputs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; outputId: string }> };

export const DELETE = routeHandler(async (_request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id, outputId } = await params;
  await deleteSessionOutput(ctx, id, outputId);
  return Response.json({ ok: true });
});

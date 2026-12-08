/**
 * DELETE /api/data/share/[id] — thu hồi link chia sẻ (chỉ chủ buổi, ghi audit_log).
 */
import { requireContext, routeHandler } from "@/lib/data/server/context";
import { revokeShareLink } from "@/lib/data/server/share";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const DELETE = routeHandler(
  async (_request: Request, { params }: { params: Promise<{ id: string }> }) => {
    const ctx = await requireContext();
    const { id } = await params;
    await revokeShareLink(ctx, id);
    return Response.json({ ok: true });
  },
);

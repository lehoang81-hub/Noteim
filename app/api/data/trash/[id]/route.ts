/**
 * P1 Phase 1.4 Phần A — Xóa vĩnh viễn ngay một buổi đang ở trong Thùng rác.
 * Chỉ chủ buổi (401/403/404); xóa R2 bằng deleteObjectStrict trước, R2 lỗi thì giữ buổi.
 */
import { requireContext, routeHandler } from "@/lib/data/server/context";
import { hardDeleteTrashedSession } from "@/lib/data/server/trash-purge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const DELETE = routeHandler(async (_request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id } = await params;
  await hardDeleteTrashedSession(ctx, id);
  return Response.json({ ok: true });
});

/**
 * P1 Phase 1.9 (M5) — Xóa một thiết bị nhận Web Push theo id.
 * 401 chưa đăng nhập; 403 người khác; 404 không tồn tại; 503 thiếu VAPID.
 */
import { requireContext, routeHandler } from "@/lib/data/server/context";
import { deletePushSubscriptionById } from "@/lib/data/server/push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const DELETE = routeHandler(async (_request: Request, ctxRoute: { params: Promise<{ id: string }> }) => {
  const ctx = await requireContext();
  const { id } = await ctxRoute.params;
  const result = await deletePushSubscriptionById(ctx, id);
  return Response.json(result);
});

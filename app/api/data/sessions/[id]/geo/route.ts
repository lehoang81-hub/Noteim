/**
 * P1 Phase 1.1 — Geo-Voice Note: cập nhật hoặc xóa vị trí của buổi ghi âm.
 * - Chỉ chủ buổi mới gọi được (401 chưa đăng nhập, 403 chưa đồng ý điều khoản hoặc không phải chủ, 404 không thấy buổi).
 * - DELETE xóa sạch cả 5 cột geo_lat, geo_lng, geo_accuracy_m, geo_captured_at, geo_label.
 */
import { routeHandler, requireContext } from "@/lib/data/server/context";
import { geoPatchSchema } from "@/lib/data/server/geo-schema";
import { clearSessionGeo, updateSession } from "@/lib/data/server/sessions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const PATCH = routeHandler(async (request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id } = await params;
  let body;
  try {
    body = geoPatchSchema.parse(await request.json());
  } catch {
    return Response.json(
      { error: "bad_request", message: "Tọa độ hoặc thông tin vị trí không hợp lệ" },
      { status: 400 },
    );
  }
  await updateSession(ctx, id, body);
  return Response.json({ ok: true });
});

export const DELETE = routeHandler(async (_request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id } = await params;
  await clearSessionGeo(ctx, id);
  return Response.json({ ok: true });
});

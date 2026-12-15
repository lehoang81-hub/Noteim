/**
 * Việc 5 (sau #132) — GET /api/data/dashboard/team?range=week|month
 * Tổng quan nhóm: chỉ Chủ, Quản trị trong không gian Nhóm (sai vai trò →
 * forbidden); mức dùng theo người tính cả buổi riêng tư của từng người nhưng
 * CHỈ trả số lượng (docs/08 phần B) — không lộ tiêu đề/nội dung.
 */
import { routeHandler, requireContext } from "@/lib/data/server/context";
import { getTeamDashboard } from "@/lib/data/server/dashboard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = routeHandler(async (request: Request) => {
  const ctx = await requireContext();
  const rangeParam = new URL(request.url).searchParams.get("range");
  const range = rangeParam === "month" ? "month" : "week";
  const data = await getTeamDashboard(ctx, range);
  return Response.json(data);
});

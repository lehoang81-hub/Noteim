/**
 * Việc 5 (sau #132) — GET /api/data/dashboard?range=week|month
 * Tổng quan của người dùng trong không gian hiện tại, tính bằng truy vấn gộp
 * (lib/data/server/dashboard.ts). Buổi nhạy cảm ẩn khỏi MCP không đưa nội
 * dung quyết định vào kết quả.
 */
import { routeHandler, requireContext } from "@/lib/data/server/context";
import { getDashboard } from "@/lib/data/server/dashboard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = routeHandler(async (request: Request) => {
  const ctx = await requireContext();
  const rangeParam = new URL(request.url).searchParams.get("range");
  const range = rangeParam === "month" ? "month" : "week";
  const data = await getDashboard(ctx, range);
  return Response.json({ dashboard: data });
});

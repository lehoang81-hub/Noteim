import { ApiError, requireContext, routeHandler } from "@/lib/data/server/context";
import { isAdminEmail } from "@/lib/data/server/beta";
import { getAdminCostAndErrorMetrics } from "@/lib/data/server/ai-usage";
import { getLatestBackupStatus } from "@/lib/data/server/backup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = routeHandler(async (req: Request) => {
  const ctx = await requireContext();
  if (!isAdminEmail(ctx.email)) {
    throw new ApiError(403, "forbidden", "Chỉ quản trị viên mới truy cập được mục này.");
  }
  const url = new URL(req.url);
  const daysParam = Number(url.searchParams.get("days") ?? "14");
  const days = Number.isFinite(daysParam) ? daysParam : 14;
  const [metrics, latestBackup] = await Promise.all([
    getAdminCostAndErrorMetrics(days),
    getLatestBackupStatus().catch(() => null),
  ]);
  return Response.json(
    { ...metrics, latest_backup: latestBackup },
    { headers: { "Cache-Control": "no-store" } },
  );
});

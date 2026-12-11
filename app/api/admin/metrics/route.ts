import { ApiError, requireContext, routeHandler } from "@/lib/data/server/context";
import { isAdminEmail } from "@/lib/data/server/beta";
import { getAdminCostAndErrorMetrics } from "@/lib/data/server/ai-usage";
import { getLatestBackupFailure, getLatestBackupStatus } from "@/lib/data/server/backup";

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
  const [metrics, latestBackup, latestFailure] = await Promise.all([
    getAdminCostAndErrorMetrics(days),
    getLatestBackupStatus().catch(() => null),
    getLatestBackupFailure().catch(() => null),
  ]);
  // Chỉ báo lỗi khi lần lỗi mới hơn lần sao lưu thành công gần nhất.
  const backupError =
    latestFailure && (!latestBackup || Date.parse(latestFailure.at) > Date.parse(latestBackup.at)) ? latestFailure : null;
  return Response.json(
    { ...metrics, latest_backup: latestBackup, latest_backup_error: backupError },
    { headers: { "Cache-Control": "no-store" } },
  );
});

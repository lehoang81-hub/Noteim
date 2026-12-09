/**
 * P1 Phase 1.4 Phần A — Liệt kê các buổi đã xóa mềm trong Thùng rác của chính người dùng.
 * 401 chưa đăng nhập.
 */
import { requireContext, routeHandler } from "@/lib/data/server/context";
import { listTrashedSessions } from "@/lib/data/server/trash-purge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = routeHandler(async () => {
  const ctx = await requireContext();
  const result = await listTrashedSessions(ctx);
  return Response.json(result);
});

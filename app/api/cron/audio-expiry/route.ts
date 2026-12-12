/**
 * C1-04 yêu cầu 5 — cron xóa băng hết hạn (chạy hằng ngày qua Vercel Crons,
 * khai báo trong vercel.json).
 *
 * Quét các buổi `storage_status = 'full'` có băng trên R2 (audio_path dạng
 * u/…) mà `audio_expires_at` đã quá hạn: DeleteObject trên R2 rồi đặt
 * `storage_status = 'essence_only'` — GIỮ NGUYÊN bản chữ (transcript, tóm
 * tắt, biên bản, việc cần làm). R2 Lifecycle là lưới an toàn thêm một lớp.
 *
 * Bảo vệ: header `Authorization: Bearer ${CRON_SECRET}` bắt buộc khi đặt
 * CRON_SECRET; production thiếu CRON_SECRET thì từ chối luôn (không chạy
 * máy dọn đập trộm).
 */
import { and, isNotNull, like, lt, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { sessions } from "@/lib/db/schema";
import { pruneOldAppErrors } from "@/lib/data/server/beta";
import { deleteObjectSafe, isAudioObjectKey, r2Mode } from "@/lib/data/server/r2";
import { purgeExpiredTrashSessions } from "@/lib/data/server/trash-purge";
import { retryDueWebhookDeliveries } from "@/lib/data/server/webhook-delivery";
import { classifyBackupError, runDailyBackup } from "@/lib/data/server/backup";
import { recordAppError } from "@/lib/data/server/beta";
import { cleanupExpiredMcpOAuth } from "@/lib/mcp/oauth";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  const authorized = secret
    ? (request.headers.get("authorization") ?? "") === `Bearer ${secret}`
    : process.env.VERCEL_ENV !== "production";
  if (!authorized) {
    return Response.json({ error: "unauthorized", message: "Thiếu hoặc sai CRON_SECRET" }, { status: 401 });
  }

  // Dọn nhật ký lỗi ứng dụng cũ hơn 30 ngày (P0 Phase 0.4) — luôn chạy kể cả khi chưa nối R2
  const prunedErrors = await pruneOldAppErrors(30).catch(() => 0);

  // Dọn mã ủy quyền MCP hết hạn quá 1 ngày và client không có token quá 7 ngày (P1.12 B10)
  let mcpCleanup: Awaited<ReturnType<typeof cleanupExpiredMcpOAuth>> | { error: string };
  try {
    mcpCleanup = await cleanupExpiredMcpOAuth();
  } catch (err) {
    console.error("[cron/audio-expiry] dọn dẹp MCP OAuth lỗi", err instanceof Error ? err.message : err);
    mcpCleanup = { error: "mcp_cleanup_failed" };
  }

  // Thử lại webhook đến hạn (P1 Phase 1.4 — tối đa 5 lần, bọc try/catch để không chặn phần khác)
  let webhooks: Awaited<ReturnType<typeof retryDueWebhookDeliveries>> | { error: string };
  try {
    webhooks = await retryDueWebhookDeliveries();
  } catch (err) {
    console.error("[cron/audio-expiry] thử lại webhook lỗi", err instanceof Error ? err.message : err);
    webhooks = { error: "webhook_retry_failed" };
  }

  // Sao lưu logic hằng ngày mã hóa AES-256-GCM (P1 Phase 1.8 M8 — bọc try/catch riêng)
  let backup: Awaited<ReturnType<typeof runDailyBackup>> | { error: string; kind?: string };
  try {
    backup = await runDailyBackup();
  } catch (err) {
    console.error("[cron/audio-expiry] sao lưu hằng ngày lỗi", err instanceof Error ? err.message : err);
    const kind = classifyBackupError(err);
    // Ghi app_errors để /admin cảnh báo (mã cố định, không kèm thông điệp thô hay dữ liệu).
    await recordAppError({
      source: "server",
      route: "/api/cron/audio-expiry",
      code: "backup_failed",
      message: `Sao lưu hằng ngày thất bại (${kind}).`,
      meta: { kind },
    }).catch(() => undefined);
    backup = { error: "backup_failed", kind };
  }

  if (r2Mode() === null) {
    return Response.json(
      { error: "storage_not_configured", message: "Chưa cấu hình kho R2", prunedErrors, mcpCleanup, webhooks, backup },
      { status: 503 },
    );
  }

  // Dọn vĩnh viễn buổi đã xóa mềm quá TRASH_RETENTION_DAYS (mặc định 30 ngày — P1.3 A1)
  // Lỗi ở bước dọn thùng rác không được chặn việc xóa âm thanh hết hạn phía dưới.
  let trash: Awaited<ReturnType<typeof purgeExpiredTrashSessions>> | { error: string };
  try {
    trash = await purgeExpiredTrashSessions();
  } catch (err) {
    console.error("[cron/audio-expiry] dọn thùng rác lỗi", err instanceof Error ? err.message : err);
    trash = { error: "trash_purge_failed" };
  }

  const db = getDb();
  const due = await db
    .select({ id: sessions.id, audioPath: sessions.audioPath })
    .from(sessions)
    .where(
      and(
        eq(sessions.storageStatus, "full"),
        isNotNull(sessions.audioExpiresAt),
        lt(sessions.audioExpiresAt, new Date()),
        like(sessions.audioPath, "u/%"),
      ),
    );

  let swept = 0;
  let failed = 0;
  for (const row of due) {
    try {
      if (row.audioPath !== null && isAudioObjectKey(row.audioPath)) {
        await deleteObjectSafe(row.audioPath);
      }
      await db
        .update(sessions)
        .set({ storageStatus: "essence_only", audioPath: null, audioExpiresAt: null, sizeBytes: 0 })
        .where(eq(sessions.id, row.id));
      swept += 1;
    } catch {
      failed += 1; // không ghi chi tiết — tránh lộ dữ liệu
    }
  }

  return Response.json({ swept, failed, checked: due.length, prunedErrors, mcpCleanup, trash, webhooks, backup });
}

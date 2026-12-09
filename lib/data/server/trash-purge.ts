/**
 * Dọn thùng rác tự động sau N ngày (P1 Phase 1.3 — Phần A1).
 *
 * Quy tắc:
 * - Hằng số thời hạn đặt một chỗ, đọc qua biến môi trường `TRASH_RETENTION_DAYS` (mặc định 30).
 * - Chỉ quét buổi đã xóa mềm (`deleted_at IS NOT NULL`) cũ hơn `TRASH_RETENTION_DAYS` ngày.
 * - Xử lý theo lô (mặc định 200 buổi/lần) để không quá thời gian chạy cron trên Vercel Hobby.
 * - Nếu còn khóa âm thanh R2 (`u/...`), xóa R2 trước bằng `deleteObjectStrict`:
 *   buổi nào R2 báo lỗi thì bỏ qua (KHÔNG xóa dòng DB khi âm thanh còn), để lần cron sau thử lại.
 * - Xóa hẳn dòng `noteim.sessions` để cascade dọn `transcript_segments`, `session_details`,
 *   `action_items`, `session_outputs`, `share_links`, v.v.
 * - Ghi `audit_log` (`trash_purged`) tổng số buổi đã dọn.
 */
import { and, asc, eq, isNotNull, lt } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { sessions } from "@/lib/db/schema";

import { recordAuditLog } from "./audit";
import { deleteObjectStrict, isAudioObjectKey } from "./r2";

export const DEFAULT_TRASH_RETENTION_DAYS = 30;
export const DEFAULT_TRASH_PURGE_BATCH = 200;

export function trashRetentionDays(): number {
  const raw = process.env.TRASH_RETENTION_DAYS;
  if (!raw) return DEFAULT_TRASH_RETENTION_DAYS;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_TRASH_RETENTION_DAYS;
  return parsed;
}

export type TrashPurgeResult = {
  purged: number;
  r2Failed: number;
  dbFailed: number;
  checked: number;
  retentionDays: number;
};

export async function purgeExpiredTrashSessions(opts?: {
  batchSize?: number;
  now?: Date;
  deleteAudio?: (key: string) => Promise<void>;
}): Promise<TrashPurgeResult> {
  const db = getDb();
  const retentionDays = trashRetentionDays();
  const batchSize = Math.max(1, Math.min(500, opts?.batchSize ?? DEFAULT_TRASH_PURGE_BATCH));
  const now = opts?.now ?? new Date();
  const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);
  const deleteAudio = opts?.deleteAudio ?? deleteObjectStrict;

  const due = await db
    .select({ id: sessions.id, audioPath: sessions.audioPath })
    .from(sessions)
    .where(and(isNotNull(sessions.deletedAt), lt(sessions.deletedAt, cutoff)))
    .orderBy(asc(sessions.deletedAt))
    .limit(batchSize);

  let purged = 0;
  let r2Failed = 0;
  let dbFailed = 0;

  for (const row of due) {
    if (row.audioPath !== null && isAudioObjectKey(row.audioPath)) {
      try {
        await deleteAudio(row.audioPath);
      } catch {
        r2Failed += 1;
        continue; // Không xóa dòng DB khi tệp âm thanh R2 chưa xóa được
      }
    }
    try {
      await db.delete(sessions).where(eq(sessions.id, row.id));
      purged += 1;
    } catch (err) {
      // Một dòng lỗi (ví dụ khóa ngoại lạ) không được chặn cả lô và phần còn lại của cron.
      dbFailed += 1;
      console.error("[trash-purge] xóa dòng thất bại", row.id, err instanceof Error ? err.message : err);
    }
  }

  if (purged > 0 || r2Failed > 0 || dbFailed > 0) {
    await recordAuditLog({
      workspaceId: null,
      actorUserId: null,
      action: "trash_purged",
      targetType: "system",
      targetId: "trash",
      meta: {
        purged,
        r2_failed: r2Failed,
        db_failed: dbFailed,
        checked: due.length,
        retention_days: retentionDays,
      },
    });
  }

  return { purged, r2Failed, dbFailed, checked: due.length, retentionDays };
}

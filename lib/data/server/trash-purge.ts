/**
 * Dọn thùng rác tự động sau N ngày & thao tác màn Thùng rác (P1 Phase 1.3 & 1.4 Phần A).
 *
 * Quy tắc:
 * - Hằng số thời hạn đặt một chỗ, đọc qua biến môi trường `TRASH_RETENTION_DAYS` (mặc định 30).
 * - Cả cron dọn tự động lẫn API xóa vĩnh viễn ngay đều dùng chung `hardDeleteSessionRow`:
 *   xóa R2 trước bằng `deleteObjectStrict`, R2 lỗi thì KHÔNG xóa dòng DB.
 * - Xóa hẳn dòng `noteim.sessions` để cascade dọn `transcript_segments`, `session_details`,
 *   `action_items`, `session_outputs`, `intents`, `share_links`, v.v.
 * - Ghi `audit_log` (`trash_purged`).
 */
import { and, asc, desc, eq, isNotNull, lt } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { sessions } from "@/lib/db/schema";

import { recordAuditLog } from "./audit";
import { ApiError, type ServerContext } from "./context";
import { deleteObjectStrict, isAudioObjectKey } from "./r2";
import { getOwnedSessionRow } from "./sessions";

export const DEFAULT_TRASH_RETENTION_DAYS = 30;
export const DEFAULT_TRASH_PURGE_BATCH = 200;

export function trashRetentionDays(): number {
  const raw = process.env.TRASH_RETENTION_DAYS;
  if (!raw) return DEFAULT_TRASH_RETENTION_DAYS;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_TRASH_RETENTION_DAYS;
  return parsed;
}

export function computeDaysRemaining(deletedAt: Date, retentionDays: number, now = new Date()): number {
  const expiresMs = deletedAt.getTime() + retentionDays * 86_400_000;
  return Math.max(0, Math.ceil((expiresMs - now.getTime()) / 86_400_000));
}

export type TrashedSessionItem = {
  id: string;
  title: string;
  duration_sec: number;
  deleted_at: string;
  days_remaining: number;
};

export type TrashListResult = {
  items: TrashedSessionItem[];
  retention_days: number;
};

export type HardDeleteOutcome = "deleted" | "r2_failed" | "db_failed";

/**
 * Logic dùng chung cho cả cron lẫn nút "Xóa vĩnh viễn ngay":
 * 1. Nếu còn khóa âm thanh R2 (`u/...`), xóa R2 trước bằng `deleteObjectStrict`.
 * 2. R2 lỗi -> trả `"r2_failed"`, KHÔNG xóa dòng DB.
 * 3. Xóa hẳn dòng `noteim.sessions` (cascade toàn bộ dữ liệu con).
 */
export async function hardDeleteSessionRow(
  row: { id: string; audioPath: string | null },
  deleteAudio: (key: string) => Promise<void> = deleteObjectStrict,
): Promise<HardDeleteOutcome> {
  if (row.audioPath !== null && isAudioObjectKey(row.audioPath)) {
    try {
      await deleteAudio(row.audioPath);
    } catch {
      return "r2_failed";
    }
  }
  try {
    const db = getDb();
    await db.delete(sessions).where(eq(sessions.id, row.id));
    return "deleted";
  } catch (err) {
    console.error("[trash-purge] xóa dòng thất bại", row.id, err instanceof Error ? err.message : err);
    return "db_failed";
  }
}

export async function listTrashedSessions(ctx: ServerContext): Promise<TrashListResult> {
  const db = getDb();
  const retentionDays = trashRetentionDays();
  const now = new Date();

  const rows = await db
    .select({
      id: sessions.id,
      title: sessions.title,
      durationSec: sessions.durationSec,
      deletedAt: sessions.deletedAt,
    })
    .from(sessions)
    .where(and(eq(sessions.userId, ctx.userId), isNotNull(sessions.deletedAt)))
    .orderBy(desc(sessions.deletedAt))
    .limit(200);

  return {
    items: rows
      .filter((r): r is typeof r & { deletedAt: Date } => r.deletedAt !== null)
      .map((r) => ({
        id: r.id,
        title: r.title,
        duration_sec: r.durationSec,
        deleted_at: r.deletedAt.toISOString(),
        days_remaining: computeDaysRemaining(r.deletedAt, retentionDays, now),
      })),
    retention_days: retentionDays,
  };
}

export async function hardDeleteTrashedSession(ctx: ServerContext, sessionId: string): Promise<void> {
  const row = await getOwnedSessionRow(ctx, sessionId, { allowDeleted: true });
  if (row.deletedAt === null) {
    throw new ApiError(404, "not_found", "Buổi này không nằm trong thùng rác.");
  }

  const outcome = await hardDeleteSessionRow({ id: row.id, audioPath: row.audioPath });
  if (outcome === "r2_failed") {
    throw new ApiError(502, "r2_delete_failed", "Không xóa được tệp âm thanh trên kho lưu trữ. Buổi vẫn được giữ lại.");
  }
  if (outcome === "db_failed") {
    throw new ApiError(500, "delete_failed", "Không xóa vĩnh viễn được buổi ghi lúc này.");
  }

  await recordAuditLog({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    action: "trash_purged",
    targetType: "session",
    targetId: row.id,
    meta: { manual: true },
  });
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
    const outcome = await hardDeleteSessionRow(row, deleteAudio);
    if (outcome === "deleted") purged += 1;
    else if (outcome === "r2_failed") r2Failed += 1;
    else dbFailed += 1;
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

/**
 * Dịch vụ máy chủ cho khung đầu ra có cấu trúc (`noteim.session_outputs` — P1 Phase 1.2).
 *
 * Quy tắc:
 * - Chỉ chủ buổi mới xem/tạo/xóa được (403 người khác, 404 không thấy buổi/đầu ra).
 * - Tạo theo YÊU CẦU (không sinh sẵn).
 * - Cache theo `input_hash` = sha256(bản chữ hiện tại + kind + version schema):
 *   nếu đã có bản `ready` cùng hash thì trả lại ngay, không gọi Gemini và không trừ lượt.
 * - Hạn mức đếm SỐ LẦN GỌI AI (thành công lẫn thất bại) mỗi buổi, theo `PLAN_LIMITS.outputsPerSession`;
 *   xóa đầu ra không trả lại lượt; thêm trần 40 lần/giờ mỗi người dùng cho mọi gói.
 * - Lỗi Gemini/JSON hỏng lưu bản ghi `status = "failed"` kèm `error_code`, KHÔNG làm hỏng buổi
 *   (lượt thất bại VẪN bị tính, vì đã tốn một lần gọi AI).
 * - Ghi `audit_log` (`output_created`, `output_deleted`).
 */
import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { sessionOutputs, shareRateLimits, transcriptSegments, users, type SessionOutputRow } from "@/lib/db/schema";
import {
  ActionItemsOutputDataSchema,
  MeetingMinutesMetaSchema,
  MeetingMinutesOutputDataSchema,
  type CreateOutputOptions,
  type CreateSessionOutputResult,
  type OutputKind,
  type SessionOutputData,
  type SessionOutputRecord,
  type SessionOutputsListResult,
} from "@/lib/outputs/types";

import { recordAuditLog } from "./audit";
import { ApiError, type ServerContext } from "./context";
import { planLimitsFor } from "./monthly-quota";
import { hitRateLimit } from "./rate-limit";
import { getOutputSpec, type OutputTranscriptSegment } from "./outputs-ai";
import { getOwnedSessionRow } from "./sessions";

export function computeOutputInputHash(
  segments: OutputTranscriptSegment[],
  kind: OutputKind,
  version: number,
  options?: CreateOutputOptions,
): string {
  const payload =
    kind === "meeting_minutes"
      ? JSON.stringify({
          kind,
          version,
          template: options?.template ?? "agency",
          segments: segments.map((s) => [s.id, s.speaker_id, s.text.trim()]),
        })
      : JSON.stringify({
          kind,
          version,
          segments: segments.map((s) => [s.id, s.speaker_id, s.text.trim()]),
        });
  return createHash("sha256").update(payload).digest("hex").slice(0, 32);
}

/**
 * Hạn mức đếm theo SỐ LẦN GỌI AI THẬT (cả thành công lẫn thất bại), lưu trong bộ đếm nguyên tử
 * `share_rate_limits`. Xóa đầu ra KHÔNG trả lại lượt; request song song không vượt được trần.
 */
const OUTPUT_ATTEMPT_WINDOW_MS = 100 * 365 * 24 * 60 * 60 * 1000; // coi như vĩnh viễn cho mỗi buổi
const OUTPUT_USER_HOURLY_MAX = 40;
const OUTPUT_USER_WINDOW_MS = 60 * 60 * 1000;
/** Dòng `pending` quá thời gian này coi như đã hỏng (hàm bị Vercel cắt giữa chừng). */
const PENDING_STALE_MS = 3 * 60 * 1000;

/** Mã lỗi cố định được phép trả về client; mọi lỗi khác quy về `ai_failed`. */
const ALLOWED_ERROR_CODES = new Set([
  "ai_failed",
  "ai_timeout",
  "gemini_call_failed",
  "gemini_invalid_json",
  "gemini_schema_invalid",
  "gemini_fake_failed",
]);

function safeErrorCode(err: unknown): string {
  if (err instanceof ApiError) return ALLOWED_ERROR_CODES.has(err.code) ? err.code : "ai_failed";
  if (err instanceof Error && ALLOWED_ERROR_CODES.has(err.message)) return err.message;
  return "ai_failed";
}

function sessionAttemptKey(userId: string, sessionId: string): string {
  return `out:s:${userId}:${sessionId}`;
}

async function readSessionAttempts(userId: string, sessionId: string): Promise<number> {
  const db = getDb();
  const row = (
    await db
      .select({ attempts: shareRateLimits.attempts })
      .from(shareRateLimits)
      .where(eq(shareRateLimits.key, sessionAttemptKey(userId, sessionId)))
      .limit(1)
  )[0];
  return row?.attempts ?? 0;
}

function toRecord(row: SessionOutputRow): SessionOutputRecord {
  if (row.status === "pending" && Date.now() - row.updatedAt.getTime() > PENDING_STALE_MS) {
    return { ...toRecordRaw(row), status: "failed", error_code: "ai_timeout" };
  }
  return toRecordRaw(row);
}

function parseOutputData(kind: OutputKind, raw: unknown): SessionOutputData | null {
  if (!raw) return null;
  if (kind === "meeting_minutes") {
    const parsed = MeetingMinutesOutputDataSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  }
  const parsed = ActionItemsOutputDataSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function toRecordRaw(row: SessionOutputRow): SessionOutputRecord {
  const kind = row.kind as OutputKind;
  return {
    id: row.id,
    session_id: row.sessionId,
    kind,
    data: parseOutputData(kind, row.data),
    version: row.version,
    input_hash: row.inputHash,
    status: (row.status as SessionOutputRecord["status"]) ?? "pending",
    error_code: row.errorCode ?? null,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

async function getUserOutputLimit(userId: string): Promise<number | null> {
  const db = getDb();
  const row = (await db.select({ plan: users.plan }).from(users).where(eq(users.id, userId)).limit(1))[0];
  return planLimitsFor(row?.plan ?? "free").outputsPerSession;
}

export async function listSessionOutputs(
  ctx: ServerContext,
  sessionId: string,
): Promise<SessionOutputsListResult> {
  await getOwnedSessionRow(ctx, sessionId);
  const db = getDb();
  const rows = await db
    .select()
    .from(sessionOutputs)
    .where(and(eq(sessionOutputs.sessionId, sessionId), eq(sessionOutputs.userId, ctx.userId)))
    .orderBy(desc(sessionOutputs.createdAt));
  const limit = await getUserOutputLimit(ctx.userId);
  const attempts = await readSessionAttempts(ctx.userId, sessionId);
  const usedCount = limit === null ? attempts : Math.min(attempts, limit);
  return {
    outputs: rows.map(toRecord),
    limit,
    used_count: usedCount,
  };
}

export async function createSessionOutput(
  ctx: ServerContext,
  sessionId: string,
  kind: OutputKind,
  options?: CreateOutputOptions,
): Promise<CreateSessionOutputResult> {
  const sessionRow = await getOwnedSessionRow(ctx, sessionId);
  const db = getDb();
  const spec = getOutputSpec(kind);

  // Chỉ lấy bản chữ (KHÔNG lấy vị trí, tiêu đề hay thông tin cá nhân khác)
  const segRows = await db
    .select({
      id: transcriptSegments.id,
      speakerId: transcriptSegments.speakerId,
      text: transcriptSegments.text,
      textClean: transcriptSegments.textClean,
    })
    .from(transcriptSegments)
    .where(eq(transcriptSegments.sessionId, sessionId))
    .orderBy(transcriptSegments.startSec);

  const segments: OutputTranscriptSegment[] = segRows.map((s) => ({
    id: s.id,
    speaker_id: s.speakerId,
    text: (s.textClean || s.text || "").trim(),
  }));

  if (segments.length === 0) {
    throw new ApiError(400, "empty_transcript", "Buổi ghi âm chưa có bản chữ để tạo đầu ra.");
  }

  const inputHash = computeOutputInputHash(segments, kind, spec.version, options);
  const limit = await getUserOutputLimit(ctx.userId);

  const existingRows = await db
    .select()
    .from(sessionOutputs)
    .where(and(eq(sessionOutputs.sessionId, sessionId), eq(sessionOutputs.userId, ctx.userId)))
    .orderBy(desc(sessionOutputs.createdAt));

  const attemptsSoFar = await readSessionAttempts(ctx.userId, sessionId);
  const shownUsed = (n: number) => (limit === null ? n : Math.min(n, limit));

  // 1. Cache hit theo (kind, inputHash, version) với status = "ready"
  const cachedRow = existingRows.find(
    (r) =>
      r.kind === kind &&
      r.inputHash === inputHash &&
      r.version === spec.version &&
      r.status === "ready",
  );
  if (cachedRow) {
    // Với biên bản họp: nếu người dùng chỉ đổi thông tin hành chính tự nhập (meta),
    // cập nhật meta trên bản cache mà không gọi lại Gemini và không trừ lượt.
    if (kind === "meeting_minutes" && options?.meta) {
      const parsedCached = MeetingMinutesOutputDataSchema.safeParse(cachedRow.data);
      if (parsedCached.success) {
        const nextMeta = MeetingMinutesMetaSchema.parse(options.meta);
        const nextData = { ...parsedCached.data, meta: nextMeta };
        const [refreshed] = await db
          .update(sessionOutputs)
          .set({ data: nextData, updatedAt: new Date() })
          .where(eq(sessionOutputs.id, cachedRow.id))
          .returning();
        return {
          output: toRecord(refreshed ?? cachedRow),
          cached: true,
          limit,
          used_count: shownUsed(attemptsSoFar),
        };
      }
    }
    return {
      output: toRecord(cachedRow),
      cached: true,
      limit,
      used_count: shownUsed(attemptsSoFar),
    };
  }

  // 2. Hạn mức: chống dồn dập theo người dùng (mọi gói), rồi trần số lần gọi AI mỗi buổi (gói có trần).
  //    Cả hai bộ đếm tăng NGUYÊN TỬ trước khi gọi AI, nên gửi song song không vượt được.
  if (limit !== null) {
    const allowed = await hitRateLimit(sessionAttemptKey(ctx.userId, sessionId), limit, OUTPUT_ATTEMPT_WINDOW_MS);
    if (!allowed) {
      throw new ApiError(
        429,
        "OUTPUT_QUOTA_EXCEEDED",
        "Bạn đã dùng hết số lượt tạo đầu ra có cấu trúc cho buổi này theo gói hiện tại.",
        { used: limit, limit },
      );
    }
  } else {
    await hitRateLimit(sessionAttemptKey(ctx.userId, sessionId), Number.MAX_SAFE_INTEGER, OUTPUT_ATTEMPT_WINDOW_MS);
  }
  // Trần theo giờ đặt SAU trần buổi để lượt bị chặn ở buổi không ăn vào trần giờ.
  if (!(await hitRateLimit(`out:u:${ctx.userId}`, OUTPUT_USER_HOURLY_MAX, OUTPUT_USER_WINDOW_MS))) {
    throw new ApiError(429, "rate_limited", "Bạn tạo đầu ra quá nhanh. Vui lòng thử lại sau ít phút.");
  }
  const usedAfter = attemptsSoFar + 1;

  // 3. Tạo dòng pending trước, rồi gọi AI
  const now = new Date();
  const [inserted] = await db
    .insert(sessionOutputs)
    .values({
      sessionId,
      userId: ctx.userId,
      kind,
      data: null,
      version: spec.version,
      inputHash,
      status: "pending",
      errorCode: null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .returning();

  if (!inserted) {
    const fallback = (
      await db
        .select()
        .from(sessionOutputs)
        .where(
          and(
            eq(sessionOutputs.sessionId, sessionId),
            eq(sessionOutputs.userId, ctx.userId),
            eq(sessionOutputs.kind, kind),
            eq(sessionOutputs.inputHash, inputHash),
          ),
        )
        .orderBy(desc(sessionOutputs.createdAt))
        .limit(1)
    )[0];
    if (fallback) {
      return {
        output: toRecord(fallback),
        cached: true,
        limit,
        used_count: shownUsed(usedAfter),
      };
    }
    throw new ApiError(500, "ai_failed", "Không thể tạo đầu ra lúc này.");
  }

  try {
    const generated = await spec.generate(segments, {
      ...options,
      referenceDateVN: sessionRow.createdAt,
    });
    const validated = spec.schema.parse(generated);
    const [updated] = await db
      .update(sessionOutputs)
      .set({
        data: validated,
        status: "ready",
        errorCode: null,
        updatedAt: new Date(),
      })
      .where(eq(sessionOutputs.id, inserted.id))
      .returning();

    await recordAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: ctx.userId,
      action: "output_created",
      targetType: "session_output",
      targetId: updated.id,
      meta: { session_id: sessionId, kind, version: spec.version },
    });

    return {
      output: toRecord(updated),
      cached: false,
      limit,
      used_count: shownUsed(usedAfter),
    };
  } catch (err) {
    const errorCode = safeErrorCode(err);
    const [failed] = await db
      .update(sessionOutputs)
      .set({
        status: "failed",
        errorCode,
        updatedAt: new Date(),
      })
      .where(eq(sessionOutputs.id, inserted.id))
      .returning();

    return {
      output: toRecord(failed),
      cached: false,
      limit,
      used_count: shownUsed(usedAfter),
    };
  }
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * P1 Phase 1.11 — Xác nhận hạn ngày (`due_date`) đã quy đổi từ cụm tương đối/âm lịch trên một việc cần làm.
 * Gỡ `"due_date"` khỏi `needs_confirmation` để mở khóa nút xuất lịch (.ics / Google Calendar).
 */
export async function confirmOutputItemDueDate(
  ctx: ServerContext,
  sessionId: string,
  outputId: string,
  itemIndex: number,
): Promise<SessionOutputRecord> {
  await getOwnedSessionRow(ctx, sessionId);
  if (!UUID_REGEX.test(outputId)) {
    throw new ApiError(404, "not_found", "Không tìm thấy đầu ra này.");
  }

  const db = getDb();
  const row = (
    await db
      .select()
      .from(sessionOutputs)
      .where(
        and(
          eq(sessionOutputs.id, outputId),
          eq(sessionOutputs.sessionId, sessionId),
          eq(sessionOutputs.userId, ctx.userId),
        ),
      )
      .limit(1)
  )[0];

  if (!row) {
    throw new ApiError(404, "not_found", "Không tìm thấy đầu ra này.");
  }
  if (row.kind !== "action_items" || row.status !== "ready") {
    throw new ApiError(400, "invalid_output_kind", "Đầu ra này không hỗ trợ xác nhận hạn ngày.");
  }

  const parsed = ActionItemsOutputDataSchema.safeParse(row.data);
  if (!parsed.success) {
    throw new ApiError(400, "invalid_output_data", "Dữ liệu đầu ra không hợp lệ.");
  }
  const target = parsed.data.items[itemIndex];
  if (!target) {
    throw new ApiError(404, "item_not_found", "Không tìm thấy mục công việc này.");
  }
  if (!target.due_date) {
    throw new ApiError(400, "missing_due_date", "Mục công việc chưa có ngày hợp lệ để xác nhận.");
  }

  const nextItems = parsed.data.items.map((item, idx) =>
    idx === itemIndex
      ? {
          ...item,
          needs_confirmation: item.needs_confirmation.filter((f) => f !== "due_date"),
        }
      : item,
  );
  const nextData = ActionItemsOutputDataSchema.parse({ items: nextItems });

  const [updated] = await db
    .update(sessionOutputs)
    .set({ data: nextData, updatedAt: new Date() })
    .where(eq(sessionOutputs.id, row.id))
    .returning();

  await recordAuditLog({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    action: "output_due_date_confirmed",
    targetType: "session_output",
    targetId: row.id,
    meta: { session_id: sessionId, item_index: itemIndex },
  });

  return toRecord(updated ?? row);
}

export async function deleteSessionOutput(
  ctx: ServerContext,
  sessionId: string,
  outputId: string,
): Promise<void> {
  await getOwnedSessionRow(ctx, sessionId);
  const db = getDb();
  if (!UUID_REGEX.test(outputId)) {
    throw new ApiError(404, "not_found", "Không tìm thấy đầu ra này.");
  }
  const [deleted] = await db
    .delete(sessionOutputs)
    .where(
      and(
        eq(sessionOutputs.id, outputId),
        eq(sessionOutputs.sessionId, sessionId),
        eq(sessionOutputs.userId, ctx.userId),
      ),
    )
    .returning({ id: sessionOutputs.id, kind: sessionOutputs.kind });

  if (!deleted) {
    throw new ApiError(404, "not_found", "Không tìm thấy đầu ra này.");
  }

  await recordAuditLog({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    action: "output_deleted",
    targetType: "session_output",
    targetId: deleted.id,
    meta: { session_id: sessionId, kind: deleted.kind },
  });
}

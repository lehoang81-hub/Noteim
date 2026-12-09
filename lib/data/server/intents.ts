/**
 * Dịch vụ máy chủ cho Intent Router (`noteim.intents` — P1 Phase 1.3).
 *
 * Quy tắc:
 * - Chỉ chủ buổi mới đọc/phát hiện/sửa/xóa được (`getOwnedSessionRow` chặn 403 người khác
 *   và 404 buổi không tồn tại hoặc đang ở thùng rác).
 * - Chỉ gửi đoạn bản chữ (mặc định toàn buổi, hoặc `segment_ids`, hoặc `text`) cho AI —
 *   KHÔNG gửi tọa độ vị trí, tiêu đề buổi hay thông tin cá nhân khác.
 * - Cache theo `input_hash` = sha256(đoạn bản chữ + phiên bản registry):
 *   nếu đã có kết quả lưu cùng hash thì trả ngay (`cached: true`), không gọi AI, không trừ lượt.
 * - Hạn mức dùng bộ đếm nguyên tử `share_rate_limits` giống P1.2:
 *   đếm mọi lần gọi AI (thành công lẫn thất bại), xóa/bỏ ý định KHÔNG trả lượt,
 *   request song song không vượt trần; thêm trần 40 lần/giờ mỗi người dùng cho mọi gói.
 * - Ghi `audit_log` cho `intent_created`, `intent_confirmed`, `intent_discarded`.
 */
import { createHash } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { intents, shareRateLimits, transcriptSegments, users, type IntentRow } from "@/lib/db/schema";
import type {
  DetectSessionIntentsResult,
  IntentData,
  IntentStatus,
  IntentType,
  SessionIntentRecord,
  SessionIntentsListResult,
} from "@/lib/intents/types";

import { recordAuditLog } from "./audit";
import { ApiError, type ServerContext } from "./context";
import {
  detectIntentsWithAi,
  INTENT_ROUTER_VERSION,
  parseIntentData,
  type IntentTranscriptSegment,
} from "./intents-ai";
import { planLimitsFor } from "./monthly-quota";
import { hitRateLimit } from "./rate-limit";
import { getOwnedSessionRow } from "./sessions";

const INTENT_ATTEMPT_WINDOW_MS = 100 * 365 * 24 * 60 * 60 * 1000;
const INTENT_USER_HOURLY_MAX = 40;
const INTENT_USER_WINDOW_MS = 60 * 60 * 1000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sessionAttemptKey(userId: string, sessionId: string): string {
  return `int:s:${userId}:${sessionId}`;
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

async function getUserIntentLimit(userId: string): Promise<number | null> {
  const db = getDb();
  const row = (await db.select({ plan: users.plan }).from(users).where(eq(users.id, userId)).limit(1))[0];
  return planLimitsFor(row?.plan ?? "free").intentsPerSession;
}

export function computeIntentInputHash(segments: IntentTranscriptSegment[]): string {
  const payload = JSON.stringify({
    v: INTENT_ROUTER_VERSION,
    segments: segments.map((s) => [s.id, s.speaker_id, s.text.trim()]),
  });
  return createHash("sha256").update(payload).digest("hex").slice(0, 32);
}

function toRecord(row: IntentRow): SessionIntentRecord {
  const type = row.type as IntentType;
  return {
    id: row.id,
    session_id: row.sessionId,
    type,
    data: row.data as IntentData,
    needs_confirmation: Array.isArray(row.needsConfirmation) ? row.needsConfirmation : [],
    status: (row.status as IntentStatus) ?? "draft",
    source_segment_ids: Array.isArray(row.sourceSegmentIds) ? row.sourceSegmentIds : [],
    input_hash: row.inputHash,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

function computeRemainingNeeds(type: IntentType, data: IntentData, prevNeeds: string[]): string[] {
  const set = new Set(prevNeeds);
  if (type === "expense") {
    const d = data as { amount_vnd: number | null; payer: string | null; date: string | null };
    if (d.amount_vnd !== null) set.delete("amount_vnd");
    else set.add("amount_vnd");
    if (d.payer) set.delete("payer");
    else set.add("payer");
    if (d.date) set.delete("date");
    else set.add("date");
  } else if (type === "poi") {
    const d = data as { name: string | null };
    if (d.name) set.delete("name");
    else set.add("name");
  } else if (type === "incident") {
    const d = data as { severity: string | null; location_text: string | null; time_text: string | null };
    if (d.severity) set.delete("severity");
    else set.add("severity");
    if (d.location_text) set.delete("location_text");
    else set.add("location_text");
    if (d.time_text) set.delete("time_text");
    else set.add("time_text");
  }
  return Array.from(set);
}

export async function listSessionIntents(
  ctx: ServerContext,
  sessionId: string,
): Promise<SessionIntentsListResult> {
  const sessionRow = await getOwnedSessionRow(ctx, sessionId);
  const db = getDb();
  const rows = await db
    .select()
    .from(intents)
    .where(and(eq(intents.sessionId, sessionId), eq(intents.userId, ctx.userId)))
    .orderBy(desc(intents.createdAt));

  const limit = await getUserIntentLimit(ctx.userId);
  const attempts = await readSessionAttempts(ctx.userId, sessionId);
  const usedCount = limit === null ? attempts : Math.min(attempts, limit);

  return {
    intents: rows.map(toRecord),
    limit,
    used_count: usedCount,
    has_session_geo: sessionRow.geoLat !== null && sessionRow.geoLng !== null,
  };
}

export async function detectSessionIntents(
  ctx: ServerContext,
  sessionId: string,
  opts?: { text?: string; segment_ids?: string[] },
): Promise<DetectSessionIntentsResult> {
  const sessionRow = await getOwnedSessionRow(ctx, sessionId);
  const db = getDb();
  const hasSessionGeo = sessionRow.geoLat !== null && sessionRow.geoLng !== null;

  let segments: IntentTranscriptSegment[] = [];
  if (opts?.text && opts.text.trim().length > 0) {
    segments = [{ id: "custom", speaker_id: "USER", text: opts.text.trim().slice(0, 8000) }];
  } else {
    const segRows =
      opts?.segment_ids && opts.segment_ids.length > 0
        ? await db
            .select({
              id: transcriptSegments.id,
              speakerId: transcriptSegments.speakerId,
              text: transcriptSegments.text,
              textClean: transcriptSegments.textClean,
            })
            .from(transcriptSegments)
            .where(
              and(
                eq(transcriptSegments.sessionId, sessionId),
                inArray(transcriptSegments.id, opts.segment_ids.slice(0, 200)),
              ),
            )
            .orderBy(transcriptSegments.startSec)
        : await db
            .select({
              id: transcriptSegments.id,
              speakerId: transcriptSegments.speakerId,
              text: transcriptSegments.text,
              textClean: transcriptSegments.textClean,
            })
            .from(transcriptSegments)
            .where(eq(transcriptSegments.sessionId, sessionId))
            .orderBy(transcriptSegments.startSec);

    segments = segRows
      .map((s) => ({
        id: s.id,
        speaker_id: s.speakerId,
        text: (s.textClean || s.text || "").trim(),
      }))
      .filter((s) => s.text.length > 0);
  }

  if (segments.length === 0) {
    throw new ApiError(400, "empty_transcript", "Buổi ghi âm chưa có bản chữ để tìm ý định.");
  }

  const inputHash = computeIntentInputHash(segments);
  const limit = await getUserIntentLimit(ctx.userId);
  const attemptsSoFar = await readSessionAttempts(ctx.userId, sessionId);
  const shownUsed = (n: number) => (limit === null ? n : Math.min(n, limit));

  // 1. Cache hit theo (session_id, user_id, input_hash)
  const existingForHash = await db
    .select()
    .from(intents)
    .where(
      and(
        eq(intents.sessionId, sessionId),
        eq(intents.userId, ctx.userId),
        eq(intents.inputHash, inputHash),
      ),
    )
    .orderBy(desc(intents.createdAt));

  if (existingForHash.length > 0) {
    return {
      intents: existingForHash.map(toRecord),
      cached: true,
      limit,
      used_count: shownUsed(attemptsSoFar),
      has_session_geo: hasSessionGeo,
    };
  }

  // 2. Hạn mức nguyên tử: trần mỗi buổi (gói Free = 3), rồi trần giờ theo người dùng (mọi gói)
  if (limit !== null) {
    const allowed = await hitRateLimit(sessionAttemptKey(ctx.userId, sessionId), limit, INTENT_ATTEMPT_WINDOW_MS);
    if (!allowed) {
      throw new ApiError(
        429,
        "INTENT_QUOTA_EXCEEDED",
        "Bạn đã dùng hết số lượt phân tích ý định cho buổi này theo gói hiện tại.",
        { used: limit, limit },
      );
    }
  } else {
    await hitRateLimit(sessionAttemptKey(ctx.userId, sessionId), Number.MAX_SAFE_INTEGER, INTENT_ATTEMPT_WINDOW_MS);
  }
  if (!(await hitRateLimit(`int:u:${ctx.userId}`, INTENT_USER_HOURLY_MAX, INTENT_USER_WINDOW_MS))) {
    throw new ApiError(
      429,
      "INTENT_RATE_LIMITED",
      "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.",
    );
  }
  const newAttempts = attemptsSoFar + 1;

  // 3. Gọi AI (lỗi vẫn tính lượt vì đã tốn lần gọi)
  let detected;
  try {
    detected = await detectIntentsWithAi(segments, { hasSessionGeo });
  } catch (err) {
    const code =
      err instanceof ApiError
        ? err.code
        : err instanceof Error &&
            ["ai_failed", "ai_timeout", "gemini_call_failed", "gemini_invalid_json", "gemini_schema_invalid", "gemini_fake_failed"].includes(
              err.message,
            )
          ? err.message
          : "ai_failed";
    throw new ApiError(502, code, "Không phân tích được ý định lúc này. Bạn có thể thử lại.");
  }

  // 4. Lưu các thẻ ý định ở trạng thái draft
  const now = new Date();
  const insertedRows: IntentRow[] = [];
  for (const item of detected) {
    const validatedData = parseIntentData(item.type, item.data);
    const [row] = await db
      .insert(intents)
      .values({
        sessionId,
        userId: ctx.userId,
        type: item.type,
        data: validatedData,
        needsConfirmation: item.needs_confirmation,
        status: "draft",
        sourceSegmentIds: item.source_segment_ids,
        inputHash,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    insertedRows.push(row);

    await recordAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: ctx.userId,
      action: "intent_created",
      targetType: "intent",
      targetId: row.id,
      meta: { session_id: sessionId, type: item.type },
    });
  }

  return {
    intents: insertedRows.map(toRecord),
    cached: false,
    limit,
    used_count: shownUsed(newAttempts),
    has_session_geo: hasSessionGeo,
  };
}

export async function updateSessionIntent(
  ctx: ServerContext,
  sessionId: string,
  intentId: string,
  patch: { data?: Record<string, unknown>; status?: IntentStatus },
): Promise<SessionIntentRecord> {
  await getOwnedSessionRow(ctx, sessionId);
  if (!UUID_RE.test(intentId)) {
    throw new ApiError(404, "not_found", "Không tìm thấy ý định này.");
  }

  const db = getDb();
  const existing = (
    await db
      .select()
      .from(intents)
      .where(and(eq(intents.id, intentId), eq(intents.sessionId, sessionId), eq(intents.userId, ctx.userId)))
      .limit(1)
  )[0];
  if (!existing) {
    throw new ApiError(404, "not_found", "Không tìm thấy ý định này.");
  }

  const type = existing.type as IntentType;
  let nextData = existing.data as IntentData;
  let nextNeeds = Array.isArray(existing.needsConfirmation) ? existing.needsConfirmation : [];

  if (patch.data) {
    const merged = { ...(existing.data as Record<string, unknown>), ...patch.data };
    try {
      nextData = parseIntentData(type, merged);
    } catch {
      throw new ApiError(400, "invalid_intent_data", "Dữ liệu ý định không hợp lệ.");
    }
    nextNeeds = computeRemainingNeeds(type, nextData, nextNeeds);
  }

  const nextStatus: IntentStatus = patch.status ?? (existing.status as IntentStatus);
  const [updated] = await db
    .update(intents)
    .set({
      data: nextData,
      needsConfirmation: nextNeeds,
      status: nextStatus,
      updatedAt: new Date(),
    })
    .where(and(eq(intents.id, intentId), eq(intents.userId, ctx.userId)))
    .returning();

  if (patch.status && patch.status !== existing.status) {
    if (patch.status === "confirmed") {
      await recordAuditLog({
        workspaceId: ctx.workspaceId,
        actorUserId: ctx.userId,
        action: "intent_confirmed",
        targetType: "intent",
        targetId: updated.id,
        meta: { session_id: sessionId, type },
      });
    } else if (patch.status === "discarded") {
      await recordAuditLog({
        workspaceId: ctx.workspaceId,
        actorUserId: ctx.userId,
        action: "intent_discarded",
        targetType: "intent",
        targetId: updated.id,
        meta: { session_id: sessionId, type },
      });
    }
  }

  return toRecord(updated);
}

export async function deleteSessionIntent(
  ctx: ServerContext,
  sessionId: string,
  intentId: string,
): Promise<void> {
  await getOwnedSessionRow(ctx, sessionId);
  if (!UUID_RE.test(intentId)) {
    throw new ApiError(404, "not_found", "Không tìm thấy ý định này.");
  }

  const db = getDb();
  const [deleted] = await db
    .delete(intents)
    .where(and(eq(intents.id, intentId), eq(intents.sessionId, sessionId), eq(intents.userId, ctx.userId)))
    .returning({ id: intents.id, type: intents.type });

  if (!deleted) {
    throw new ApiError(404, "not_found", "Không tìm thấy ý định này.");
  }

  await recordAuditLog({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    action: "intent_discarded",
    targetType: "intent",
    targetId: deleted.id,
    meta: { session_id: sessionId, type: deleted.type },
  });
}

/**
 * Dịch vụ máy chủ cho khung đầu ra có cấu trúc (`noteim.session_outputs` — P1 Phase 1.2).
 *
 * Quy tắc:
 * - Chỉ chủ buổi mới xem/tạo/xóa được (403 người khác, 404 không thấy buổi/đầu ra).
 * - Tạo theo YÊU CẦU (không sinh sẵn).
 * - Cache theo `input_hash` = sha256(bản chữ hiện tại + kind + version schema):
 *   nếu đã có bản `ready` cùng hash thì trả lại ngay, không gọi Gemini và không trừ lượt.
 * - Hạn mức số lần tạo mới mỗi buổi đọc từ `PLAN_LIMITS` (`outputsPerSession`), không hard-code rải rác.
 * - Lỗi Gemini/JSON hỏng lưu bản ghi `status = "failed"` kèm `error_code`, KHÔNG làm hỏng buổi
 *   và không trừ lượt thành công để người dùng bấm thử lại được.
 * - Ghi `audit_log` (`output_created`, `output_deleted`).
 */
import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { sessionOutputs, transcriptSegments, users, type SessionOutputRow } from "@/lib/db/schema";
import {
  ActionItemsOutputDataSchema,
  type CreateSessionOutputResult,
  type OutputKind,
  type SessionOutputRecord,
  type SessionOutputsListResult,
} from "@/lib/outputs/types";

import { recordAuditLog } from "./audit";
import { ApiError, type ServerContext } from "./context";
import { planLimitsFor } from "./monthly-quota";
import { getOutputSpec, type OutputTranscriptSegment } from "./outputs-ai";
import { getOwnedSessionRow } from "./sessions";

export function computeOutputInputHash(
  segments: OutputTranscriptSegment[],
  kind: OutputKind,
  version: number,
): string {
  const payload = JSON.stringify({
    kind,
    version,
    segments: segments.map((s) => [s.id, s.speaker_id, s.text.trim()]),
  });
  return createHash("sha256").update(payload).digest("hex").slice(0, 32);
}

function toRecord(row: SessionOutputRow): SessionOutputRecord {
  const parsed = row.data ? ActionItemsOutputDataSchema.safeParse(row.data) : null;
  return {
    id: row.id,
    session_id: row.sessionId,
    kind: row.kind as OutputKind,
    data: parsed?.success ? parsed.data : null,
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
  const usedCount = rows.filter((r) => r.status === "ready").length;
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
): Promise<CreateSessionOutputResult> {
  await getOwnedSessionRow(ctx, sessionId);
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

  const inputHash = computeOutputInputHash(segments, kind, spec.version);
  const limit = await getUserOutputLimit(ctx.userId);

  const existingRows = await db
    .select()
    .from(sessionOutputs)
    .where(and(eq(sessionOutputs.sessionId, sessionId), eq(sessionOutputs.userId, ctx.userId)))
    .orderBy(desc(sessionOutputs.createdAt));

  const readyCount = existingRows.filter((r) => r.status === "ready").length;

  // 1. Cache hit theo (kind, inputHash, version) với status = "ready"
  const cachedRow = existingRows.find(
    (r) =>
      r.kind === kind &&
      r.inputHash === inputHash &&
      r.version === spec.version &&
      r.status === "ready",
  );
  if (cachedRow) {
    return {
      output: toRecord(cachedRow),
      cached: true,
      limit,
      used_count: readyCount,
    };
  }

  // 2. Kiểm hạn mức gói (chỉ tính các lượt tạo mới khi cache miss)
  if (limit !== null && readyCount >= limit) {
    throw new ApiError(
      429,
      "OUTPUT_QUOTA_EXCEEDED",
      "Bạn đã dùng hết số lượt tạo đầu ra có cấu trúc cho buổi này theo gói hiện tại.",
      { used: readyCount, limit },
    );
  }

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
    .returning();

  try {
    const generated = await spec.generate(segments);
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
      used_count: readyCount + 1,
    };
  } catch (err) {
    const errorCode =
      err instanceof ApiError
        ? err.code
        : err instanceof Error && err.message
          ? err.message.slice(0, 64)
          : "ai_failed";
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
      used_count: readyCount,
    };
  }
}

export async function deleteSessionOutput(
  ctx: ServerContext,
  sessionId: string,
  outputId: string,
): Promise<void> {
  await getOwnedSessionRow(ctx, sessionId);
  const db = getDb();
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(outputId)) {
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

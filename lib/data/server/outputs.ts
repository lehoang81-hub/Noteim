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
import { DOCTOR_DRAFT_DISCLAIMER_VI, normalizeDoctorPrefs } from "@/lib/doctor/types";
import { LAWYER_DRAFT_DISCLAIMER_VI } from "@/lib/lawyer/types";
import {
  ActionItemsOutputDataSchema,
  ClientLetterOutputDataSchema,
  DeadlineLedgerOutputDataSchema,
  NeedsProfileOutputDataSchema,
  StudyPackOutputDataSchema,
  LegalMinutesOutputDataSchema,
  MeetingMinutesMetaSchema,
  MeetingMinutesOutputDataSchema,
  PatientInstructionsOutputDataSchema,
  SoapNoteOutputDataSchema,
  type CreateOutputOptions,
  type CreateSessionOutputResult,
  type ClientLetterOutputData,
  type DeadlineLedgerOutputData,
  type LegalMinutesOutputData,
  type OutputKind,
  type PatientInstructionsOutputData,
  type SessionOutputData,
  type SessionOutputRecord,
  type SessionOutputsListResult,
  type SoapNoteOutputData,
} from "@/lib/outputs/types";

import { recordAuditLog } from "./audit";
import { isDoctorBetaEligible, isLawyerBetaEligible, isKtsBetaEligible, isStudentBetaEligible } from "./beta";
import { ApiError, type ServerContext } from "./context";
import { planLimitsFor } from "./monthly-quota";
import { hitRateLimit } from "./rate-limit";
import {
  generateClinicalBundle,
  generateLegalBundle,
  getOutputSpec,
  type OutputTranscriptSegment,
} from "./outputs-ai";
import { getOwnedSessionRow } from "./sessions";
import { sensitivityOf } from "@/lib/data/sensitivity";
import { analyzeTranscriptStability } from "@/lib/transcript/stability";
import { sessionDetails } from "@/lib/db/schema";
import { outputBundleGroupFor } from "@/lib/outputs/types";
import { generateNeedsProfile } from "@/lib/data/server/outputs-ai";
// P2-01: Gói sinh viên — study_pack (khuôn needs_profile)
import { generateStudyPack } from "@/lib/data/server/outputs-ai";
// P-DEMO: chặn study_pack khi lời chép quá ít (khuôn isTranscriptTooShort của asr-pipeline Việc 6/P-IMP)
import { isTranscriptTooShort } from "@/lib/transcript/too-short";
import { STUDY_TEMPLATE_ID } from "@/lib/study/types";
import type { NeedsTranscriptSegment } from "@/lib/outputs/needs-prompt";

export function isClinicalOutputKind(kind: OutputKind): boolean {
  return kind === "soap_note" || kind === "patient_instructions";
}

export function isLegalOutputKind(kind: OutputKind): boolean {
  return kind === "legal_minutes" || kind === "client_letter" || kind === "deadline_ledger";
}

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
  if (kind === "soap_note") {
    const parsed = SoapNoteOutputDataSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  }
  if (kind === "patient_instructions") {
    const parsed = PatientInstructionsOutputDataSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  }
  if (kind === "legal_minutes") {
    const parsed = LegalMinutesOutputDataSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  }
  if (kind === "client_letter") {
    const parsed = ClientLetterOutputDataSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  }
  if (kind === "deadline_ledger") {
    const parsed = DeadlineLedgerOutputDataSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  }
  if (kind === "needs_profile") {
    const parsed = NeedsProfileOutputDataSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  }
  // P2-01: gói học tập của Gói sinh viên
  if (kind === "study_pack") {
    const parsed = StudyPackOutputDataSchema.safeParse(raw);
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

/**
 * P3-01: bản chữ cho hồ sơ nhu cầu — kèm TÊN người nói đã đặt (C1-09) và mốc
 * giây để validator dựng evidence "Nghe lại đoạn này". Chưa đặt tên → null.
 */
async function buildNeedsSegments(
  sessionId: string,
  base: OutputTranscriptSegment[],
): Promise<NeedsTranscriptSegment[]> {
  const db = getDb();
  const segRows = await db
    .select({
      id: transcriptSegments.id,
      speakerId: transcriptSegments.speakerId,
      text: transcriptSegments.text,
      textClean: transcriptSegments.textClean,
      startSec: transcriptSegments.startSec,
    })
    .from(transcriptSegments)
    .where(eq(transcriptSegments.sessionId, sessionId))
    .orderBy(transcriptSegments.startSec);
  const detailRow = (
    await db.select({ speakers: sessionDetails.speakers }).from(sessionDetails).where(eq(sessionDetails.sessionId, sessionId)).limit(1)
  )[0];
  const speakerRows = (detailRow?.speakers ?? []) as Array<{ id?: unknown; display_name?: unknown }>;
  const nameById = new Map<string, string | null>();
  for (const sp of speakerRows) {
    if (sp && typeof sp.id === "string") {
      nameById.set(sp.id, typeof sp.display_name === "string" && sp.display_name.trim() ? sp.display_name : null);
    }
  }
  const textById = new Map(base.map((b) => [b.id, b.text]));
  return segRows.map((r) => ({
    id: r.id,
    speaker_id: r.speakerId,
    speaker_name: nameById.get(r.speakerId) ?? null,
    start_sec: Number.isFinite(r.startSec) ? Math.max(0, Math.round(r.startSec)) : 0,
    text: textById.get(r.id) ?? (r.textClean || r.text || "").trim(),
  }));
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
  const clinical = isClinicalOutputKind(kind);
  const legal = isLegalOutputKind(kind);
  const group = outputBundleGroupFor(kind);
  const otherKinds: OutputKind[] = (group ?? []).filter((k) => k !== kind);

  if (clinical) {
    const eligible = await isDoctorBetaEligible(ctx.email);
    if (!eligible) {
      throw new ApiError(
        403,
        "doctor_beta_required",
        "Tính năng Gói bác sĩ chỉ mở cho tài khoản được cấp quyền thử nghiệm.",
      );
    }
  }
  if (legal) {
    const eligible = await isLawyerBetaEligible(ctx.email);
    if (!eligible) {
      throw new ApiError(
        403,
        "lawyer_beta_required",
        "Tính năng Gói luật sư chỉ mở cho tài khoản được cấp quyền thử nghiệm.",
      );
    }
  }
  // P3-01 Gói KTS: hồ sơ nhu cầu chỉ dành cho Buổi khách hàng của studio (mức 'client').
  if (kind === "needs_profile") {
    const eligible = await isKtsBetaEligible(ctx.email);
    if (!eligible) {
      throw new ApiError(
        403,
        "kts_beta_required",
        "Tính năng Gói KTS chỉ mở cho tài khoản được cấp quyền thử nghiệm.",
      );
    }
    if (sensitivityOf(sessionRow) !== "client") {
      throw new ApiError(
        400,
        "kts_mode_required",
        "Hồ sơ nhu cầu chỉ tạo trên Buổi khách hàng của studio (Gói KTS).",
      );
    }
  }

  // P2-01 Gói sinh viên: study_pack chỉ tạo trên Buổi học (mẫu hệ thống
  // `student_lecture`) — buổi học là buổi THƯỜNG về nhạy cảm ('normal'),
  // KHÔNG thêm cột nhạy cảm, KHÔNG ẩn khỏi MCP (đặc tả P2 mục 2.1/7).
  if (kind === "study_pack") {
    const eligible = await isStudentBetaEligible(ctx.email);
    if (!eligible) {
      throw new ApiError(
        403,
        "student_beta_required",
        "Tính năng Gói sinh viên chỉ mở cho tài khoản được cấp quyền thử nghiệm.",
      );
    }
    if (sessionRow.templateId !== STUDY_TEMPLATE_ID) {
      throw new ApiError(
        400,
        "study_mode_required",
        "Gói học tập chỉ tạo trên Buổi học (mẫu hệ thống Buổi học).",
      );
    }
    if (sensitivityOf(sessionRow) !== "normal") {
      throw new ApiError(
        400,
        "study_mode_required",
        "Gói học tập chỉ tạo trên buổi thường (mức nhạy cảm 'normal').",
      );
    }
  }

  // Chỉ lấy bản chữ (KHÔNG lấy vị trí, tiêu đề hay thông tin cá nhân khác)
  const segRows = await db
    .select({
      id: transcriptSegments.id,
      speakerId: transcriptSegments.speakerId,
      text: transcriptSegments.text,
      textClean: transcriptSegments.textClean,
      startSec: transcriptSegments.startSec,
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

  // P-DEMO: gói học tập KHÔNG gọi AI khi lời chép quá ít (khuôn Việc 6/P-IMP:
  // không tóm tắt, không bịa — asr-pipeline đã chặn cho tóm tắt, đây là tầng đầu ra).
  // Chặn TRƯỚC cache check: buổi quá ít lời không bao giờ có gói học tập hợp lệ.
  if (kind === "study_pack" && isTranscriptTooShort(segments.map((s) => s.text))) {
    throw new ApiError(
      400,
      "transcript_too_short",
      "Bản ghi quá ít lời để tạo gói học tập (nghe lại hoặc ghi lại ở nơi yên tĩnh hơn).",
    );
  }

  const inputHash = computeOutputInputHash(segments, kind, spec.version, options);
  const siblingKind: OutputKind | null = clinical
    ? kind === "soap_note"
      ? "patient_instructions"
      : "soap_note"
    : null;
  const siblingHash = siblingKind ? computeOutputInputHash(segments, siblingKind, spec.version, options) : null;
  // P1.7b: nhóm luật sư có 3 phần — hash từng phần còn lại để tạo/cùng lượt AI
  const otherMembers = otherKinds.map((k) => ({
    kind: k,
    hash: computeOutputInputHash(segments, k, spec.version, options),
  }));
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
    const cachedSibling =
      siblingKind && siblingHash
        ? existingRows.find(
            (r) =>
              r.kind === siblingKind &&
              r.inputHash === siblingHash &&
              r.version === spec.version &&
              r.status === "ready",
          )
        : undefined;
    // P1.7b: các đầu ra còn lại trong nhóm (cặp bác sĩ hoặc nhóm ba luật sư)
    const cachedOthers = otherMembers
      .map((m) =>
        m.kind === siblingKind
          ? cachedSibling
          : existingRows.find(
              (r) =>
                r.kind === m.kind &&
                r.inputHash === m.hash &&
                r.version === spec.version &&
                r.status === "ready",
            ),
      )
      .filter((r): r is SessionOutputRow => Boolean(r));
    return {
      output: toRecord(cachedRow),
      ...(cachedSibling ? { sibling_output: toRecord(cachedSibling) } : {}),
      ...(cachedOthers.length > 0 ? { related_outputs: cachedOthers.map(toRecord) } : {}),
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

  // 3a. Gói bác sĩ / Gói luật sư: 1 lời gọi AI duy nhất trả đồng thời cả nhóm đầu ra
  if (group !== null) {
    const now = new Date();
    const [insertedPrimary] = await db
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

    const insertedOthers = new Map<string, SessionOutputRow>();
    for (const m of otherMembers) {
      const [row] = await db
        .insert(sessionOutputs)
        .values({
          sessionId,
          userId: ctx.userId,
          kind: m.kind,
          data: null,
          version: spec.version,
          inputHash: m.hash,
          status: "pending",
          errorCode: null,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .returning();
      if (row) insertedOthers.set(m.kind, row);
    }

    if (!insertedPrimary) {
      throw new ApiError(500, "ai_failed", "Không thể tạo đầu ra lúc này.");
    }

    // Từ riêng: bác sĩ đọc doctor_prefs, luật sư đọc lawyer_prefs
    const prefRow = (
      await db
        .select({ doctorPrefs: users.doctorPrefs, lawyerPrefs: users.lawyerPrefs })
        .from(users)
        .where(eq(users.id, ctx.userId))
        .limit(1)
    )[0];

    try {
      const bundleData = new Map<OutputKind, SessionOutputData>();
      if (clinical) {
        const bundle = await generateClinicalBundle(segments, {
          ...options,
          referenceDateVN: sessionRow.createdAt,
          customTerms: normalizeDoctorPrefs(prefRow?.doctorPrefs).custom_terms,
        });
        bundleData.set("soap_note", bundle.soap_note);
        bundleData.set("patient_instructions", bundle.patient_instructions);
      } else {
        const bundle = await generateLegalBundle(segments, {
          ...options,
          referenceDateVN: sessionRow.createdAt,
        });
        bundleData.set("legal_minutes", bundle.legal_minutes);
        bundleData.set("client_letter", bundle.client_letter);
        bundleData.set("deadline_ledger", bundle.deadline_ledger);
      }

      const updatedAt = new Date();
      const [updatedPrimary] = await db
        .update(sessionOutputs)
        .set({
          data: bundleData.get(kind) ?? null,
          status: "ready",
          errorCode: null,
          updatedAt,
        })
        .where(eq(sessionOutputs.id, insertedPrimary.id))
        .returning();

      const updatedOthers: SessionOutputRow[] = [];
      for (const m of otherMembers) {
        const inserted = insertedOthers.get(m.kind);
        if (!inserted) continue;
        const [row] = await db
          .update(sessionOutputs)
          .set({
            data: bundleData.get(m.kind) ?? null,
            status: "ready",
            errorCode: null,
            updatedAt,
          })
          .where(eq(sessionOutputs.id, inserted.id))
          .returning();
        if (row) updatedOthers.push(row);
      }

      await recordAuditLog({
        workspaceId: ctx.workspaceId,
        actorUserId: ctx.userId,
        action: "output_created",
        targetType: "session_output",
        targetId: updatedPrimary.id,
        meta: { session_id: sessionId, kind, bundle: true, version: spec.version },
      });

      const siblingRecord = updatedOthers.find((r) => r.kind === siblingKind);
      return {
        output: toRecord(updatedPrimary),
        ...(siblingRecord ? { sibling_output: toRecord(siblingRecord) } : {}),
        ...(updatedOthers.length > 0 ? { related_outputs: updatedOthers.map(toRecord) } : {}),
        cached: false,
        limit,
        used_count: shownUsed(usedAfter),
      };
    } catch (err) {
      const errorCode = safeErrorCode(err);
      const failedAt = new Date();
      const [failedPrimary] = await db
        .update(sessionOutputs)
        .set({ status: "failed", errorCode, updatedAt: failedAt })
        .where(eq(sessionOutputs.id, insertedPrimary.id))
        .returning();
      const failedOthers: SessionOutputRow[] = [];
      for (const m of otherMembers) {
        const inserted = insertedOthers.get(m.kind);
        if (!inserted) continue;
        const [row] = await db
          .update(sessionOutputs)
          .set({ status: "failed", errorCode, updatedAt: failedAt })
          .where(eq(sessionOutputs.id, inserted.id))
          .returning();
        if (row) failedOthers.push(row);
      }
      const failedSibling = failedOthers.find((r) => r.kind === siblingKind);
      return {
        output: toRecord(failedPrimary),
        ...(failedSibling ? { sibling_output: toRecord(failedSibling) } : {}),
        ...(failedOthers.length > 0 ? { related_outputs: failedOthers.map(toRecord) } : {}),
        cached: false,
        limit,
        used_count: shownUsed(usedAfter),
      };
    }
  }

  // 3b. Các đầu ra thông thường: tạo dòng pending trước, rồi gọi AI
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
    // P3-01: needs_profile cần evidence kèm TÊN người nói + mốc giây + cờ bất ổn P1.13
    // P2-01: study_pack cần evidence kèm TÊN người nói + mốc giây cho "Nghe lại đoạn này"
    const generated =
      kind === "needs_profile"
        ? await generateNeedsProfile(await buildNeedsSegments(sessionId, segments), {
            speakerReliability: analyzeTranscriptStability(
              segments.map((s) => ({ speaker_id: s.speaker_id, text: s.text })),
            ).reliability,
          })
        : kind === "study_pack"
          ? await generateStudyPack(await buildNeedsSegments(sessionId, segments), {
              referenceDateVN: sessionRow.createdAt,
            })
          : await spec.generate(segments, {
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

export type ClinicalOutputPatchAction =
  | { action: "update_soap"; data: SoapNoteOutputData }
  | { action: "update_patient_instructions"; data: PatientInstructionsOutputData }
  | { action: "confirm_follow_up_date"; date_iso?: string };

/**
 * P1 Phase 1.7a — Sửa từng ý trong bản nháp SOAP / dặn dò bệnh nhân, hoặc xác nhận ngày tái khám.
 * Luôn giữ nguyên dòng lưu ý bản nháp không thể gỡ; không ghi nội dung y tế vào `audit_log`.
 */
export async function updateClinicalOutput(
  ctx: ServerContext,
  sessionId: string,
  outputId: string,
  patch: ClinicalOutputPatchAction,
): Promise<SessionOutputRecord> {
  await getOwnedSessionRow(ctx, sessionId);
  if (!(await isDoctorBetaEligible(ctx.email))) {
    throw new ApiError(
      403,
      "doctor_beta_required",
      "Tính năng Gói bác sĩ chỉ mở cho tài khoản được cấp quyền thử nghiệm.",
    );
  }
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
  if (row.status !== "ready") {
    throw new ApiError(400, "invalid_output_status", "Đầu ra chưa sẵn sàng để cập nhật.");
  }

  if (patch.action === "update_soap") {
    if (row.kind !== "soap_note") {
      throw new ApiError(400, "invalid_output_kind", "Đầu ra này không phải bản nháp bệnh án SOAP.");
    }
    const nextData = SoapNoteOutputDataSchema.parse({
      ...patch.data,
      disclaimer: DOCTOR_DRAFT_DISCLAIMER_VI,
    });
    const [updated] = await db
      .update(sessionOutputs)
      .set({ data: nextData, updatedAt: new Date() })
      .where(eq(sessionOutputs.id, row.id))
      .returning();

    await recordAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: ctx.userId,
      action: "output_edited",
      targetType: "session_output",
      targetId: row.id,
      meta: { session_id: sessionId, kind: "soap_note" },
    });
    return toRecord(updated ?? row);
  }

  if (patch.action === "update_patient_instructions") {
    if (row.kind !== "patient_instructions") {
      throw new ApiError(400, "invalid_output_kind", "Đầu ra này không phải bản dặn dò bệnh nhân.");
    }
    const nextData = PatientInstructionsOutputDataSchema.parse({
      ...patch.data,
      disclaimer: DOCTOR_DRAFT_DISCLAIMER_VI,
    });
    const [updated] = await db
      .update(sessionOutputs)
      .set({ data: nextData, updatedAt: new Date() })
      .where(eq(sessionOutputs.id, row.id))
      .returning();

    await recordAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: ctx.userId,
      action: "output_edited",
      targetType: "session_output",
      targetId: row.id,
      meta: { session_id: sessionId, kind: "patient_instructions" },
    });
    return toRecord(updated ?? row);
  }

  // confirm_follow_up_date
  if (row.kind !== "patient_instructions") {
    throw new ApiError(400, "invalid_output_kind", "Đầu ra này không hỗ trợ xác nhận ngày tái khám.");
  }
  const parsed = PatientInstructionsOutputDataSchema.safeParse(row.data);
  if (!parsed.success) {
    throw new ApiError(400, "invalid_output_data", "Dữ liệu đầu ra không hợp lệ.");
  }
  const existing = parsed.data.tai_kham;
  const candidateIso = patch.date_iso?.trim() || existing?.date_iso || null;
  if (!candidateIso || !/^\d{4}-\d{2}-\d{2}$/.test(candidateIso)) {
    throw new ApiError(400, "missing_due_date", "Chưa có ngày tái khám hợp lệ để xác nhận.");
  }

  const nextData = PatientInstructionsOutputDataSchema.parse({
    ...parsed.data,
    disclaimer: DOCTOR_DRAFT_DISCLAIMER_VI,
    tai_kham: {
      date_iso: candidateIso,
      date_text: existing?.date_text ?? candidateIso,
      confirmed: true,
      note: existing?.note ?? null,
      source_segment_ids: existing?.source_segment_ids ?? [],
      needs_confirmation: (existing?.needs_confirmation ?? []).filter((f) => f !== "follow_up"),
    },
    needs_confirmation: parsed.data.needs_confirmation.filter((f) => f !== "follow_up"),
  });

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
    meta: { session_id: sessionId, kind: "patient_instructions" },
  });

  return toRecord(updated ?? row);
}

export type LegalOutputPatchAction =
  | { action: "update_legal_minutes"; data: LegalMinutesOutputData }
  | { action: "update_client_letter"; data: ClientLetterOutputData }
  | { action: "update_deadline_ledger"; data: DeadlineLedgerOutputData }
  | { action: "confirm_deadline_entry"; entry_index: number; date_iso?: string }
  | { action: "mark_minutes_reviewed" };

/**
 * P1 Phase 1.7b — Sửa từng ý trong bản nháp luật sư, xác nhận hạn trong sổ hạn,
 * hoặc bấm "Đã kiểm tra" cho biên bản. Luôn giữ nguyên dòng lưu ý bản nháp
 * không thể gỡ; không ghi nội dung buổi vào `audit_log`.
 */
export async function updateLegalOutput(
  ctx: ServerContext,
  sessionId: string,
  outputId: string,
  patch: LegalOutputPatchAction,
): Promise<SessionOutputRecord> {
  await getOwnedSessionRow(ctx, sessionId);
  if (!(await isLawyerBetaEligible(ctx.email))) {
    throw new ApiError(
      403,
      "lawyer_beta_required",
      "Tính năng Gói luật sư chỉ mở cho tài khoản được cấp quyền thử nghiệm.",
    );
  }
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
  if (row.status !== "ready") {
    throw new ApiError(400, "invalid_output_status", "Đầu ra chưa sẵn sàng để cập nhật.");
  }

  const stampDisclaimer = <T extends { disclaimer: string }>(data: T): T => ({
    ...data,
    disclaimer: LAWYER_DRAFT_DISCLAIMER_VI,
  });

  if (patch.action === "update_legal_minutes") {
    if (row.kind !== "legal_minutes") {
      throw new ApiError(400, "invalid_output_kind", "Đầu ra này không phải bản nháp biên bản tư vấn.");
    }
    // Trạng thái "đã kiểm tra" do máy chủ quản: sửa nội dung là mất nhãn, chỉ mark_minutes_reviewed mới cấp lại.
    const nextData = LegalMinutesOutputDataSchema.parse({
      ...stampDisclaimer(patch.data),
      reviewed_by_lawyer: false,
      reviewed_at: undefined,
    });
    const [updated] = await db
      .update(sessionOutputs)
      .set({ data: nextData, updatedAt: new Date() })
      .where(eq(sessionOutputs.id, row.id))
      .returning();
    await recordAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: ctx.userId,
      action: "output_edited",
      targetType: "session_output",
      targetId: row.id,
      meta: { session_id: sessionId, kind: "legal_minutes" },
    });
    return toRecord(updated ?? row);
  }

  if (patch.action === "update_client_letter") {
    if (row.kind !== "client_letter") {
      throw new ApiError(400, "invalid_output_kind", "Đầu ra này không phải thư tóm tắt gửi khách.");
    }
    const nextData = ClientLetterOutputDataSchema.parse(stampDisclaimer(patch.data));
    const [updated] = await db
      .update(sessionOutputs)
      .set({ data: nextData, updatedAt: new Date() })
      .where(eq(sessionOutputs.id, row.id))
      .returning();
    await recordAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: ctx.userId,
      action: "output_edited",
      targetType: "session_output",
      targetId: row.id,
      meta: { session_id: sessionId, kind: "client_letter" },
    });
    return toRecord(updated ?? row);
  }

  if (patch.action === "update_deadline_ledger") {
    if (row.kind !== "deadline_ledger") {
      throw new ApiError(400, "invalid_output_kind", "Đầu ra này không phải sổ hạn và nghĩa vụ.");
    }
    // `confirmed` do máy chủ quản: mục bị sửa (nghĩa vụ, hạn, người chịu trách nhiệm) hoặc mục mới mất xác nhận.
    const prevLedger = DeadlineLedgerOutputDataSchema.safeParse(row.data);
    const prevEntries = prevLedger.success ? prevLedger.data.entries : [];
    const incoming = DeadlineLedgerOutputDataSchema.parse(stampDisclaimer(patch.data));
    const nextData = DeadlineLedgerOutputDataSchema.parse({
      ...incoming,
      entries: incoming.entries.map((e, i) => {
        const before = prevEntries[i];
        const unchanged =
          before !== undefined &&
          before.confirmed === true &&
          before.obligation === e.obligation &&
          before.owner === e.owner &&
          before.deadline_iso === e.deadline_iso &&
          before.deadline_text === e.deadline_text;
        return unchanged ? { ...e, confirmed: true } : { ...e, confirmed: false };
      }),
    });
    const [updated] = await db
      .update(sessionOutputs)
      .set({ data: nextData, updatedAt: new Date() })
      .where(eq(sessionOutputs.id, row.id))
      .returning();
    await recordAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: ctx.userId,
      action: "output_edited",
      targetType: "session_output",
      targetId: row.id,
      meta: { session_id: sessionId, kind: "deadline_ledger" },
    });
    return toRecord(updated ?? row);
  }

  if (patch.action === "mark_minutes_reviewed") {
    if (row.kind !== "legal_minutes") {
      throw new ApiError(400, "invalid_output_kind", "Chỉ biên bản tư vấn mới có nhãn đã kiểm tra.");
    }
    const parsed = LegalMinutesOutputDataSchema.safeParse(row.data);
    if (!parsed.success) {
      throw new ApiError(400, "invalid_output_data", "Dữ liệu đầu ra không hợp lệ.");
    }
    const nextData = LegalMinutesOutputDataSchema.parse({
      ...parsed.data,
      disclaimer: LAWYER_DRAFT_DISCLAIMER_VI,
      reviewed_by_lawyer: true,
      reviewed_at: new Date().toISOString(),
    });
    const [updated] = await db
      .update(sessionOutputs)
      .set({ data: nextData, updatedAt: new Date() })
      .where(eq(sessionOutputs.id, row.id))
      .returning();
    await recordAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: ctx.userId,
      action: "legal_minutes_reviewed",
      targetType: "session_output",
      targetId: row.id,
      meta: { session_id: sessionId, kind: "legal_minutes" },
    });
    return toRecord(updated ?? row);
  }

  // confirm_deadline_entry
  if (row.kind !== "deadline_ledger") {
    throw new ApiError(400, "invalid_output_kind", "Đầu ra này không hỗ trợ xác nhận hạn.");
  }
  const parsed = DeadlineLedgerOutputDataSchema.safeParse(row.data);
  if (!parsed.success) {
    throw new ApiError(400, "invalid_output_data", "Dữ liệu đầu ra không hợp lệ.");
  }
  const entryIndex = Math.floor(patch.entry_index);
  const entry = parsed.data.entries[entryIndex];
  if (!entry) {
    throw new ApiError(404, "not_found", "Không tìm thấy mục hạn để xác nhận.");
  }
  const candidateIso = patch.date_iso?.trim() || entry.deadline_iso || null;
  if (!candidateIso || !/^\d{4}-\d{2}-\d{2}$/.test(candidateIso)) {
    throw new ApiError(400, "missing_due_date", "Chưa có hạn hợp lệ để xác nhận. Hãy nhập ngày cụ thể.");
  }
  const nextEntries = parsed.data.entries.map((e, i) =>
    i === entryIndex
      ? {
          ...e,
          deadline_iso: candidateIso,
          deadline_text: e.deadline_text ?? candidateIso,
          confirmed: true,
          needs_confirmation: e.needs_confirmation.filter((f) => f !== "deadline"),
        }
      : e,
  );
  const nextData = DeadlineLedgerOutputDataSchema.parse({
    ...parsed.data,
    disclaimer: LAWYER_DRAFT_DISCLAIMER_VI,
    entries: nextEntries,
    needs_confirmation: parsed.data.needs_confirmation.filter(
      (f) => !(f === "deadline" && !nextEntries.some((e) => e.needs_confirmation.includes("deadline"))),
    ),
  });

  const [updated] = await db
    .update(sessionOutputs)
    .set({ data: nextData, updatedAt: new Date() })
    .where(eq(sessionOutputs.id, row.id))
    .returning();

  await recordAuditLog({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    action: "legal_deadline_confirmed",
    targetType: "session_output",
    targetId: row.id,
    meta: { session_id: sessionId, kind: "deadline_ledger", entry_index: entryIndex },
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

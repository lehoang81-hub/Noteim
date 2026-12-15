/**
 * P1 Phase 1.10 — Tải file Word (.docx) cho Tóm tắt, Bản chép lời hoặc Biên bản họp.
 *
 * GET /api/data/sessions/[id]/export/docx?kind=summary|transcript|minutes&outputId=...
 * - Kiểm tra quyền sở hữu phiên & chưa xóa mềm: không phải chủ hoặc đã xóa mềm -> 404 (không lộ phiên tồn tại).
 * - Không gọi AI; giới hạn mềm 30 lượt/giờ/người dùng bằng hitRateLimit.
 * - Trả Content-Type .docx, Cache-Control: private, no-store, Content-Disposition có cả filename & filename*.
 * - Ghi audit_log `export_docx` (không ghi nội dung).
 */
import { and, desc, eq, isNull } from "drizzle-orm";

import { recordAuditLog } from "@/lib/data/server/audit";
import { isDoctorBetaEligible, isKtsBetaEligible, isLawyerBetaEligible } from "@/lib/data/server/beta";
import { ApiError, requireContext, routeHandler } from "@/lib/data/server/context";
import { hitRateLimit } from "@/lib/data/server/rate-limit";
import type { Speaker, Topic } from "@/lib/data/types";
import { getDb } from "@/lib/db";
import {
  actionItems,
  sessionDetails,
  sessionOutputs,
  sessions,
  transcriptSegments,
  users,
} from "@/lib/db/schema";
import { normalizeDoctorPrefs } from "@/lib/doctor/types";
import { normalizeLawyerPrefs } from "@/lib/lawyer/types";
import { buildPatientInstructionsDocx, buildSoapNoteDocx } from "@/lib/export/docx/clinical";
import { buildClientLetterDocx, buildLegalMinutesDocx } from "@/lib/export/docx/legal";
import { buildContentDisposition } from "@/lib/export/docx/filename";
import { buildMeetingMinutesDocx } from "@/lib/export/docx/minutes";
import { buildNeedsProfileDocx } from "@/lib/export/docx/needs";
import { buildSummaryDocx, buildTranscriptDocx } from "@/lib/export/docx/session-docs";
import { readReviewMeta } from "@/lib/kts/review-types";
import {
  ClientLetterOutputDataSchema,
  LegalMinutesOutputDataSchema,
  MeetingMinutesOutputDataSchema,
  NeedsProfileOutputDataSchema,
  PatientInstructionsOutputDataSchema,
  SoapNoteOutputDataSchema,
} from "@/lib/outputs/types";
import { analyzeSpeakerConfidence } from "@/lib/transcript/speaker-confidence";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DOCX_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const DOCX_EXPORT_HOURLY_MAX = 30;
const DOCX_EXPORT_WINDOW_MS = 60 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Params = { params: Promise<{ id: string }> };

function formatDateVi(d: Date): string {
  const vn = new Date(d.getTime() + 7 * 60 * 60 * 1000);
  const dd = String(vn.getUTCDate()).padStart(2, "0");
  const mm = String(vn.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = vn.getUTCFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function formatDateIsoVn(d: Date): string {
  const vn = new Date(d.getTime() + 7 * 60 * 60 * 1000);
  return vn.toISOString().slice(0, 10);
}

function formatSpeakerDisplay(
  speakerId: string,
  speakers: Speaker[],
): string {
  const sp = speakers.find((s) => s.id === speakerId);
  if (sp?.display_name?.trim()) return sp.display_name.trim();
  if (sp?.is_me) return "Bạn";
  const num = speakerId.replace(/^SPK_0?/i, "");
  return num ? `Người nói ${num}` : speakerId;
}

export const GET = routeHandler(async (request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id: sessionId } = await params;

  const url = new URL(request.url);
  const kind = url.searchParams.get("kind");
  const outputId = url.searchParams.get("outputId")?.trim() || null;

  if (
    kind !== "summary" &&
    kind !== "transcript" &&
    kind !== "minutes" &&
    kind !== "soap_note" &&
    kind !== "patient_instructions" &&
    kind !== "legal_minutes" &&
    kind !== "client_letter" &&
    kind !== "needs_profile"
  ) {
    throw new ApiError(400, "bad_request", "Loại tài liệu xuất không hợp lệ.");
  }

  // Kiểm quyền sở hữu + chưa xóa mềm; người khác hoặc phiên đã xóa mềm đều trả 404 (không lộ phiên tồn tại)
  const db = getDb();
  const sessionRow = (
    await db
      .select()
      .from(sessions)
      .where(
        and(
          eq(sessions.id, sessionId),
          eq(sessions.userId, ctx.userId),
          isNull(sessions.deletedAt),
        ),
      )
      .limit(1)
  )[0];
  if (!sessionRow) {
    throw new ApiError(404, "not_found", "Không tìm thấy buổi ghi âm.");
  }

  // Giới hạn mềm chống lạm dụng (30 lượt/giờ/người)
  if (!(await hitRateLimit(`docx:u:${ctx.userId}`, DOCX_EXPORT_HOURLY_MAX, DOCX_EXPORT_WINDOW_MS))) {
    throw new ApiError(429, "rate_limited", "Bạn tải file Word quá nhanh. Vui lòng thử lại sau.");
  }

  const dateLabel = formatDateVi(sessionRow.createdAt);
  const dateIsoVn = formatDateIsoVn(sessionRow.createdAt);
  let buf: Buffer;
  let baseFilename: string;

  try {
    if (kind === "needs_profile") {
      // P3-02: xuất Word cho hồ sơ nhu cầu khách hàng (Gói KTS)
      if (!(await isKtsBetaEligible(ctx.email))) {
        throw new ApiError(403, "kts_beta_required", "Tính năng Gói KTS chưa được mở cho tài khoản này.");
      }
      if (outputId && !UUID_RE.test(outputId)) {
        throw new ApiError(404, "not_found", "Không tìm thấy hồ sơ nhu cầu.");
      }
      const outRow = (
        await db
          .select()
          .from(sessionOutputs)
          .where(
            outputId
              ? and(
                  eq(sessionOutputs.id, outputId),
                  eq(sessionOutputs.sessionId, sessionId),
                  eq(sessionOutputs.userId, ctx.userId),
                  eq(sessionOutputs.kind, "needs_profile"),
                  eq(sessionOutputs.status, "ready"),
                )
              : and(
                  eq(sessionOutputs.sessionId, sessionId),
                  eq(sessionOutputs.userId, ctx.userId),
                  eq(sessionOutputs.kind, "needs_profile"),
                  eq(sessionOutputs.status, "ready"),
                ),
          )
          .orderBy(desc(sessionOutputs.createdAt))
          .limit(1)
      )[0];
      if (!outRow) {
        throw new ApiError(404, "not_found", "Chưa có hồ sơ nhu cầu sẵn sàng để tải.");
      }
      const parsed = NeedsProfileOutputDataSchema.safeParse(outRow.data);
      if (!parsed.success) {
        throw new ApiError(500, "export_failed", "Dữ liệu hồ sơ nhu cầu không hợp lệ.");
      }
      const reviewMeta = readReviewMeta(outRow.data);
      buf = await buildNeedsProfileDocx({
        dateLabel,
        data: reviewMeta.reviewed_at && reviewMeta.reviewed_by
          ? { ...parsed.data, reviewed_at: reviewMeta.reviewed_at, reviewed_by: reviewMeta.reviewed_by }
          : parsed.data,
      });
      // Tên file trung tính, chỉ chữ/số/dấu gạch ngang (không tên khách)
      baseFilename = `Ho-so-nhu-cau-${dateIsoVn}`;
    } else if (kind === "legal_minutes" || kind === "client_letter") {
      // P1.7b: xuất Word cho biên bản tư vấn và thư gửi khách (Gói luật sư)
      if (!(await isLawyerBetaEligible(ctx.email))) {
        throw new ApiError(403, "lawyer_beta_required", "Tính năng Gói luật sư chưa được mở cho tài khoản này.");
      }
      if (outputId && !UUID_RE.test(outputId)) {
        throw new ApiError(404, "not_found", "Không tìm thấy tài liệu tư vấn.");
      }
      const [outRow, userRow] = await Promise.all([
        db
          .select()
          .from(sessionOutputs)
          .where(
            outputId
              ? and(
                  eq(sessionOutputs.id, outputId),
                  eq(sessionOutputs.sessionId, sessionId),
                  eq(sessionOutputs.userId, ctx.userId),
                  eq(sessionOutputs.kind, kind),
                  eq(sessionOutputs.status, "ready"),
                )
              : and(
                  eq(sessionOutputs.sessionId, sessionId),
                  eq(sessionOutputs.userId, ctx.userId),
                  eq(sessionOutputs.kind, kind),
                  eq(sessionOutputs.status, "ready"),
                ),
          )
          .orderBy(desc(sessionOutputs.createdAt))
          .limit(1)
          .then((r) => r[0]),
        db
          .select({ lawyerPrefs: users.lawyerPrefs })
          .from(users)
          .where(eq(users.id, ctx.userId))
          .limit(1)
          .then((r) => r[0]),
      ]);
      if (!outRow) {
        throw new ApiError(404, "not_found", "Chưa có tài liệu sẵn sàng để tải.");
      }
      const lawyerPrefs = normalizeLawyerPrefs(userRow?.lawyerPrefs);
      if (kind === "legal_minutes") {
        const parsed = LegalMinutesOutputDataSchema.safeParse(outRow.data);
        if (!parsed.success) {
          throw new ApiError(500, "export_failed", "Dữ liệu biên bản tư vấn không hợp lệ.");
        }
        buf = await buildLegalMinutesDocx({
          dateLabel,
          lawyerName: lawyerPrefs.lawyer_display_name,
          data: parsed.data,
        });
        // Tên file trung tính, KHÔNG chứa tên khách hay số vụ việc
        baseFilename = `Ban-nhap-bien-ban-tu-van-${dateIsoVn}`;
      } else {
        const parsed = ClientLetterOutputDataSchema.safeParse(outRow.data);
        if (!parsed.success) {
          throw new ApiError(500, "export_failed", "Dữ liệu thư gửi khách không hợp lệ.");
        }
        buf = await buildClientLetterDocx({
          dateLabel,
          lawyerName: lawyerPrefs.lawyer_display_name,
          data: parsed.data,
        });
        baseFilename = `Thu-tom-tat-gui-khach-${dateIsoVn}`;
      }
    } else if (kind === "soap_note" || kind === "patient_instructions") {
      if (!(await isDoctorBetaEligible(ctx.email))) {
        throw new ApiError(403, "doctor_beta_required", "Tính năng Gói bác sĩ chưa được mở cho tài khoản này.");
      }
      if (outputId && !UUID_RE.test(outputId)) {
        throw new ApiError(404, "not_found", "Không tìm thấy tài liệu khám bệnh.");
      }
      const [outRow, userRow] = await Promise.all([
        db
          .select()
          .from(sessionOutputs)
          .where(
            outputId
              ? and(
                  eq(sessionOutputs.id, outputId),
                  eq(sessionOutputs.sessionId, sessionId),
                  eq(sessionOutputs.userId, ctx.userId),
                  eq(sessionOutputs.kind, kind),
                  eq(sessionOutputs.status, "ready"),
                )
              : and(
                  eq(sessionOutputs.sessionId, sessionId),
                  eq(sessionOutputs.userId, ctx.userId),
                  eq(sessionOutputs.kind, kind),
                  eq(sessionOutputs.status, "ready"),
                ),
          )
          .orderBy(desc(sessionOutputs.createdAt))
          .limit(1)
          .then((r) => r[0]),
        db
          .select({ doctorPrefs: users.doctorPrefs })
          .from(users)
          .where(eq(users.id, ctx.userId))
          .limit(1)
          .then((r) => r[0]),
      ]);
      if (!outRow) {
        throw new ApiError(404, "not_found", "Chưa có tài liệu sẵn sàng để tải.");
      }
      const doctorPrefs = normalizeDoctorPrefs(userRow?.doctorPrefs);
      if (kind === "soap_note") {
        const parsed = SoapNoteOutputDataSchema.safeParse(outRow.data);
        if (!parsed.success) {
          throw new ApiError(500, "export_failed", "Dữ liệu bệnh án SOAP không hợp lệ.");
        }
        buf = await buildSoapNoteDocx({
          dateLabel,
          doctorName: doctorPrefs.doctor_display_name,
          data: parsed.data,
        });
        // Tên file trung tính, KHÔNG chứa tên bệnh nhân hay nội dung buổi
        baseFilename = `Ban-nhap-SOAP-${dateIsoVn}`;
      } else {
        const parsed = PatientInstructionsOutputDataSchema.safeParse(outRow.data);
        if (!parsed.success) {
          throw new ApiError(500, "export_failed", "Dữ liệu bản dặn dò không hợp lệ.");
        }
        buf = await buildPatientInstructionsDocx({
          dateLabel,
          doctorName: doctorPrefs.doctor_display_name,
          data: parsed.data,
        });
        baseFilename = `Dan-do-benh-nhan-${dateIsoVn}`;
      }
    } else if (kind === "minutes") {
      if (outputId && !UUID_RE.test(outputId)) {
        throw new ApiError(404, "not_found", "Không tìm thấy biên bản họp.");
      }
      const outRow = (
        await db
          .select()
          .from(sessionOutputs)
          .where(
            outputId
              ? and(
                  eq(sessionOutputs.id, outputId),
                  eq(sessionOutputs.sessionId, sessionId),
                  eq(sessionOutputs.userId, ctx.userId),
                  eq(sessionOutputs.kind, "meeting_minutes"),
                  eq(sessionOutputs.status, "ready"),
                )
              : and(
                  eq(sessionOutputs.sessionId, sessionId),
                  eq(sessionOutputs.userId, ctx.userId),
                  eq(sessionOutputs.kind, "meeting_minutes"),
                  eq(sessionOutputs.status, "ready"),
                ),
          )
          .orderBy(desc(sessionOutputs.createdAt))
          .limit(1)
      )[0];

      if (!outRow) {
        throw new ApiError(404, "not_found", "Chưa có biên bản họp sẵn sàng để tải.");
      }
      const parsed = MeetingMinutesOutputDataSchema.safeParse(outRow.data);
      if (!parsed.success) {
        throw new ApiError(500, "export_failed", "Dữ liệu biên bản họp không hợp lệ.");
      }

      // Điền sẵn ngày phiên ghi âm nếu người dùng không nhập tay ngày
      const effectiveMeta = {
        ...parsed.data.meta,
        date_iso: parsed.data.meta.date_iso ?? dateIsoVn,
      };

      buf = await buildMeetingMinutesDocx(
        parsed.data.content,
        effectiveMeta,
        parsed.data.template,
      );
      baseFilename = `Bien-ban-hop-${parsed.data.content.ten_cuoc_hop || sessionRow.title}`;
    } else if (kind === "summary") {
      const [detailRow, tasks] = await Promise.all([
        db
          .select()
          .from(sessionDetails)
          .where(eq(sessionDetails.sessionId, sessionId))
          .limit(1)
          .then((r) => r[0]),
        db.select().from(actionItems).where(eq(actionItems.sessionId, sessionId)),
      ]);

      const topics = (Array.isArray(detailRow?.topics) ? detailRow.topics : []) as Topic[];
      buf = await buildSummaryDocx({
        title: sessionRow.title,
        dateLabel,
        executiveSummary: detailRow?.executiveSummary ?? null,
        topics: topics.map((t) => ({
          title: t.title,
          bullets: (t.bullets ?? []).map((b) => ({
            text: b.text,
            timestamp_sec: b.timestamp_sec,
          })),
        })),
        actionItems: tasks.map((t) => ({
          task: t.task,
          assignee: t.assigneeContactId === "c-me" ? "Bạn" : null,
          due_date: t.dueDate ?? null,
          done: t.done,
        })),
      });
      baseFilename = `Tom-tat-${sessionRow.title}`;
    } else {
      const [detailRow, segRows] = await Promise.all([
        db
          .select({ speakers: sessionDetails.speakers })
          .from(sessionDetails)
          .where(eq(sessionDetails.sessionId, sessionId))
          .limit(1)
          .then((r) => r[0]),
        db
          .select({
            id: transcriptSegments.id,
            speakerId: transcriptSegments.speakerId,
            startSec: transcriptSegments.startSec,
            endSec: transcriptSegments.endSec,
            text: transcriptSegments.text,
            textClean: transcriptSegments.textClean,
          })
          .from(transcriptSegments)
          .where(eq(transcriptSegments.sessionId, sessionId))
          .orderBy(transcriptSegments.startSec),
      ]);

      const speakers = (Array.isArray(detailRow?.speakers) ? detailRow.speakers : []) as Speaker[];
      const confidence = analyzeSpeakerConfidence(
        segRows.map((s) => ({
          id: s.id,
          speaker_id: s.speakerId,
          start_sec: s.startSec,
          end_sec: s.endSec,
        })),
      );

      const uncertaintyNote = confidence.uncertain
        ? "Nhận dạng người nói chưa chắc ở một số đoạn; vui lòng đối chiếu lại tên người nói trước khi sử dụng."
        : null;

      buf = await buildTranscriptDocx({
        title: sessionRow.title,
        dateLabel,
        uncertaintyNote,
        segments: segRows.map((s) => ({
          speakerLabel: formatSpeakerDisplay(s.speakerId, speakers),
          startSec: s.startSec,
          text: (s.textClean || s.text || "").trim(),
        })),
      });
      baseFilename = `Ban-chep-loi-${sessionRow.title}`;
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof Error && err.message === "export_too_large") {
      throw new ApiError(413, "export_too_large", "Nội dung buổi quá dài để xuất file Word.");
    }
    throw new ApiError(500, "export_failed", "Không thể tạo file Word lúc này.");
  }

  await recordAuditLog({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    action: "export_docx",
    targetType: "session",
    targetId: sessionId,
    meta: {
      kind,
      output_id:
        (kind === "minutes" ||
          kind === "soap_note" ||
          kind === "patient_instructions" ||
          kind === "needs_profile") &&
        outputId &&
        UUID_RE.test(outputId)
          ? outputId
          : undefined,
    },
  });

  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": DOCX_CONTENT_TYPE,
      "Content-Disposition": buildContentDisposition(baseFilename),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

/**
 * Nhóm (a) — user + cài đặt (AccountRepository.me/updateMe/quota) phía máy
 * chủ (C1-03b). Trả hình dạng `User` của lib/data/types.ts từ dòng `users`.
 *
 * Điều khác bản giả: người mới chưa làm quen chưa chọn nghề
 * (users.profession null) — trả "other" và mẫu tương ứng để màn hình làm
 * quen tự điền khi người dùng bấm chọn; không ghi đè giá trị null trong DB.
 */
import { and, eq, inArray, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { withReadRetry } from "@/lib/db/with-retry";
import {
  mcpAuthCodes,
  mcpClients,
  mcpTokens,
  sessions,
  termsAcceptances,
  users,
} from "@/lib/db/schema";
import { normalizeDoctorPrefs } from "@/lib/doctor/types";
import { normalizeLawyerPrefs } from "@/lib/lawyer/types";
import { normalizeKtsPrefs } from "@/lib/kts/types";
import { normalizeStudentPrefs } from "@/lib/study/types";
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION } from "@/lib/legal/versions";
import type { Lang, ListeningPrefs, Profession, Quota, User } from "../types";

import { recordAuditLog } from "./audit";
import { getCachedBetaStatus, isDoctorBetaEligible, isKtsBetaEligible, isLawyerBetaEligible, isStudentBetaEligible } from "./beta";
import { ApiError, type ServerContext } from "./context";
import {
  computeMonthlyUsedSeconds,
  PLAN_LIMITS,
  planLimitsFor,
  roundMinutes,
  vnMonthWindow,
} from "./monthly-quota";
import { deleteObjectStrict, isAudioObjectKey } from "./r2";
import { templatesOfProfession, ALL_TEMPLATES } from "./templates";

type UserRow = typeof users.$inferSelect;

/**
 * Số câu hỏi mỗi buổi của gói Free (đọc từ PLAN_LIMITS).
 */
export const FREE_CHAT_QUESTIONS_PER_SESSION = PLAN_LIMITS.free.chatQuestionsPerSession!;

/**
 * Số lần tóm tắt lại mỗi buổi của gói Free (đọc từ PLAN_LIMITS).
 */
export const FREE_RESUMMARIZE_PER_SESSION = PLAN_LIMITS.free.resummarizePerSession!;

function defaultTemplateFor(profession: Profession | null): string {
  const tpl = templatesOfProfession(profession);
  // Nghề "other" (chưa chọn nghề) không có mẫu riêng: theo mẫu mặc định của
  // bản giả (fixture user — tpl-realestate). Trả id mẫu KHÔNG TỒN TẠI làm
  // buổi tạo sau không sinh được ý tóm tắt (templateById trượt → sections rỗng).
  return tpl?.id ?? templatesOfProfession("realestate_sales")?.id ?? ALL_TEMPLATES[0]?.id ?? "";
}

/** Dòng users → hình dạng User (lib/data/types.ts). */
export function toUser(row: UserRow, doctorBetaEligible = false, lawyerBetaEligible = false, ktsBetaEligible = false, studentBetaEligible = false): User {
  const profession = (row.profession as Profession | null) ?? "other";
  return {
    id: row.id,
    display_name: row.displayName ?? "",
    honorific: (row.honorific as User["honorific"]) ?? null,
    email: row.email,
    profession,
    default_template_id: row.defaultTemplateId || defaultTemplateFor(profession),
    plan: row.plan === "pro" ? "pro" : "free",
    ui_language: (row.uiLanguage as Lang) ?? "vi",
    theme: (row.theme as User["theme"]) ?? "system",
    consent_reminder: row.consentReminder,
    consent_announcement: row.consentAnnouncement ?? undefined,
    auto_filter_silence: row.autoFilterSilence,
    geo_tagging_enabled: row.geoTaggingEnabled,
    onboarded_at: row.onboardedAt ? row.onboardedAt.toISOString() : undefined,
    default_speech_language: (row.defaultSpeechLanguage as Lang) ?? "vi",
    auto_detect_languages: row.autoDetectLanguages,
    default_report_language: (row.defaultReportLanguage as Lang) ?? "vi",
    auto_translate_on_send: row.autoTranslateOnSend,
    current_workspace_id: row.currentWorkspaceId || "",
    listening_prefs:
      (row.listeningPrefs as ListeningPrefs | null) ?? {
        enabled: false,
        denoise: true,
        level: true,
        skip_silence: true,
        skip_fillers: false,
      },
    doctor_prefs: row.doctorPrefs ? normalizeDoctorPrefs(row.doctorPrefs) : null,
    doctor_beta_eligible: doctorBetaEligible,
    lawyer_prefs: row.lawyerPrefs ? normalizeLawyerPrefs(row.lawyerPrefs) : null,
    lawyer_beta_eligible: lawyerBetaEligible,
    kts_prefs: row.ktsPrefs ? normalizeKtsPrefs(row.ktsPrefs) : null,
    kts_beta_eligible: ktsBetaEligible,
    student_prefs: row.studentPrefs ? normalizeStudentPrefs(row.studentPrefs) : null,
    student_beta_eligible: studentBetaEligible,
  };
}

export async function getMe(ctx: ServerContext): Promise<User> {
  const [row, doctorBeta, lawyerBeta, ktsBeta, studentBeta] = await Promise.all([
    withReadRetry((d) => d.select().from(users).where(eq(users.id, ctx.userId)).limit(1).then((r) => r[0]), {
      label: "me.row",
    }),
    isDoctorBetaEligible(ctx.email),
    isLawyerBetaEligible(ctx.email),
    isKtsBetaEligible(ctx.email),
    isStudentBetaEligible(ctx.email),
  ]);
  if (!row) throw new ApiError(404, "user_missing", "Không thấy người dùng");
  return toUser(row, doctorBeta, lawyerBeta, ktsBeta, studentBeta);
}

/** Các trường cài đặt client được sửa; id/email/plan/current_workspace_id không nằm trong đó. */
export const UPDATABLE_USER_FIELDS = [
  "displayName",
  "honorific",
  "profession",
  "defaultTemplateId",
  "uiLanguage",
  "theme",
  "consentReminder",
  "consentAnnouncement",
  "autoFilterSilence",
  "geoTaggingEnabled",
  "defaultSpeechLanguage",
  "autoDetectLanguages",
  "defaultReportLanguage",
  "autoTranslateOnSend",
  "listeningPrefs",
  "doctorPrefs",
  "lawyerPrefs",
  "ktsPrefs",
  "studentPrefs",
  "onboardedAt",
] as const;

export async function updateMe(ctx: ServerContext, patch: Partial<Record<(typeof UPDATABLE_USER_FIELDS)[number], unknown>>): Promise<void> {
  const db = getDb();
  const set: Record<string, unknown> = {};
  if ("displayName" in patch) set.displayName = patch.displayName ?? null;
  if ("honorific" in patch) set.honorific = patch.honorific ?? null;
  if ("profession" in patch) set.profession = patch.profession ?? null;
  if ("defaultTemplateId" in patch) set.defaultTemplateId = patch.defaultTemplateId ?? null;
  if ("uiLanguage" in patch) set.uiLanguage = patch.uiLanguage ?? "vi";
  if ("theme" in patch) set.theme = patch.theme ?? "system";
  if ("consentReminder" in patch) set.consentReminder = Boolean(patch.consentReminder);
  if ("consentAnnouncement" in patch) set.consentAnnouncement = patch.consentAnnouncement ?? null;
  if ("autoFilterSilence" in patch) set.autoFilterSilence = Boolean(patch.autoFilterSilence);
  if ("geoTaggingEnabled" in patch) set.geoTaggingEnabled = Boolean(patch.geoTaggingEnabled);
  if ("defaultSpeechLanguage" in patch) set.defaultSpeechLanguage = patch.defaultSpeechLanguage ?? "vi";
  if ("autoDetectLanguages" in patch) set.autoDetectLanguages = Boolean(patch.autoDetectLanguages);
  if ("defaultReportLanguage" in patch) set.defaultReportLanguage = patch.defaultReportLanguage ?? "vi";
  if ("autoTranslateOnSend" in patch) set.autoTranslateOnSend = Boolean(patch.autoTranslateOnSend);
  if ("listeningPrefs" in patch) set.listeningPrefs = patch.listeningPrefs ?? null;
  if ("doctorPrefs" in patch) {
    const eligible = await isDoctorBetaEligible(ctx.email);
    if (!eligible) {
      throw new ApiError(403, "doctor_beta_required", "Tài khoản chưa được bật Gói bác sĩ trong danh sách beta.");
    }
    set.doctorPrefs = patch.doctorPrefs === null ? null : normalizeDoctorPrefs(patch.doctorPrefs);
  }
  if ("lawyerPrefs" in patch) {
    const eligible = await isLawyerBetaEligible(ctx.email);
    if (!eligible) {
      throw new ApiError(403, "lawyer_beta_required", "Tài khoản chưa được bật Gói luật sư trong danh sách beta.");
    }
    set.lawyerPrefs = patch.lawyerPrefs === null ? null : normalizeLawyerPrefs(patch.lawyerPrefs);
  }
  if ("ktsPrefs" in patch) {
    const eligible = await isKtsBetaEligible(ctx.email);
    if (!eligible) {
      throw new ApiError(403, "kts_beta_required", "Tài khoản chưa được bật Gói KTS trong danh sách beta.");
    }
    set.ktsPrefs = patch.ktsPrefs === null ? null : normalizeKtsPrefs(patch.ktsPrefs);
  }
  if ("studentPrefs" in patch) {
    const eligible = await isStudentBetaEligible(ctx.email);
    if (!eligible) {
      throw new ApiError(403, "student_beta_required", "Tài khoản chưa được bật Gói sinh viên trong danh sách beta.");
    }
    set.studentPrefs = patch.studentPrefs === null ? null : normalizeStudentPrefs(patch.studentPrefs);
  }
  if ("onboardedAt" in patch && patch.onboardedAt) set.onboardedAt = new Date(patch.onboardedAt as string);
  set.updatedAt = new Date();
  if (Object.keys(set).length === 1) return; // chỉ updatedAt: không có gì sửa
  await db.update(users).set(set).where(eq(users.id, ctx.userId));
  if ("geoTaggingEnabled" in patch) {
    await recordAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: ctx.userId,
      action: "geo_setting_changed",
      targetType: "user",
      targetId: ctx.userId,
      meta: { enabled: Boolean(patch.geoTaggingEnabled) },
    });
  }
  if ("doctorPrefs" in patch) {
    const normalized = set.doctorPrefs ? normalizeDoctorPrefs(set.doctorPrefs) : null;
    await recordAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: ctx.userId,
      action: "doctor_mode_changed",
      targetType: "user",
      targetId: ctx.userId,
      // Không ghi từ riêng hay tên bác sĩ vào audit log
      meta: {
        enabled: normalized?.enabled ?? false,
        default_retention_days: normalized?.default_retention_days ?? 7,
        custom_terms_count: normalized?.custom_terms.length ?? 0,
      },
    });
  }
  if ("lawyerPrefs" in patch) {
    const normalized = set.lawyerPrefs ? normalizeLawyerPrefs(set.lawyerPrefs) : null;
    await recordAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: ctx.userId,
      action: "lawyer_mode_changed",
      targetType: "user",
      targetId: ctx.userId,
      // Không ghi từ riêng hay tên luật sư/khách vào audit log
      meta: {
        enabled: normalized?.enabled ?? false,
        default_retention_days: normalized?.default_retention_days ?? 7,
        custom_terms_count: normalized?.custom_terms.length ?? 0,
      },
    });
  }
  if ("ktsPrefs" in patch) {
    const normalized = set.ktsPrefs ? normalizeKtsPrefs(set.ktsPrefs) : null;
    await recordAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: ctx.userId,
      action: "kts_mode_changed",
      targetType: "user",
      targetId: ctx.userId,
      // Không ghi từ riêng hay tên khách vào audit log
      meta: {
        enabled: normalized?.enabled ?? false,
        default_retention_days: normalized?.default_retention_days ?? 7,
        custom_terms_count: normalized?.custom_terms.length ?? 0,
      },
    });
  }
  if ("studentPrefs" in patch) {
    const normalized = set.studentPrefs ? normalizeStudentPrefs(set.studentPrefs) : null;
    await recordAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: ctx.userId,
      action: "student_mode_changed",
      targetType: "user",
      targetId: ctx.userId,
      // Không ghi từ riêng vào audit log, chỉ số lượng
      meta: {
        enabled: normalized?.enabled ?? false,
        custom_terms_count: normalized?.custom_terms.length ?? 0,
      },
    });
  }
}

/**
 * Hạn mức theo gói (P0-01): đọc cấu hình từ PLAN_LIMITS, tính phút đã dùng
 * từ bảng `sessions` theo tháng lịch múi giờ `Asia/Ho_Chi_Minh`.
 */
export async function getQuota(ctx: ServerContext): Promise<Quota> {
  const db = getDb();
  const me = await getMe(ctx);
  const limits = planLimitsFor(me.plan);
  const now = new Date();
  const win = vnMonthWindow(now);
  const usedSec = await computeMonthlyUsedSeconds(db, ctx.userId, now);
  return {
    period_end: win.end.toISOString(),
    minutes_used: roundMinutes(usedSec),
    minutes_limit: limits.monthlyMinutes,
    max_session_minutes: limits.maxSessionMinutes,
    chat_questions_per_session: limits.chatQuestionsPerSession,
  };
}

export type TermsStatus = {
  accepted: boolean;
  terms_version: string;
  privacy_version: string;
  accepted_at: string | null;
};

/**
 * Gom một lượt dữ liệu "me" cho GET /api/data/me (fix/db-treo).
 *
 * Trước đây GET gọi getMe() (3 truy vấn) + getQuota() → gọi getMe() LẦI THỨ
 * HAI (3 truy vấn) + tổng phút + getTermsStatus() — khoảng 10 truy vấn, một
 * phần tuần tự, mỗi lượt treo là 300 s bị Vercel cắt.
 *
 * Giờ: cờ beta lấy từ bộ đệm allowlist (beta.ts, 45 s theo email) rồi ĐÚNG 3
 * truy vấn chạy song song — dòng users, điều khoản, tổng phút tháng. Kết quả
 * trả về giống hệt gọi getMe + getQuota + getTermsStatus riêng lẻ.
 */
export async function getMeBundle(
  ctx: ServerContext,
): Promise<{ user: User; quota: Quota; terms: TermsStatus }> {
  const db = getDb();
  const beta = await getCachedBetaStatus(ctx.email);
  const now = new Date();
  const win = vnMonthWindow(now);
  const [row, terms, usedSec] = await Promise.all([
    withReadRetry((d) => d.select().from(users).where(eq(users.id, ctx.userId)).limit(1), {
      label: "me.row",
    }),
    getTermsStatus(ctx),
    computeMonthlyUsedSeconds(db, ctx.userId, now),
  ]);
  if (!row[0]) throw new ApiError(404, "user_missing", "Không thấy người dùng");
  const user = toUser(row[0], beta.doctor, beta.lawyer, beta.kts, beta.student);
  const limits = planLimitsFor(user.plan);
  const quota: Quota = {
    period_end: win.end.toISOString(),
    minutes_used: roundMinutes(usedSec),
    minutes_limit: limits.monthlyMinutes,
    max_session_minutes: limits.maxSessionMinutes,
    chat_questions_per_session: limits.chatQuestionsPerSession,
  };
  return { user, quota, terms };
}

/** Kiểm tra người dùng đã đồng ý đúng phiên bản điều khoản & riêng tư hiện hành chưa (P0-02). */
export async function getTermsStatus(ctx: ServerContext): Promise<TermsStatus> {
  const row = (
    await withReadRetry(
      (d) =>
        d
          .select({ acceptedAt: termsAcceptances.acceptedAt })
          .from(termsAcceptances)
          .where(
            and(
              eq(termsAcceptances.userId, ctx.userId),
              eq(termsAcceptances.termsVersion, CURRENT_TERMS_VERSION),
              eq(termsAcceptances.privacyVersion, CURRENT_PRIVACY_VERSION),
            ),
          )
          .limit(1),
      { label: "me.terms" },
    )
  )[0];
  return {
    accepted: Boolean(row),
    terms_version: CURRENT_TERMS_VERSION,
    privacy_version: CURRENT_PRIVACY_VERSION,
    accepted_at: row ? row.acceptedAt.toISOString() : null,
  };
}

/** Lưu đồng ý điều khoản + ghi `audit_log` (`terms_accepted`). */
export async function acceptTerms(
  ctx: ServerContext,
  opts: { termsVersion: string; privacyVersion: string; locale: string; ipHash?: string | null },
): Promise<TermsStatus> {
  const db = getDb();
  const acceptedAt = new Date();
  await db
    .insert(termsAcceptances)
    .values({
      userId: ctx.userId,
      termsVersion: opts.termsVersion,
      privacyVersion: opts.privacyVersion,
      acceptedAt,
      locale: opts.locale,
      ipHash: opts.ipHash ?? null,
    })
    .onConflictDoNothing({
      target: [
        termsAcceptances.userId,
        termsAcceptances.termsVersion,
        termsAcceptances.privacyVersion,
      ],
    });
  await recordAuditLog({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    action: "terms_accepted",
    targetType: "terms",
    targetId: `${opts.termsVersion}:${opts.privacyVersion}`,
    meta: {
      terms_version: opts.termsVersion,
      privacy_version: opts.privacyVersion,
      locale: opts.locale,
    },
  });
  return getTermsStatus(ctx);
}

/**
 * Xóa tài khoản và toàn bộ dữ liệu liên quan (P1.0 M1):
 * 1. Xóa toàn bộ tệp âm thanh trên R2 (`u/<userId>/...`) của mọi buổi thuộc người dùng.
 * 2. Ghi `audit_log` (`account_deleted`) kèm số buổi & số tệp R2 đã xóa (giữ lại sau cascade với actor_user_id = null).
 * 3. Xóa dòng `noteim.users` → Postgres CASCADE dọn toàn bộ bảng liên quan.
 */
export async function deleteAccount(ctx: ServerContext): Promise<{
  deleted_sessions: number;
  deleted_audio_objects: number;
}> {
  const db = getDb();
  const me = await getMe(ctx);

  const userSessions = await db
    .select({ id: sessions.id, audioPath: sessions.audioPath })
    .from(sessions)
    .where(eq(sessions.userId, ctx.userId));

  // Xóa HẾT âm thanh trước; nếu R2 lỗi thì DỪNG, giữ nguyên tài khoản để người dùng thử lại.
  // (Xóa dòng DB trước sẽ làm mất khóa đối tượng và để lại âm thanh mồ côi trên R2.)
  let deletedAudio = 0;
  let failedAudio = 0;
  for (const row of userSessions) {
    if (row.audioPath && isAudioObjectKey(row.audioPath)) {
      try {
        await deleteObjectStrict(row.audioPath);
        deletedAudio += 1;
      } catch {
        failedAudio += 1;
      }
    }
  }
  if (failedAudio > 0) {
    throw new ApiError(
      502,
      "audio_delete_failed",
      "Chưa xóa được toàn bộ tệp âm thanh. Tài khoản chưa bị xóa — vui lòng thử lại sau ít phút.",
    );
  }

  await recordAuditLog({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    action: "account_deleted",
    targetType: "user",
    targetId: ctx.userId,
    meta: {
      plan: me.plan,
      deleted_sessions: userSessions.length,
      deleted_audio_objects: deletedAudio,
    },
  });

  // Thu danh sách client MCP gắn với người dùng này để dọn client mồ côi sau khi CASCADE xóa token/code
  const [tokClients, codeClients] = await Promise.all([
    db
      .selectDistinct({ clientId: mcpTokens.clientId })
      .from(mcpTokens)
      .where(eq(mcpTokens.userId, ctx.userId)),
    db
      .selectDistinct({ clientId: mcpAuthCodes.clientId })
      .from(mcpAuthCodes)
      .where(eq(mcpAuthCodes.userId, ctx.userId)),
  ]);
  const candidateClientIds = Array.from(
    new Set([...tokClients.map((r) => r.clientId), ...codeClients.map((r) => r.clientId)]),
  );

  await db.delete(users).where(eq(users.id, ctx.userId));

  if (candidateClientIds.length > 0) {
    await db
      .delete(mcpClients)
      .where(
        and(
          inArray(mcpClients.clientId, candidateClientIds),
          sql`NOT EXISTS (SELECT 1 FROM "noteim"."mcp_tokens" t WHERE t.client_id = ${mcpClients.clientId})`,
          sql`NOT EXISTS (SELECT 1 FROM "noteim"."mcp_auth_codes" c WHERE c.client_id = ${mcpClients.clientId})`,
        ),
      );
  }

  return {
    deleted_sessions: userSessions.length,
    deleted_audio_objects: deletedAudio,
  };
}

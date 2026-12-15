/**
 * Nhóm (a) — user + cài đặt (C1-03b). GET trả người dùng theo phiên (tự tạo
 * workspace cá nhân lần đầu); PATCH sửa cài đặt. Id người dùng lấy từ phiên,
 * không tin body.
 */
import { z } from "zod";

import { routeHandler, requireContext } from "@/lib/data/server/context";
import { deleteAccount, getMeBundle, getMe, updateMe, UPDATABLE_USER_FIELDS } from "@/lib/data/server/account";
import { isAdminEmail } from "@/lib/data/server/beta";

import { DoctorPrefsSchema } from "@/lib/doctor/types";
import { LawyerPrefsSchema } from "@/lib/lawyer/types";
import { KtsPrefsSchema } from "@/lib/kts/types";
import { StudentPrefsSchema } from "@/lib/study/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const patchSchema = z
  .object({
    display_name: z.string().max(200).optional(),
    honorific: z.enum(["anh", "chị"]).nullable().optional(),
    profession: z.string().optional(),
    default_template_id: z.string().optional(),
    ui_language: z.enum(["vi", "en", "ko"]).optional(),
    theme: z.enum(["light", "dark", "system"]).optional(),
    consent_reminder: z.boolean().optional(),
    consent_announcement: z.string().max(500).nullable().optional(),
    auto_filter_silence: z.boolean().optional(),
    geo_tagging_enabled: z.boolean().optional(),
    default_speech_language: z.enum(["vi", "en", "ko"]).optional(),
    auto_detect_languages: z.boolean().optional(),
    default_report_language: z.enum(["vi", "en", "ko"]).optional(),
    auto_translate_on_send: z.boolean().optional(),
    listening_prefs: z.record(z.string(), z.unknown()).nullable().optional(),
    doctor_prefs: DoctorPrefsSchema.partial().nullable().optional(),
    lawyer_prefs: LawyerPrefsSchema.partial().nullable().optional(),
    // P2-01 Gói sinh viên: cài đặt chế độ Buổi học (khuôn doctor_prefs/lawyer_prefs).
    student_prefs: StudentPrefsSchema.partial().nullable().optional(),
    // P-DEMO: kts_prefs bị thiếu trong schema strict (hở có sẵn từ P3-01 — PATCH
    // kts_prefs trả 400 thay vì 403 kts_beta_required, làm e2e p3-01 không chạy được).
    kts_prefs: KtsPrefsSchema.partial().nullable().optional(),
    onboarded_at: z.string().optional(),
  })
  .strict();

/** snake_case (hình dạng User client) → camelCase (cột users). */
const FIELD_MAP: Record<string, string> = {
  display_name: "displayName",
  honorific: "honorific",
  profession: "profession",
  default_template_id: "defaultTemplateId",
  ui_language: "uiLanguage",
  theme: "theme",
  consent_reminder: "consentReminder",
  consent_announcement: "consentAnnouncement",
  auto_filter_silence: "autoFilterSilence",
  geo_tagging_enabled: "geoTaggingEnabled",
  default_speech_language: "defaultSpeechLanguage",
  auto_detect_languages: "autoDetectLanguages",
  default_report_language: "defaultReportLanguage",
  auto_translate_on_send: "autoTranslateOnSend",
  listening_prefs: "listeningPrefs",
  doctor_prefs: "doctorPrefs",
  lawyer_prefs: "lawyerPrefs",
  // P2-01 Gói sinh viên
  student_prefs: "studentPrefs",
  // P-DEMO: Gói KTS (bổ sung hở schema PATCH me)
  kts_prefs: "ktsPrefs",
  onboarded_at: "onboardedAt",
};

export const GET = routeHandler(async () => {
  const ctx = await requireContext({ skipTermsCheck: true });
  // fix/db-treo: gom user + quota + terms trong MỘT lượt (≤3 truy vấn song
  // song, không gọi getMe hai lần). Hình dạng trả về không đổi.
  const { user, quota, terms } = await getMeBundle(ctx);
  return Response.json({
    user,
    quota,
    terms,
    is_admin: isAdminEmail(ctx.email),
    doctor_beta_eligible: user.doctor_beta_eligible === true,
    lawyer_beta_eligible: user.lawyer_beta_eligible === true,
    kts_beta_eligible: user.kts_beta_eligible === true,
    student_beta_eligible: user.student_beta_eligible === true,
  });
});

export const PATCH = routeHandler(async (request: Request) => {
  const ctx = await requireContext();
  let body: unknown;
  try {
    body = patchSchema.parse(await request.json());
  } catch {
    return Response.json({ error: "bad_request", message: "Thân yêu cầu không đúng cấu trúc" }, { status: 400 });
  }
  const mapped: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
    const column = FIELD_MAP[key];
    if (column && (UPDATABLE_USER_FIELDS as readonly string[]).includes(column)) mapped[column] = value;
  }
  await updateMe(ctx, mapped);
  const user = await getMe(ctx);
  return Response.json({ user });
});

export const DELETE = routeHandler(async () => {
  const ctx = await requireContext({ skipTermsCheck: true });
  const result = await deleteAccount(ctx);
  return Response.json({ ok: true, ...result });
});

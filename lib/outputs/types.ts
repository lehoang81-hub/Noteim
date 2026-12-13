import { z } from "zod";

/*
 * P1 Phase 1.2 + Phase 1.10 — Khung đầu ra có cấu trúc (session_outputs).
 * Kiểu dùng chung cho cả máy chủ và giao diện.
 */

export const OUTPUT_KINDS = [
  "action_items",
  "meeting_minutes",
  "soap_note",
  "patient_instructions",
] as const;
export const OutputKindSchema = z.enum(OUTPUT_KINDS);
export type OutputKind = z.infer<typeof OutputKindSchema>;

export const OutputStatusSchema = z.enum(["pending", "ready", "failed"]);
export type OutputStatus = z.infer<typeof OutputStatusSchema>;

export const ConfirmationFieldSchema = z.enum([
  "owner",
  "due_date",
  "numbers",
  "recipient",
  "medication",
  "allergy",
  "follow_up",
]);
export type ConfirmationField = z.infer<typeof ConfirmationFieldSchema>;

/** Một việc cần làm trích xuất từ bản chữ buổi ghi âm (kind = "action_items"). */
export const ActionItemOutputEntrySchema = z.object({
  task: z.string().min(1).max(500),
  owner: z.string().max(120).nullable(),
  due_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  due_text: z.string().max(80).nullable().optional(),
  source_segment_ids: z.array(z.string().min(1)).default([]),
  needs_confirmation: z.array(ConfirmationFieldSchema).default([]),
});
export type ActionItemOutputEntry = z.infer<typeof ActionItemOutputEntrySchema>;

export const ActionItemsOutputDataSchema = z.object({
  items: z.array(ActionItemOutputEntrySchema),
});
export type ActionItemsOutputData = z.infer<typeof ActionItemsOutputDataSchema>;

/* ---------- Phase 1.10: Biên bản họp mẫu Việt Nam (kind = "meeting_minutes") ---------- */

export const MEETING_MINUTES_TEMPLATES = ["agency", "neighborhood", "parents"] as const;
export const MeetingMinutesTemplateSchema = z.enum(MEETING_MINUTES_TEMPLATES);
export type MeetingMinutesTemplate = z.infer<typeof MeetingMinutesTemplateSchema>;

/** Thông tin hành chính người dùng tự điền trước khi tạo (AI không đụng). */
export const MeetingMinutesMetaSchema = z
  .object({
    governing_body: z.string().trim().max(120).nullable().optional().default(null),
    organization: z.string().trim().max(120).nullable().optional().default(null),
    document_number: z.string().trim().max(60).nullable().optional().default(null),
    locality: z.string().trim().max(80).nullable().optional().default(null),
    date_iso: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional()
      .default(null),
    extra_unit: z.string().trim().max(80).nullable().optional().default(null),
    school_year: z.string().trim().max(40).nullable().optional().default(null),
  })
  .strict();
export type MeetingMinutesMeta = z.infer<typeof MeetingMinutesMetaSchema>;

export const MeetingMinutesIssueSchema = z.object({
  van_de: z.string().trim().min(1).max(300),
  y_kien: z.array(z.string().trim().min(1).max(600)).max(15),
});

export const MeetingMinutesTaskSchema = z.object({
  viec: z.string().trim().min(1).max(400),
  nguoi_phu_trach: z.string().trim().max(120).nullable(),
  han: z.string().trim().max(80).nullable(),
});

/** Nội dung biên bản họp do AI trích xuất từ bản chép lời (thiếu = null, không bịa). */
export const MeetingMinutesContentSchema = z.object({
  ten_cuoc_hop: z.string().trim().max(240).nullable(),
  thoi_gian: z.string().trim().max(160).nullable(),
  dia_diem: z.string().trim().max(200).nullable(),
  chu_tri: z.string().trim().max(120).nullable(),
  thu_ky: z.string().trim().max(120).nullable(),
  thanh_phan: z.array(z.string().trim().min(1).max(120)).max(40),
  vang_mat: z.array(z.string().trim().min(1).max(120)).max(40),
  noi_dung: z.array(MeetingMinutesIssueSchema).max(12),
  ket_luan: z.array(z.string().trim().min(1).max(500)).max(12),
  viec_can_lam: z.array(MeetingMinutesTaskSchema).max(20),
});
export type MeetingMinutesContent = z.infer<typeof MeetingMinutesContentSchema>;

export const MeetingMinutesOutputDataSchema = z.object({
  template: MeetingMinutesTemplateSchema,
  meta: MeetingMinutesMetaSchema,
  content: MeetingMinutesContentSchema,
});
export type MeetingMinutesOutputData = z.infer<typeof MeetingMinutesOutputDataSchema>;

/* ---------- Phase 1.7a: Gói bác sĩ (soap_note + patient_instructions) ---------- */

/** Một ý lâm sàng gắn mã đoạn nguồn để bấm nghe lại; text = null khi số liệu lệch bản chữ gốc. */
export const ClinicalBulletSchema = z.object({
  text: z.string().max(600).nullable(),
  source_quote: z.string().max(600).nullable().optional().default(null),
  source_segment_ids: z.array(z.string().min(1)).default([]),
  needs_confirmation: z.array(ConfirmationFieldSchema).default([]),
  edited: z.boolean().optional(),
});
export type ClinicalBullet = z.infer<typeof ClinicalBulletSchema>;

export const SoapNoteOutputDataSchema = z.object({
  disclaimer: z.string().min(1).max(300),
  ly_do_kham: z.array(ClinicalBulletSchema).max(20),
  benh_su: z.array(ClinicalBulletSchema).max(30),
  tien_su_di_ung: z.object({
    has_allergy_mention: z.boolean(),
    items: z.array(ClinicalBulletSchema).max(20),
  }),
  thuoc_dang_dung: z.array(ClinicalBulletSchema).max(30),
  kham_xet_nghiem: z.object({
    chu_quan: z.array(ClinicalBulletSchema).max(30),
    khach_quan: z.array(ClinicalBulletSchema).max(30),
  }),
  danh_gia: z.array(ClinicalBulletSchema).max(20),
  ke_hoach: z.array(ClinicalBulletSchema).max(30),
  needs_confirmation: z.array(ConfirmationFieldSchema).default([]),
  removed_ungrounded_meds: z.array(z.string().max(120)).max(30).optional().default([]),
});
export type SoapNoteOutputData = z.infer<typeof SoapNoteOutputDataSchema>;

export const PatientMedicationEntrySchema = z.object({
  ten_thuoc: z.string().min(1).max(160),
  lieu_dung: z.string().max(160).nullable(),
  cach_dung: z.string().max(240).nullable(),
  so_ngay: z.string().max(80).nullable(),
  source_segment_ids: z.array(z.string().min(1)).default([]),
  needs_confirmation: z.array(ConfirmationFieldSchema).default([]),
  edited: z.boolean().optional(),
});
export type PatientMedicationEntry = z.infer<typeof PatientMedicationEntrySchema>;

export const PatientFollowUpSchema = z.object({
  date_iso: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  date_text: z.string().max(120).nullable(),
  confirmed: z.boolean().default(false),
  note: z.string().max(300).nullable().optional().default(null),
  source_segment_ids: z.array(z.string().min(1)).default([]),
  needs_confirmation: z.array(ConfirmationFieldSchema).default([]),
});
export type PatientFollowUp = z.infer<typeof PatientFollowUpSchema>;

export const PatientInstructionsOutputDataSchema = z.object({
  disclaimer: z.string().min(1).max(300),
  thuoc: z.array(PatientMedicationEntrySchema).max(30),
  can_kieng: z.array(ClinicalBulletSchema).max(20),
  dau_hieu_can_di_kham_ngay: z.array(ClinicalBulletSchema).max(20),
  tai_kham: PatientFollowUpSchema.nullable(),
  needs_confirmation: z.array(ConfirmationFieldSchema).default([]),
  removed_ungrounded_meds: z.array(z.string().max(120)).max(30).optional().default([]),
});
export type PatientInstructionsOutputData = z.infer<typeof PatientInstructionsOutputDataSchema>;

export type CreateOutputOptions = {
  template?: MeetingMinutesTemplate;
  meta?: Partial<MeetingMinutesMeta>;
};

export type SessionOutputData =
  | ActionItemsOutputData
  | MeetingMinutesOutputData
  | SoapNoteOutputData
  | PatientInstructionsOutputData;

export type SessionOutputRecord = {
  id: string;
  session_id: string;
  kind: OutputKind;
  data: SessionOutputData | null;
  version: number;
  input_hash: string;
  status: OutputStatus;
  error_code: string | null;
  created_at: string;
  updated_at: string;
};

export type SessionOutputsListResult = {
  outputs: SessionOutputRecord[];
  limit: number | null;
  used_count: number;
};

export type CreateSessionOutputResult = {
  output: SessionOutputRecord;
  /** Khi sinh gói bác sĩ trong 1 lượt gọi AI duy nhất, trả kèm bản còn lại (soap_note <-> patient_instructions). */
  sibling_output?: SessionOutputRecord;
  cached: boolean;
  limit: number | null;
  used_count: number;
};

export function isActionItemsData(
  kind: OutputKind,
  data: SessionOutputData | null,
): data is ActionItemsOutputData {
  return kind === "action_items" && data !== null && "items" in data;
}

export function isMeetingMinutesData(
  kind: OutputKind,
  data: SessionOutputData | null,
): data is MeetingMinutesOutputData {
  return kind === "meeting_minutes" && data !== null && "content" in data && "template" in data;
}

export function isSoapNoteData(
  kind: OutputKind,
  data: SessionOutputData | null,
): data is SoapNoteOutputData {
  return kind === "soap_note" && data !== null && "ly_do_kham" in data && "tien_su_di_ung" in data;
}

export function isPatientInstructionsData(
  kind: OutputKind,
  data: SessionOutputData | null,
): data is PatientInstructionsOutputData {
  return kind === "patient_instructions" && data !== null && "thuoc" in data && "can_kieng" in data;
}

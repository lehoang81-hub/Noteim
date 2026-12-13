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
  "legal_minutes",
  "client_letter",
  "deadline_ledger",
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
  "party",
  "deadline",
  "document",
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

/* ---------- Phase 1.7b: Gói luật sư (legal_minutes + client_letter + deadline_ledger) ---------- */

/** Một ý pháp lý gắn mã đoạn nguồn để bấm nghe lại; text = null khi số liệu/tên lệch bản gốc. */
export const LegalBulletSchema = z.object({
  text: z.string().max(600).nullable(),
  source_quote: z.string().max(600).nullable().optional().default(null),
  source_segment_ids: z.array(z.string().min(1)).default([]),
  needs_confirmation: z.array(ConfirmationFieldSchema).default([]),
  edited: z.boolean().optional(),
});
export type LegalBullet = z.infer<typeof LegalBulletSchema>;

export const LegalPartyEntrySchema = z.object({
  name: z.string().max(160),
  role: z.string().max(160).nullable(),
  source_segment_ids: z.array(z.string().min(1)).default([]),
  needs_confirmation: z.array(ConfirmationFieldSchema).default([]),
  edited: z.boolean().optional(),
});
export type LegalPartyEntry = z.infer<typeof LegalPartyEntrySchema>;

export const LegalTaskEntrySchema = z.object({
  task: z.string().max(400).nullable(),
  owner: z.string().max(120).nullable(),
  source_segment_ids: z.array(z.string().min(1)).default([]),
  needs_confirmation: z.array(ConfirmationFieldSchema).default([]),
  edited: z.boolean().optional(),
});
export type LegalTaskEntry = z.infer<typeof LegalTaskEntrySchema>;

/** Câu có từ khóa rủi ro (chỉ gắn nhãn cho luật sư kiểm, không giải thích pháp lý). */
export const LegalRiskFlagSchema = z.object({
  quote: z.string().max(600),
  source_segment_ids: z.array(z.string().min(1)).default([]),
});
export type LegalRiskFlag = z.infer<typeof LegalRiskFlagSchema>;

export const LegalMinutesOutputDataSchema = z.object({
  disclaimer: z.string().min(1).max(300),
  /** Thông tin vụ việc — CHỈ khi được nói trong buổi. */
  case_info: z.array(LegalBulletSchema).max(15),
  /** Các bên trong vụ việc. */
  parties: z.array(LegalPartyEntrySchema).max(10),
  /** Tóm tắt sự việc khách kể. */
  matter_summary: z.array(LegalBulletSchema).max(20),
  /** Câu hỏi khách đặt ra. */
  client_questions: z.array(LegalBulletSchema).max(15),
  /** Nội dung luật sư đã tư vấn (đúng lời luật sư, không thêm). */
  advice_given: z.array(LegalBulletSchema).max(30),
  /** Tài liệu/chứng cứ được nhắc. */
  documents_mentioned: z.array(LegalBulletSchema).max(15),
  /** Việc cần làm. */
  tasks: z.array(LegalTaskEntrySchema).max(20),
  /** Rủi ro cần luật sư kiểm (từ khóa xác định, validator tự quét). */
  risk_flags: z.array(LegalRiskFlagSchema).max(15).default([]),
  needs_confirmation: z.array(ConfirmationFieldSchema).default([]),
  removed_ungrounded_parties: z.array(z.string().max(160)).max(20).optional().default([]),
  /** P1.7b bước 5: luật sư đã bấm "Đã kiểm tra" chưa (mốc + công tắc MCP chỉ mở khi đã kiểm). */
  reviewed_by_lawyer: z.boolean().optional().default(false),
  reviewed_at: z.string().optional().nullable().default(null),
});
export type LegalMinutesOutputData = z.infer<typeof LegalMinutesOutputDataSchema>;

export const LegalLetterParagraphSchema = z.object({
  text: z.string().max(900).nullable(),
  source_segment_ids: z.array(z.string().min(1)).default([]),
  needs_confirmation: z.array(ConfirmationFieldSchema).default([]),
  edited: z.boolean().optional(),
});
export type LegalLetterParagraph = z.infer<typeof LegalLetterParagraphSchema>;

export const ClientLetterOutputDataSchema = z.object({
  disclaimer: z.string().min(1).max(300),
  greeting: z.string().max(200).nullable().optional().default(null),
  /** Những gì đã thống nhất trong buổi — giọng lịch sự, dễ hiểu. */
  paragraphs: z.array(LegalLetterParagraphSchema).max(20),
  /** Khách cần chuẩn bị. */
  preparations: z.array(LegalBulletSchema).max(15),
  needs_confirmation: z.array(ConfirmationFieldSchema).default([]),
});
export type ClientLetterOutputData = z.infer<typeof ClientLetterOutputDataSchema>;

export const DeadlineEntrySchema = z.object({
  obligation: z.string().max(400).nullable(),
  owner: z.string().max(120).nullable(),
  /** Chép nguyên văn cụm hạn trong bản chữ ("trong 15 ngày", "30/6/2026"...). */
  deadline_text: z.string().max(120).nullable(),
  /** Nguyên văn cụm mốc bắt đầu được nói rõ (để quy hạn tương đối ra ngày). */
  start_anchor_text: z.string().max(200).nullable().optional().default(null),
  deadline_iso: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional()
    .default(null),
  /** Luật sư đã xác nhận hạn (mở nút xuất .ics). */
  confirmed: z.boolean().default(false),
  source_segment_ids: z.array(z.string().min(1)).default([]),
  needs_confirmation: z.array(ConfirmationFieldSchema).default([]),
  edited: z.boolean().optional(),
});
export type DeadlineEntry = z.infer<typeof DeadlineEntrySchema>;

export const DeadlineLedgerOutputDataSchema = z.object({
  disclaimer: z.string().min(1).max(300),
  entries: z.array(DeadlineEntrySchema).max(30),
  needs_confirmation: z.array(ConfirmationFieldSchema).default([]),
});
export type DeadlineLedgerOutputData = z.infer<typeof DeadlineLedgerOutputDataSchema>;

export type CreateOutputOptions = {
  template?: MeetingMinutesTemplate;
  meta?: Partial<MeetingMinutesMeta>;
};

export type SessionOutputData =
  | ActionItemsOutputData
  | MeetingMinutesOutputData
  | SoapNoteOutputData
  | PatientInstructionsOutputData
  | LegalMinutesOutputData
  | ClientLetterOutputData
  | DeadlineLedgerOutputData;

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
  /** P1.7b: các đầu ra còn lại trong cùng nhóm 1 lượt AI (nhóm luật sư có 3 phần). */
  related_outputs?: SessionOutputRecord[];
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

export function isLegalMinutesData(
  kind: OutputKind,
  data: SessionOutputData | null,
): data is LegalMinutesOutputData {
  return kind === "legal_minutes" && data !== null && "case_info" in data && "parties" in data;
}

export function isClientLetterData(
  kind: OutputKind,
  data: SessionOutputData | null,
): data is ClientLetterOutputData {
  return kind === "client_letter" && data !== null && "paragraphs" in data && "preparations" in data;
}

export function isDeadlineLedgerData(
  kind: OutputKind,
  data: SessionOutputData | null,
): data is DeadlineLedgerOutputData {
  return kind === "deadline_ledger" && data !== null && "entries" in data;
}

/** Nhóm đầu ra do MỘT lượt AI duy nhất sinh (cặp bác sĩ / nhóm ba luật sư). */
export function outputBundleGroupFor(kind: OutputKind): OutputKind[] | null {
  if (kind === "soap_note" || kind === "patient_instructions") {
    return ["soap_note", "patient_instructions"];
  }
  if (kind === "legal_minutes" || kind === "client_letter" || kind === "deadline_ledger") {
    return ["legal_minutes", "client_letter", "deadline_ledger"];
  }
  return null;
}

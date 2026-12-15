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
  "needs_profile",
  "study_pack",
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

/**
 * Bằng chứng khách nói (bản ghi xác nhận nội bộ) — khớp `evidence_index` của
 * Hợp đồng liên app v0.1.1 mục 4: câu ≤200 ký tự + mốc giây + người nói;
 * người nói chưa đặt tên thì `speaker: null` kèm `speaker_named: false`.
 * CẤM dùng cụm "bằng chứng pháp lý" ở mọi nơi hiển thị — chỉ "câu khách nói".
 */
export const NeedsEvidenceSchema = z.object({
  quote: z.string().max(200),
  timestamp_sec: z.number().min(0),
  speaker: z.string().max(120).nullable(),
  speaker_named: z.boolean(),
});
export type NeedsEvidence = z.infer<typeof NeedsEvidenceSchema>;

export const NEEDS_FIELD_STATUS_VALUES = ["ai_extracted", "client_confirmed", "architect_edited"] as const;
export type NeedsFieldStatus = (typeof NEEDS_FIELD_STATUS_VALUES)[number];

export const NeedsMemberRoleSchema = z.object({
  label: z.string().max(120),
  relation: z.string().max(120).nullable(),
  /** "quyết" hay "góp ý" — chỉ khi khách nói rõ; không rõ thì null + cần xác nhận. */
  decision_role: z.string().max(60).nullable(),
});
export type NeedsMemberRole = z.infer<typeof NeedsMemberRoleSchema>;

/** Một ưu tiên giữ NGUYÊN VĂN khách nói + khóa Archi-Flow khớp được (null = ngoài bảng). */
export const NeedsPrioritySchema = z.object({
  label: z.string().max(200),
  key: z.string().max(60).nullable(),
});
export type NeedsPriority = z.infer<typeof NeedsPrioritySchema>;

export const NeedsSpaceSchema = z.object({
  /** Khóa không gian của Archi-Flow; ngoài bảng SPACE_KEYS thì null + cần xác nhận. */
  key: z.string().max(60).nullable(),
  /** Nguyên văn khách gọi không gian ("phòng thờ", "bếp"...). */
  label: z.string().max(120),
  /** like|dislike|skip; không rõ thì null. */
  stance: z.enum(["like", "dislike", "skip"]).nullable(),
});
export type NeedsSpace = z.infer<typeof NeedsSpaceSchema>;

export const NeedsBudgetHintSchema = z.object({
  /** Khóa hạng mục Archi-Flow (BUDGET_KEYS); ngoài bảng thì null + cần xác nhận. */
  key: z.string().max(60).nullable(),
  label: z.string().max(120),
  amount_vnd: z.number().min(0).nullable(),
});
export type NeedsBudgetHint = z.infer<typeof NeedsBudgetHintSchema>;

export const NeedsSiteFactSchema = z.object({
  text: z.string().max(300),
});
export type NeedsSiteFact = z.infer<typeof NeedsSiteFactSchema>;

export const NeedsConflictPositionSchema = z.object({
  who: z.string().max(120).nullable(),
  wants: z.string().max(300),
});
export type NeedsConflictPosition = z.infer<typeof NeedsConflictPositionSchema>;

/**
 * Hồ sơ nhu cầu nháp — khớp NeedsProfile v1 (hợp đồng mục 4) nhưng giữ thêm
 * nhãn nguyên văn + khóa khớp được để màn xem chỉ đọc của KTS dựng "cần xác
 * nhận". KHÔNG chia 100 điểm ngân sách; KHÔNG phán đúng sai trong mâu thuẫn;
 * KHÔNG viết "đã kiểm tra pháp lý" ở bất kỳ trường nào.
 */
export const NeedsProfileOutputDataSchema = z.object({
  disclaimer: z.string().min(1).max(300),
  members: z.object({
    elders: z.number().int().min(0).nullable(),
    adults: z.number().int().min(0).nullable(),
    kidsUnder10: z.number().int().min(0).nullable(),
    kidsOver10: z.number().int().min(0).nullable(),
    helper: z.number().int().min(0).nullable(),
    workFromHome: z.number().int().min(0).nullable(),
    pets: z.number().int().min(0).nullable(),
  }),
  member_roles: z.array(NeedsMemberRoleSchema).max(10),
  daily: z.object({
    wake: z.string().max(20).nullable(),
    cook: z.string().max(20).nullable(),
    dish: z.string().max(20).nullable(),
    nightWake: z.string().max(20).nullable(),
  }),
  priorities: z.array(NeedsPrioritySchema).max(5),
  spaces: z.array(NeedsSpaceSchema).max(10),
  budget: z.object({
    total_vnd: z.number().min(0).nullable(),
    category_hints_vnd: z.array(NeedsBudgetHintSchema).max(8),
    cut_first: z.string().max(40).nullable(),
  }),
  notes: z.object({
    not_accept: z.string().max(600).nullable(),
    current_home: z.string().max(600).nullable(),
  }),
  site: z.object({
    stated_facts: z.array(NeedsSiteFactSchema).max(10),
    needs_verification: z.array(z.string().max(120)).max(10),
  }),
  conflicts: z
    .array(
      z.object({
        topic: z.string().max(120),
        positions: z.array(NeedsConflictPositionSchema).max(4),
      }),
    )
    .max(5),
  field_status: z.record(z.string(), z.enum(NEEDS_FIELD_STATUS_VALUES)),
  evidence_index: z.record(z.string(), NeedsEvidenceSchema),
  speaker_reliability: z.enum(["ok", "low"]),
  removed_fields: z.array(z.string()).max(30),
});
export type NeedsProfileOutputData = z.infer<typeof NeedsProfileOutputDataSchema>;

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
  | DeadlineLedgerOutputData
  | NeedsProfileOutputData
  | StudyPackOutputData;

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

export function isNeedsProfileData(
  kind: OutputKind,
  data: SessionOutputData | null,
): data is NeedsProfileOutputData {
  return kind === "needs_profile" && data !== null && "priorities" in data && "spaces" in data;
}

export function isStudyPackData(
  kind: OutputKind,
  data: SessionOutputData | null,
): data is StudyPackOutputData {
  return kind === "study_pack" && data !== null && "study_notes" in data && "lecturer_cues" in data;
}

/* ---------- P2-01: Gói sinh viên — ghi chú học tập + điểm thầy nhấn/bài tập (study_pack) ---------- */

/** Một ý học tập: trích NGUYÊN VĂN ≤200 ký tự từ bản chữ (validator kiểm, sai thì loại). */
export const StudyBulletSchema = z.object({
  text: z.string().max(600),
  source_quote: z.string().max(200),
  source_segment_ids: z.array(z.string().min(1)).default([]),
  edited: z.boolean().optional(),
});
export type StudyBullet = z.infer<typeof StudyBulletSchema>;

export const StudyCueKindSchema = z.enum(["emphasis", "assignment"]);
export type StudyCueKind = z.infer<typeof StudyCueKindSchema>;

/**
 * Một điểm thầy nhấn hoặc bài tập/hạn nộp. Hạn tương đối CHỈ quy ra ngày khi
 * mốc bắt đầu được nói rõ trong cùng bản chữ; không rõ → "cần xác nhận" và
 * người dùng nhập ngày — khuôn `deadline_ledger` của Gói luật sư.
 */
export const StudyCueSchema = z.object({
  kind: StudyCueKindSchema,
  text: z.string().max(600),
  source_quote: z.string().max(200),
  source_segment_ids: z.array(z.string().min(1)).default([]),
  /** Nguyên văn cụm hạn trong bản chữ ("thứ Hai tuần sau"). */
  due_text: z.string().max(120).nullable(),
  /** Nguyên văn mốc bắt đầu được nói rõ ("hôm nay thứ Sáu..."); không có → null. */
  start_anchor_text: z.string().max(200).nullable(),
  /** Ngày đã quy (chỉ khi mốc bắt đầu rõ + quy được); không thì null. */
  due_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  /** Người dùng đã nhập/xác nhận hạn — mở khóa nút xuất .ics (khuôn deadline_ledger). */
  confirmed: z.boolean().default(false),
  edited: z.boolean().optional(),
});
export type StudyCue = z.infer<typeof StudyCueSchema>;

/**
 * Gói học tập từ MỘT lượt AI (P2-01 chỉ sinh HAI phần: study_notes +
 * lecturer_cues). Flashcards/quiz bổ sung sau (P2-02/P2-03) mà không đổi cấu
 * trúc cũ — trường `version` trong data đánh dấu hình dạng JSON.
 */
export const StudyPackOutputDataSchema = z.object({
  disclaimer: z.string().min(1).max(300),
  study_notes: z.object({
    main_ideas: z.array(StudyBulletSchema).max(10),
    concepts: z.array(StudyBulletSchema).max(12),
    examples: z.array(StudyBulletSchema).max(10),
    exam_watch: z.array(StudyBulletSchema).max(8),
  }),
  lecturer_cues: z.object({
    emphases: z.array(StudyCueSchema).max(10),
    assignments: z.array(StudyCueSchema).max(10),
  }),
  /** Các ý/điểm bị validator loại (không có nguồn thật/không có dấu hiệu) — không đoán. */
  removed_items: z.array(z.string().max(200)).max(20),
  needs_confirmation: z.array(ConfirmationFieldSchema).default([]),
  version: z.number().int().min(1),
});
export type StudyPackOutputData = z.infer<typeof StudyPackOutputDataSchema>;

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

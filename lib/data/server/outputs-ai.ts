/**
 * Registry & bộ sinh đầu ra có cấu trúc cho `session_outputs` (P1 Phase 1.2).
 *
 * Quy tắc:
 * - Mỗi kind đăng ký trong `OUTPUT_REGISTRY` gồm `{ version, schema, responseSchema, systemPrompt, generate }`.
 * - Quyền riêng tư: chỉ gửi bản chữ (`segments`), KHÔNG gửi vị trí, tiêu đề hay thông tin cá nhân khác cho Gemini.
 * - Gọi Gemini JSON mode (`geminiJsonCall` — temperature 0.1, tự ghi `ai_usage_events`), thử lại tối đa 1 lần
 *   khi lỗi mạng hoặc JSON/Zod hỏng.
 * - Validator xác định (giống P0.2): kiểm tra `owner` và số liệu có xuất hiện trong bản chữ gốc hay không;
 *   sai hoặc thiếu thì đặt `null` và đưa vào `needs_confirmation` — KHÔNG đoán.
 */
import { z, type ZodType } from "zod";

import {
  ActionItemsOutputDataSchema,
  ClientLetterOutputDataSchema,
  DeadlineLedgerOutputDataSchema,
  NeedsProfileOutputDataSchema,
  StudyPackOutputDataSchema,
  type NeedsProfileOutputData,
  type StudyPackOutputData,
  LegalMinutesOutputDataSchema,
  MeetingMinutesMetaSchema,
  MeetingMinutesOutputDataSchema,
  PatientInstructionsOutputDataSchema,
  SoapNoteOutputDataSchema,
  type ActionItemOutputEntry,
  type ActionItemsOutputData,
  type ClientLetterOutputData,
  type ConfirmationField,
  type CreateOutputOptions,
  type DeadlineLedgerOutputData,
  type LegalMinutesOutputData,
  type MeetingMinutesContent,
  type MeetingMinutesOutputData,
  type MeetingMinutesTemplate,
  type OutputKind,
  type PatientInstructionsOutputData,
  type SessionOutputData,
  type SoapNoteOutputData,
} from "@/lib/outputs/types";
import {
  buildClinicalUserPrompt,
  CLINICAL_BUNDLE_RESPONSE_SCHEMA,
  CLINICAL_BUNDLE_SYSTEM_PROMPT,
  CLINICAL_BUNDLE_VERSION,
} from "@/lib/outputs/clinical-prompt";
import {
  validateClinicalBundle,
  type RawClinicalBundle,
  type ValidatedClinicalBundle,
} from "@/lib/outputs/clinical-validator";
import {
  buildLegalUserPrompt,
  LEGAL_BUNDLE_RESPONSE_SCHEMA,
  LEGAL_BUNDLE_SYSTEM_PROMPT,
  LEGAL_BUNDLE_VERSION,
  type LegalTranscriptSegment,
} from "@/lib/outputs/legal-prompt";
import {
  NEEDS_PROFILE_RESPONSE_SCHEMA,
  NEEDS_PROFILE_SYSTEM_PROMPT,
  NEEDS_PROFILE_VERSION,
  buildNeedsUserPrompt,
  chunkSegmentsBySize,
  type NeedsTranscriptSegment,
} from "@/lib/outputs/needs-prompt";
import {
  validateNeedsProfile,
} from "@/lib/outputs/needs-validator";
// P2-01: Gói sinh viên — study_pack (khuôn needs_profile)
import {
  STUDY_PACK_RESPONSE_SCHEMA,
  STUDY_PACK_SYSTEM_PROMPT,
  STUDY_PACK_VERSION,
  buildStudyMergePrompt,
  buildStudyUserPrompt,
  chunkStudySegments,
  type StudyTranscriptSegment,
} from "@/lib/outputs/study-prompt";
import {
  validateStudyPack,
} from "@/lib/outputs/study-validator";
import { extractMentionedAmountsVnd } from "@/lib/vi/money";
import {
  validateLegalBundle,
  type RawLegalBundle,
  type ValidatedLegalBundle,
} from "@/lib/outputs/legal-validator";
import {
  buildMeetingMinutesSystemPrompt,
  buildMeetingMinutesUserPrompt,
  sanitizeMeetingMinutesContent,
} from "@/lib/outputs/minutes-prompt";
import { normalizeForMatch, sanitizeActionRecipient } from "@/lib/outputs/recipient-validator";

import { resolveVietnameseDate } from "@/lib/vi/date";
import { MEDICAL_DRUG_NAMES } from "@/lib/vi/medical-terms";

import { geminiDoctorModel, geminiJsonCall } from "./gemini";
import { geminiFakeActive } from "./summarize";

export type OutputTranscriptSegment = {
  id: string;
  speaker_id: string;
  text: string;
};

export type OutputGenerateOptions = CreateOutputOptions & {
  /** Thời điểm gốc của buổi ghi âm (quy về ngày Việt Nam UTC+7 khi giải mã hạn ngày). */
  referenceDateVN?: Date | string;
};

export type OutputKindSpec<T extends SessionOutputData = SessionOutputData> = {
  kind: OutputKind;
  version: number;
  schema: ZodType<T>;
  systemPrompt: string;
  responseSchema: Record<string, unknown>;
  generate: (segments: OutputTranscriptSegment[], options?: OutputGenerateOptions) => Promise<T>;
};

const RawActionItemSchema = z.object({
  task: z.string().min(1).max(600),
  owner: z.string().max(160).nullable().optional(),
  due_date: z.string().max(32).nullable().optional(),
  due_text: z.string().max(120).nullable().optional(),
  source_segment_ids: z.array(z.string()).optional().default([]),
});

const RawActionItemsResponseSchema = z.object({
  items: z.array(RawActionItemSchema).max(50),
});

type RawActionItemsResponse = z.infer<typeof RawActionItemsResponseSchema>;

const ACTION_ITEMS_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    items: {
      type: "array",
      description: "Danh sách việc cần làm trích xuất trực tiếp từ bản chữ",
      items: {
        type: "object",
        properties: {
          task: {
            type: "string",
            description: "Mô tả ngắn gọn, rõ ràng việc cần làm, giữ nguyên số liệu gốc và đúng người nhận như lời nói",
          },
          owner: {
            type: "string",
            nullable: true,
            description: "Tên người phụ trách nếu bản chữ nói rõ; KHÔNG đoán, nếu không rõ để null",
          },
          due_date: {
            type: "string",
            nullable: true,
            description: "Hạn chót định dạng YYYY-MM-DD nếu bản chữ nêu rõ ngày dương lịch đầy đủ; nếu là ngày tương đối/âm lịch hoặc không rõ để null",
          },
          due_text: {
            type: "string",
            nullable: true,
            description: "Cụm từ chỉ thời hạn nguyên văn trong bản chữ (ví dụ 'thứ Sáu tuần sau', 'rằm tháng Giêng', 'mùng 5', '15/12/2026'); nếu không nêu để null",
          },
          source_segment_ids: {
            type: "array",
            items: { type: "string" },
            description: "Danh sách mã đoạn [id] trong bản chữ làm căn cứ cho việc này",
          },
        },
        required: ["task", "owner", "due_date", "due_text", "source_segment_ids"],
      },
    },
  },
  required: ["items"],
};

const ACTION_ITEMS_SYSTEM_PROMPT = [
  "Bạn là trợ lý trích xuất danh sách việc cần làm (action items) từ bản chữ buổi ghi âm.",
  "Quy tắc bắt buộc:",
  "1. Chỉ trích xuất các việc thực sự được nhắc tới trong bản chữ. Không bịa thêm việc.",
  "2. Trường owner (người phụ trách): chỉ điền tên đúng như xuất hiện trong bản chữ. Nếu bản chữ không nói rõ ai làm, BẮT BUỘC đặt null. KHÔNG đoán.",
  "3. Trường due_text: chép nguyên văn cụm thời hạn trong bản chữ (ví dụ 'thứ Sáu tuần sau', 'rằm tháng Giêng', 'cuối tháng', '15/12/2026'). KHÔNG tự tính ngày tương đối hay đổi âm lịch — hệ thống sẽ tự quy đổi xác định.",
  "4. Trường due_date: chỉ điền định dạng ISO YYYY-MM-DD nếu bản chữ nêu rõ ngày dương lịch đầy đủ. Nếu là cụm tương đối/âm lịch/mơ hồ -> đặt null ở due_date và điền cụm gốc vào due_text.",
  "5. Giữ nguyên số liệu, mốc tiền, phần trăm đúng như bản chữ gốc. Không tự làm tròn hay suy diễn số mới.",
  "6. Giữ nguyên người nhận/đối tượng đúng như lời nói ('cho em', 'cho anh Nam', 'cho chị', 'cho khách'). TUYỆT ĐỐI không thay bằng từ khái quát ('mọi người', 'cả nhóm', 'các bạn', 'tất cả', 'team', 'khách hàng') và không thêm người nhận khi lời nói không nêu.",
  "7. Điền source_segment_ids bằng đúng mã đoạn [id] tương ứng trong bản chữ.",
  "8. Trả về duy nhất JSON hợp lệ theo schema đã khai báo.",
].join("\n");

function extractNumericTokens(input: string): string[] {
  const matches = input.match(/\d+(?:[.,]\d+)*/g);
  return matches ? matches : [];
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Validator xác định cho `action_items`:
 * - Kiểm tra `owner` xuất hiện trong bản chữ gốc (không phân biệt hoa thường/dấu); sai -> đặt `null` + `needs_confirmation: ["owner"]`.
 * - Kiểm tra `due_date` hợp lệ `YYYY-MM-DD`; thiếu/sai -> đặt `null` + `needs_confirmation: ["due_date"]`.
 * - Kiểm tra số liệu trong `task` có xuất hiện trong bản chữ gốc; nếu lệch -> thêm `"numbers"` vào `needs_confirmation`.
 * - Kiểm tra cụm người nhận khái quát ("cho mọi người", "cho cả nhóm"...) không có trong đoạn nguồn -> bỏ khỏi `task` + thêm `"recipient"` vào `needs_confirmation`.
 * - Lọc `source_segment_ids` chỉ giữ các mã đoạn có thật trong bản chữ.
 */
export function validateActionItemsOutput(
  raw: RawActionItemsResponse,
  segments: OutputTranscriptSegment[],
  referenceDateVN: Date | string = new Date(),
): ActionItemsOutputData {
  const segmentById = new Map(segments.map((s) => [s.id, s]));
  const combinedRaw = segments.map((s) => `${s.speaker_id} ${s.text}`).join(" ");
  const normalizedTranscript = normalizeForMatch(combinedRaw);

  const transcriptNumbers = new Set<string>();
  for (const tok of extractNumericTokens(combinedRaw)) {
    transcriptNumbers.add(tok);
    transcriptNumbers.add(tok.replace(/[.,]/g, ""));
  }

  const items: ActionItemOutputEntry[] = [];
  for (const entry of raw.items) {
    const rawTask = entry.task.trim().slice(0, 500);
    if (!rawTask) continue;

    const needs = new Set<ConfirmationField>();
    const sourceIds = Array.from(
      new Set((entry.source_segment_ids ?? []).filter((id) => segmentById.has(id))),
    );
    const sourceQuote =
      sourceIds.length > 0
        ? sourceIds
            .map((id) => segmentById.get(id)?.text ?? "")
            .filter(Boolean)
            .join(" ")
        : null;

    const sanitizedRecipient = sanitizeActionRecipient(rawTask, sourceQuote);
    const task = (sanitizedRecipient.task || rawTask).slice(0, 500);
    if (sanitizedRecipient.stripped) {
      needs.add("recipient");
    }

    let owner: string | null = entry.owner?.trim() ? entry.owner.trim().slice(0, 120) : null;
    if (!owner) {
      needs.add("owner");
    } else {
      const normalizedOwner = normalizeForMatch(owner);
      if (!normalizedOwner || !normalizedTranscript.includes(normalizedOwner)) {
        owner = null;
        needs.add("owner");
      }
    }

    const rawDueText = entry.due_text?.trim() ? entry.due_text.trim().slice(0, 80) : null;
    let dueDate: string | null = entry.due_date?.trim() ? entry.due_date.trim() : null;
    let dueText: string | null = null;

    if (rawDueText) {
      const resolved = resolveVietnameseDate(rawDueText, referenceDateVN);
      dueText = rawDueText;
      if (resolved.date) {
        dueDate = resolved.date;
        if (resolved.needsConfirmation) {
          needs.add("due_date");
        }
      } else {
        dueDate = null;
        needs.add("due_date");
      }
    } else if (!dueDate || !isValidIsoDate(dueDate)) {
      dueDate = null;
      needs.add("due_date");
    }

    const taskNumbers = extractNumericTokens(task);
    for (const num of taskNumbers) {
      const stripped = num.replace(/[.,]/g, "");
      if (!transcriptNumbers.has(num) && !transcriptNumbers.has(stripped)) {
        needs.add("numbers");
        break;
      }
    }

    items.push({
      task,
      owner,
      due_date: dueDate,
      ...(dueText ? { due_text: dueText } : {}),
      source_segment_ids: sourceIds,
      needs_confirmation: Array.from(needs),
    });
  }

  return ActionItemsOutputDataSchema.parse({ items });
}

function formatTranscriptForPrompt(segments: OutputTranscriptSegment[]): string {
  // Chỉ gửi bản chữ — KHÔNG gửi tiêu đề, vị trí hay thông tin cá nhân khác
  return segments
    .slice(0, 400)
    .map((s) => `[${s.id}] ${s.speaker_id}: ${s.text}`)
    .join("\n");
}

/** Trích cụm ngày kiểu Việt phổ biến cho chế độ GEMINI_FAKE=1 (kiểm thử). */
function extractFakeVietnameseDatePhrase(text: string): string | null {
  const patterns: RegExp[] = [
    /(?:thứ\s+(?:hai|ba|tư|năm|sáu|bảy|[2-7])|chủ\s+nhật|cn)\s+(?:tuần\s+(?:này|sau|tới))/i,
    /\brằm\s+tháng\s+(?:giêng|chạp|một|hai|ba|tư|năm|sáu|bảy|tám|chín|mười|mười\s+một|mười\s+hai|\d{1,2})\b/i,
    /\bm(?:ù|ồ)ng\s+(?:1|một)\s+tết\b/i,
    /\b(?:30|ba\s+mươi)\s+tết\b/i,
    /\btrung\s+thu\b/i,
    /\bngày\s+\d{1,2}\s+tháng\s+\d{1,2}(?:\s+nhuận)?\s+âm(?:\s+lịch)?\b/i,
    /\b\d{1,2}\s+âm(?:\s+lịch)?\b/i,
    /\bđầu\s+tháng\s+(?:sau|tới)\b/i,
    /\bcuối\s+tháng(?:\s+(?:này|sau|tới))?\b/i,
    /\b(?:hôm\s+nay|ngày\s+mai|ngày\s+kia)\b/i,
    /\bm(?:ù|ồ)ng\s+(?:\d{1,2}|một|hai|ba|tư|năm|sáu|bảy|tám|chín|mười)\b/i,
    /\b(?:trước\s+tết|sau\s+tết|cuối\s+tuần|tuần\s+sau)\b/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m?.[0]) return m[0].trim();
  }
  return null;
}

function buildFakeActionItems(segments: OutputTranscriptSegment[]): RawActionItemsResponse {
  const joined = segments.map((s) => s.text).join(" ");
  if (joined.includes("[output-fail]")) {
    throw new Error("gemini_fake_failed");
  }

  const first = segments[0];
  const second = segments[1];

  const items: RawActionItemsResponse["items"] = [];

  if (joined.includes("[hallucinate-owner]")) {
    items.push({
      task: "Gửi báo giá 999999 USD cho khách hàng",
      owner: "NguoiKhongTonTai",
      due_date: "invalid-date",
      due_text: null,
      source_segment_ids: first ? [first.id, "seg-khong-ton-tai"] : [],
    });
  }

  const recipientSeg = segments.find(
    (s) => s.text.includes("toàn bộ đề án cho em") || s.text.includes("[generic-recipient]"),
  );
  if (recipientSeg) {
    items.push({
      task: "Gửi lại toàn bộ đề án cho mọi người",
      owner: null,
      due_date: null,
      due_text: null,
      source_segment_ids: [recipientSeg.id],
    });
  }

  if (first) {
    const snippet = first.text.replace(/\[[^\]]+\]/g, "").trim().slice(0, 120);
    const firstIso = first.text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
    const firstViDate = firstIso ? null : extractFakeVietnameseDatePhrase(first.text);
    items.push({
      task: snippet || "Rà soát nội dung buổi trao đổi và gửi biên bản",
      owner: null,
      due_date: firstIso ? firstIso[1] : null,
      due_text: firstViDate,
      source_segment_ids: [first.id],
    });
  }

  if (second) {
    const snippet2 = second.text.replace(/\[[^\]]+\]/g, "").trim().slice(0, 120);
    const secondIso = second.text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
    const secondViDate = secondIso ? null : extractFakeVietnameseDatePhrase(second.text);
    items.push({
      task: snippet2 || "Xác nhận lại lịch hẹn với nhóm liên quan",
      owner: null,
      due_date: secondIso ? secondIso[1] : null,
      due_text: secondViDate,
      source_segment_ids: [second.id],
    });
  }

  if (items.length === 0) {
    items.push({
      task: "Rà soát và chốt danh sách việc cần làm sau buổi trao đổi",
      owner: null,
      due_date: null,
      due_text: null,
      source_segment_ids: [],
    });
  }

  return { items };
}

async function generateActionItems(
  segments: OutputTranscriptSegment[],
  options?: OutputGenerateOptions,
): Promise<ActionItemsOutputData> {
  const refDate = options?.referenceDateVN ?? new Date();
  if (geminiFakeActive()) {
    const rawFake = buildFakeActionItems(segments);
    return validateActionItemsOutput(rawFake, segments, refDate);
  }

  const userPrompt = `Bản chữ buổi ghi âm:\n${formatTranscriptForPrompt(segments)}`;
  let lastErrorCode = "ai_failed";

  // Thử tối đa 2 lần (1 lần chính + 1 lần thử lại khi Gemini lỗi hoặc JSON hỏng)
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const rawText = await geminiJsonCall({
        system: ACTION_ITEMS_SYSTEM_PROMPT,
        user: userPrompt,
        responseSchema: ACTION_ITEMS_RESPONSE_SCHEMA,
        maxOutputTokens: 2048,
        logTag: "output:action_items",
      });

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        lastErrorCode = "gemini_invalid_json";
        continue;
      }

      const parsed = RawActionItemsResponseSchema.safeParse(parsedJson);
      if (!parsed.success) {
        lastErrorCode = "gemini_schema_invalid";
        continue;
      }

      return validateActionItemsOutput(parsed.data, segments, refDate);
    } catch (err) {
      // Không lưu thông điệp lỗi nội bộ của Gemini (có thể lộ chi tiết hệ thống ra client).
      void err;
      lastErrorCode = "gemini_call_failed";
    }
  }

  throw new Error(lastErrorCode);
}

const MEETING_MINUTES_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    ten_cuoc_hop: { type: "string", nullable: true },
    thoi_gian: { type: "string", nullable: true },
    dia_diem: { type: "string", nullable: true },
    chu_tri: { type: "string", nullable: true },
    thu_ky: { type: "string", nullable: true },
    thanh_phan: { type: "array", items: { type: "string" } },
    vang_mat: { type: "array", items: { type: "string" } },
    noi_dung: {
      type: "array",
      items: {
        type: "object",
        properties: {
          van_de: { type: "string" },
          y_kien: { type: "array", items: { type: "string" } },
        },
        required: ["van_de", "y_kien"],
      },
    },
    ket_luan: { type: "array", items: { type: "string" } },
    viec_can_lam: {
      type: "array",
      items: {
        type: "object",
        properties: {
          viec: { type: "string" },
          nguoi_phu_trach: { type: "string", nullable: true },
          han: { type: "string", nullable: true },
        },
        required: ["viec", "nguoi_phu_trach", "han"],
      },
    },
  },
  required: [
    "ten_cuoc_hop",
    "thoi_gian",
    "dia_diem",
    "chu_tri",
    "thu_ky",
    "thanh_phan",
    "vang_mat",
    "noi_dung",
    "ket_luan",
    "viec_can_lam",
  ],
};

function buildFakeMeetingMinutes(
  segments: OutputTranscriptSegment[],
  template: MeetingMinutesTemplate,
): MeetingMinutesContent {
  const joined = segments.map((s) => s.text).join(" ");
  if (joined.includes("[output-fail]")) {
    throw new Error("gemini_fake_failed");
  }
  const snippet = (segments[0]?.text ?? "Trao đổi triển khai kế hoạch công tác")
    .replace(/\[[^\]]+\]/g, "")
    .trim()
    .slice(0, 140);

  const titleByTemplate: Record<MeetingMinutesTemplate, string> = {
    agency: "Sơ kết công tác và thống nhất kế hoạch triển khai",
    neighborhood: "Họp tổ dân phố lấy ý kiến các hộ dân về vệ sinh và trật tự khu phố",
    parents: "Họp phụ huynh đầu học kỳ và tiếp thu kiến nghị của phụ huynh",
  };
  const opinionPrefix =
    template === "neighborhood"
      ? "Đại diện hộ dân phát biểu: "
      : template === "parents"
        ? "Phụ huynh kiến nghị và giáo viên chủ nhiệm trao đổi: "
        : "Đại biểu tham dự nêu ý kiến: ";

  return sanitizeMeetingMinutesContent({
    ten_cuoc_hop: titleByTemplate[template],
    thoi_gian: null,
    dia_diem: null,
    chu_tri: null,
    thu_ky: null,
    thanh_phan: [],
    vang_mat: [],
    noi_dung: [
      {
        van_de: "Nội dung trao đổi chính trong cuộc họp",
        y_kien: [`${opinionPrefix}${snippet || "Các đại biểu thống nhất theo báo cáo."}`],
      },
    ],
    ket_luan: ["Thống nhất triển khai các nội dung đã trao đổi theo đúng tiến độ."],
    viec_can_lam: [
      {
        viec: "Tổng hợp ý kiến và thông báo tới các thành viên liên quan",
        nguoi_phu_trach: null,
        han: null,
      },
    ],
  });
}

async function generateMeetingMinutes(
  segments: OutputTranscriptSegment[],
  options?: CreateOutputOptions,
): Promise<MeetingMinutesOutputData> {
  const template: MeetingMinutesTemplate = options?.template ?? "agency";
  const meta = MeetingMinutesMetaSchema.parse(options?.meta ?? {});

  if (geminiFakeActive()) {
    const content = buildFakeMeetingMinutes(segments, template);
    return MeetingMinutesOutputDataSchema.parse({ template, meta, content });
  }

  const systemPrompt = buildMeetingMinutesSystemPrompt(template);
  const userPrompt = buildMeetingMinutesUserPrompt(segments);
  let lastErrorCode = "ai_failed";

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const rawText = await geminiJsonCall({
        system: systemPrompt,
        user: userPrompt,
        responseSchema: MEETING_MINUTES_RESPONSE_SCHEMA,
        maxOutputTokens: 8192,
        logTag: `output:meeting_minutes:${template}`,
      });

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        lastErrorCode = "gemini_invalid_json";
        continue;
      }

      try {
        const content = sanitizeMeetingMinutesContent(parsedJson);
        return MeetingMinutesOutputDataSchema.parse({ template, meta, content });
      } catch {
        lastErrorCode = "gemini_schema_invalid";
        continue;
      }
    } catch (err) {
      void err;
      lastErrorCode = "gemini_call_failed";
    }
  }

  throw new Error(lastErrorCode);
}

function extractFakeClinicalFollowUp(segments: OutputTranscriptSegment[]): {
  date_text: string | null;
  note: string | null;
  source_segment_ids: string[];
} | null {
  const patterns: RegExp[] = [
    /\btuần\s+sau\s+nữa\b/i,
    /\bvài\s+(?:ngày|tuần)\s+nữa\b/i,
    /\b\d{1,2}\/\d{1,2}\/\d{4}\b/,
    /\b\d{1,2}\s+ngày\s+(?:nữa|sau)\b/i,
    /(?:thứ\s+(?:hai|ba|tư|năm|sáu|bảy|[2-7])|chủ\s+nhật|cn)\s+(?:tuần\s+(?:này|sau|tới))/i,
    /\b(?:ngày\s+mai|ngày\s+kia|tuần\s+sau|cuối\s+tuần)\b/i,
  ];
  for (const seg of segments) {
    const lower = normalizeForMatch(seg.text);
    const mentionsFollowUp =
      lower.includes("tai kham") || lower.includes("kham lai") || lower.includes("hen kham") || lower.includes("quay lai");
    if (!mentionsFollowUp) continue;
    for (const re of patterns) {
      const m = seg.text.match(re);
      if (m?.[0]) {
        return {
          date_text: m[0].trim(),
          note: "Mang theo đơn thuốc và kết quả xét nghiệm cũ nếu có.",
          source_segment_ids: [seg.id],
        };
      }
    }
    return {
      date_text: null,
      note: seg.text.replace(/\[[^\]]+\]/g, "").trim().slice(0, 180),
      source_segment_ids: [seg.id],
    };
  }
  return null;
}

function buildFakeClinicalBundle(segments: OutputTranscriptSegment[]): RawClinicalBundle {
  const joined = segments.map((s) => s.text).join(" ");
  if (joined.includes("[output-fail]")) {
    throw new Error("gemini_fake_failed");
  }
  const first = segments[0];
  const last = segments[segments.length - 1] ?? first;
  const validatorTest = joined.includes("[clinical-validator-test]");
  const badDose = validatorTest || joined.includes("[clinical-bad-dose]");
  const ungroundedMed = validatorTest || joined.includes("[clinical-ungrounded-med]");
  const missAllergy = validatorTest || joined.includes("[clinical-miss-allergy]");

  const clean = (s: string) => s.replace(/\[[^\]]+\]/g, "").trim().slice(0, 260);
  const normJoined = normalizeForMatch(joined);

  // Tìm các thuốc thật có nhắc trong bản chữ để trả bản nháp gần thực tế
  const detectedMeds: Array<{
    ten_thuoc: string;
    lieu_dung: string | null;
    cach_dung: string | null;
    so_ngay: string | null;
    source_segment_ids: string[];
  }> = [];

  for (const drugName of MEDICAL_DRUG_NAMES) {
    const drugNorm = normalizeForMatch(drugName);
    if (drugNorm.length < 4) continue;
    const matchedSeg = segments.find((seg) => normalizeForMatch(seg.text).includes(drugNorm));
    if (!matchedSeg) continue;
    const doseMatch = matchedSeg.text.match(/\b\d+(?:[.,]\d+)?\s*(?:mg|ml|mcg|g|viên|gói)\b/i);
    const daysMatch = matchedSeg.text.match(/\b\d+\s*ngày\b/i);
    detectedMeds.push({
      ten_thuoc: drugName,
      lieu_dung: badDose && detectedMeds.length === 0 ? "999mg" : (doseMatch?.[0] ?? null),
      cach_dung: normalizeForMatch(matchedSeg.text).includes("sau an")
        ? "Uống sau ăn"
        : normalizeForMatch(matchedSeg.text).includes("truoc an")
          ? "Uống trước ăn"
          : null,
      so_ngay: daysMatch?.[0] ?? null,
      source_segment_ids: [matchedSeg.id],
    });
    if (detectedMeds.length >= 4) break;
  }

  // Cố tình chèn một thuốc không có trong bản chữ để test validator lọc bỏ
  if (ungroundedMed && first && !normJoined.includes("aspirin")) {
    detectedMeds.push({
      ten_thuoc: "Aspirin 81mg",
      lieu_dung: "1 viên",
      cach_dung: "Uống buổi sáng",
      so_ngay: "30 ngày",
      source_segment_ids: [first.id],
    });
  }

  const objectiveSegs = segments.filter((s) =>
    /\b(?:\d{2,3}\/\d{2,3}|3[5-9](?:[.,]\d)?|4[0-2](?:[.,]\d)?|hba1c|huyết áp|nhiệt độ|cân nặng|đường huyết|khám|phổi|họng)\b/i.test(
      s.text,
    ),
  );
  const subjectiveSegs = segments.filter((s) => !objectiveSegs.includes(s)).slice(0, 3);
  const warningSegs = segments.filter((s) => {
    const n = normalizeForMatch(s.text);
    return n.includes("di kham ngay") || n.includes("cap cuu") || n.includes("sot cao") || n.includes("kho tho");
  });
  const avoidSegs = segments.filter((s) => {
    const n = normalizeForMatch(s.text);
    return n.includes("kieng") || n.includes("han che") || n.includes("tranh") || n.includes("uong nhieu nuoc");
  });
  const allergySegs = segments.filter((s) => {
    const n = normalizeForMatch(s.text);
    return n.includes("di ung") || n.includes("man cam") || n.includes("chong chi dinh");
  });

  const taiKham = extractFakeClinicalFollowUp(segments);

  return {
    soap_note: {
      ly_do_kham: first ? [{ text: clean(first.text), source_segment_ids: [first.id] }] : [],
      benh_su: subjectiveSegs.slice(1).map((s) => ({ text: clean(s.text), source_segment_ids: [s.id] })),
      tien_su_di_ung: missAllergy
        ? []
        : allergySegs.map((s) => ({ text: clean(s.text), source_segment_ids: [s.id] })),
      thuoc_dang_dung: [],
      kham_xet_nghiem: {
        chu_quan: subjectiveSegs.map((s) => ({ text: clean(s.text), source_segment_ids: [s.id] })),
        khach_quan: objectiveSegs.map((s) => ({ text: clean(s.text), source_segment_ids: [s.id] })),
      },
      danh_gia: last && last.id !== first?.id
        ? [{ text: clean(last.text), source_segment_ids: [last.id] }]
        : [],
      ke_hoach: detectedMeds
        .filter((m) => m.ten_thuoc !== "Aspirin 81mg")
        .map((m) => ({
          text: [m.ten_thuoc, m.lieu_dung, m.so_ngay].filter(Boolean).join(" "),
          source_segment_ids: m.source_segment_ids,
        })),
    },
    patient_instructions: {
      thuoc: detectedMeds,
      can_kieng: avoidSegs.map((s) => ({ text: clean(s.text), source_segment_ids: [s.id] })),
      dau_hieu_can_di_kham_ngay: warningSegs.map((s) => ({ text: clean(s.text), source_segment_ids: [s.id] })),
      tai_kham: taiKham,
    },
  };
}

/**
 * P1 Phase 1.7a — Sinh ĐỒNG THỜI cả `soap_note` và `patient_instructions` trong MỘT lần gọi AI duy nhất,
 * sau đó chạy validator xác định (`validateClinicalBundle`).
 */
export async function generateClinicalBundle(
  segments: OutputTranscriptSegment[],
  options?: OutputGenerateOptions & { customTerms?: string[] },
): Promise<ValidatedClinicalBundle> {
  const refDate = options?.referenceDateVN ?? new Date();
  const customTerms = options?.customTerms ?? [];

  if (geminiFakeActive()) {
    const rawFake = buildFakeClinicalBundle(segments);
    const validated = validateClinicalBundle(rawFake, segments, {
      referenceDateVN: refDate,
      customTerms,
    });
    return {
      soap_note: SoapNoteOutputDataSchema.parse(validated.soap_note),
      patient_instructions: PatientInstructionsOutputDataSchema.parse(validated.patient_instructions),
    };
  }

  const userPrompt = buildClinicalUserPrompt(segments);
  const modelOverride = geminiDoctorModel();
  let lastErrorCode = "ai_failed";

  // Thử tối đa 2 lần (1 lần chính + 1 lần thử lại nếu lỗi mạng hoặc JSON hỏng)
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const rawText = await geminiJsonCall({
        system: CLINICAL_BUNDLE_SYSTEM_PROMPT,
        user: userPrompt,
        responseSchema: CLINICAL_BUNDLE_RESPONSE_SCHEMA,
        maxOutputTokens: 4096,
        logTag: "output:clinical_bundle",
        modelOverride,
      });

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        lastErrorCode = "gemini_invalid_json";
        continue;
      }

      if (!parsedJson || typeof parsedJson !== "object") {
        lastErrorCode = "gemini_schema_invalid";
        continue;
      }

      const validated = validateClinicalBundle(parsedJson, segments, {
        referenceDateVN: refDate,
        customTerms,
      });
      return {
        soap_note: SoapNoteOutputDataSchema.parse(validated.soap_note),
        patient_instructions: PatientInstructionsOutputDataSchema.parse(validated.patient_instructions),
      };
    } catch (err) {
      void err;
      lastErrorCode = "gemini_call_failed";
    }
  }

  throw new Error(lastErrorCode);
}

async function generateSoapNoteOnly(
  segments: OutputTranscriptSegment[],
  options?: OutputGenerateOptions,
): Promise<SoapNoteOutputData> {
  const bundle = await generateClinicalBundle(segments, options);
  return bundle.soap_note;
}

async function generatePatientInstructionsOnly(
  segments: OutputTranscriptSegment[],
  options?: OutputGenerateOptions,
): Promise<PatientInstructionsOutputData> {
  const bundle = await generateClinicalBundle(segments, options);
  return bundle.patient_instructions;
}

/* ---------- P1 Phase 1.7b: Gói luật sư (MỘT lượt AI → ba đầu ra) ---------- */

/**
 * Kho giả cho buổi tư vấn pháp lý: chỉ trích NGUYÊN VĂN câu có trong bản chữ
 * (luôn đạt validator) và có chỗ cố ý lệch khi marker kiểm thử để trình diễn validator.
 */
function buildFakeLegalBundle(segments: OutputTranscriptSegment[]): RawLegalBundle {
  const joined = segments.map((s) => s.text).join(" ");
  if (joined.includes("[output-fail]")) {
    throw new Error("gemini_fake_failed");
  }
  const validatorTest = joined.includes("[legal-validator-test]");
  const ungroundedParty = validatorTest || joined.includes("[legal-ungrounded-party]");
  const badNumber = validatorTest || joined.includes("[legal-bad-number]");

  const clean = (s: string) => s.replace(/\[[^\]]+\]/g, "").trim().slice(0, 400);
  const findSeg = (needleNorm: string): OutputTranscriptSegment | undefined =>
    segments.find((seg) => normalizeForMatch(seg.text).includes(needleNorm));

  const first = segments[0];
  const summarySeg =
    findSeg("dat coc") ?? findSeg("tranh chap") ?? first ?? undefined;
  const questionSeg =
    findSeg("can chuan bi") ?? findSeg("?") ?? segments[1] ?? first ?? undefined;
  const adviceSeg =
    findSeg("chuan bi") ?? findSeg("hop dong") ?? segments[segments.length - 1] ?? first ?? undefined;

  const parties: Array<Record<string, unknown>> = [];
  if (findSeg("ben thue")) {
    parties.push({
      name: "bên thuê",
      role: "Bên thuê mặt bằng",
      source_segment_ids: [findSeg("ben thue")!.id],
    });
  }
  if (findSeg("anh khach")) {
    parties.push({
      name: "anh khách",
      role: "Khách hàng",
      source_segment_ids: [findSeg("anh khach")!.id],
    });
  }
  if (ungroundedParty) {
    parties.push({
      name: "Nguyễn Văn Không Có",
      role: "Bên không có trong bản chữ",
      source_segment_ids: [(first ?? segments[0]).id],
    });
  }

  const adviceText = adviceSeg ? clean(adviceSeg.text) : "";
  const minutes = {
    case_info: first ? [{ text: clean(first.text), source_segment_ids: [first.id] }] : [],
    parties,
    matter_summary: summarySeg
      ? [{ text: clean(summarySeg.text), source_segment_ids: [summarySeg.id] }]
      : [],
    client_questions: questionSeg
      ? [{ text: clean(questionSeg.text), source_segment_ids: [questionSeg.id] }]
      : [],
    advice_given: adviceSeg ? [{ text: adviceText, source_segment_ids: [adviceSeg.id] }] : [],
    documents_mentioned: findSeg("hop dong")
      ? [{ text: clean(findSeg("hop dong")!.text), source_segment_ids: [findSeg("hop dong")!.id] }]
      : [],
    tasks: adviceSeg
      ? [
          {
            task: adviceText.slice(0, 400),
            owner: findSeg("anh khach") ? "anh khách" : null,
            source_segment_ids: [adviceSeg.id],
          },
        ]
      : [],
  };

  const letterParagraphs: Array<Record<string, unknown>> = [];
  if (summarySeg) {
    letterParagraphs.push({
      text: badNumber
        ? `Buổi làm việc đã trao đổi về vụ việc với tiền đặt cọc 999 triệu đồng.`
        : `Buổi làm việc đã trao đổi về vụ việc: ${clean(summarySeg.text).slice(0, 500)}`,
      source_segment_ids: [summarySeg.id],
    });
  }
  if (adviceSeg) {
    letterParagraphs.push({
      text: `Anh/chị lưu ý những nội dung đã trao đổi trong buổi làm việc hôm nay. ${adviceText.slice(0, 400)}`,
      source_segment_ids: [adviceSeg.id],
    });
  }

  const letter = {
    greeting: "Kính gửi anh/chị,",
    paragraphs: letterParagraphs,
    preparations: adviceSeg ? [{ text: adviceText, source_segment_ids: [adviceSeg.id] }] : [],
  };

  const deadlineEntrySeg =
    findSeg("15 ngay") ?? findSeg("han") ?? undefined;
  const deadline_entries = deadlineEntrySeg
    ? [
        {
          obligation: clean(deadlineEntrySeg.text).slice(0, 400),
          owner: "anh khách",
          deadline_text: "trong 15 ngày kể từ ngày nhận thông báo",
          start_anchor_text: "ngày nhận thông báo",
          source_segment_ids: [deadlineEntrySeg.id],
        },
      ]
    : [];

  return {
    legal_minutes: minutes,
    client_letter: letter,
    deadline_ledger: { entries: deadline_entries },
  };
}

/**
 * P1 Phase 1.7b — Sinh ĐỒNG THỜI cả `legal_minutes`, `client_letter` và `deadline_ledger`
 * trong MỘT lần gọi AI duy nhất, sau đó chạy validator xác định (`validateLegalBundle`).
 */
export async function generateLegalBundle(
  segments: OutputTranscriptSegment[],
  options?: OutputGenerateOptions,
): Promise<ValidatedLegalBundle> {
  const refDate = options?.referenceDateVN ?? new Date();

  if (geminiFakeActive()) {
    const rawFake = buildFakeLegalBundle(segments);
    const validated = validateLegalBundle(rawFake, segments, {
      referenceDateVN: refDate,
    });
    return {
      legal_minutes: LegalMinutesOutputDataSchema.parse(validated.legal_minutes),
      client_letter: ClientLetterOutputDataSchema.parse(validated.client_letter),
      deadline_ledger: DeadlineLedgerOutputDataSchema.parse(validated.deadline_ledger),
    };
  }

  const legalSegments: LegalTranscriptSegment[] = segments.map((s) => ({
    id: s.id,
    speaker_id: s.speaker_id,
    text: s.text,
  }));
  const userPrompt = buildLegalUserPrompt(legalSegments);
  let lastErrorCode = "ai_failed";

  // Thử tối đa 2 lần (1 lần chính + 1 lần thử lại nếu lỗi mạng hoặc JSON hỏng)
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const rawText = await geminiJsonCall({
        system: LEGAL_BUNDLE_SYSTEM_PROMPT,
        user: userPrompt,
        responseSchema: LEGAL_BUNDLE_RESPONSE_SCHEMA,
        maxOutputTokens: 4096,
        logTag: "output:legal_bundle",
      });

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        lastErrorCode = "gemini_invalid_json";
        continue;
      }

      if (!parsedJson || typeof parsedJson !== "object") {
        lastErrorCode = "gemini_schema_invalid";
        continue;
      }

      const validated = validateLegalBundle(parsedJson, segments, {
        referenceDateVN: refDate,
      });
      return {
        legal_minutes: LegalMinutesOutputDataSchema.parse(validated.legal_minutes),
        client_letter: ClientLetterOutputDataSchema.parse(validated.client_letter),
        deadline_ledger: DeadlineLedgerOutputDataSchema.parse(validated.deadline_ledger),
      };
    } catch (err) {
      void err;
      lastErrorCode = "gemini_call_failed";
    }
  }

  throw new Error(lastErrorCode);
}

async function generateLegalMinutesOnly(
  segments: OutputTranscriptSegment[],
  options?: OutputGenerateOptions,
): Promise<LegalMinutesOutputData> {
  const bundle = await generateLegalBundle(segments, options);
  return bundle.legal_minutes;
}

async function generateClientLetterOnly(
  segments: OutputTranscriptSegment[],
  options?: OutputGenerateOptions,
): Promise<ClientLetterOutputData> {
  const bundle = await generateLegalBundle(segments, options);
  return bundle.client_letter;
}

async function generateDeadlineLedgerOnly(
  segments: OutputTranscriptSegment[],
  options?: OutputGenerateOptions,
): Promise<DeadlineLedgerOutputData> {
  const bundle = await generateLegalBundle(segments, options);
  return bundle.deadline_ledger;
}

/* ---------- P3-01: hồ sơ nhu cầu needs_profile (Gói KTS) ---------- */

/** Gọi MỘT lượt AI trả về `needs_profile`; thử tối đa 2 lần (lỗi mạng/JSON hỏng). */
async function callNeedsOnce(userPrompt: string): Promise<unknown> {
  let lastErrorCode = "ai_failed";
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const rawText = await geminiJsonCall({
        system: NEEDS_PROFILE_SYSTEM_PROMPT,
        user: userPrompt,
        responseSchema: NEEDS_PROFILE_RESPONSE_SCHEMA,
        maxOutputTokens: 4096,
        logTag: "output:needs_profile",
      });
      return JSON.parse(rawText);
    } catch (error) {
      lastErrorCode = error instanceof Error && error.message === "ai_json_invalid" ? "ai_json_invalid" : "ai_failed";
    }
  }
  throw new Error(lastErrorCode);
}

/** MỘT lượt gộp cuối sau khi trích thô từng đoạn (buổi dài, đặc tả P3 mục 2.4). */
async function mergeNeedsPartials(partials: unknown[]): Promise<unknown> {
  const mergePrompt = [
    "Dưới đây là các bản trích THÔ từ từng đoạn của cùng một buổi làm việc với khách (định dạng JSON cùng schema needs_profile).",
    "GỘP thành MỘT hồ sơ duy nhất: trường trùng nhau lấy theo bản có đủ mã đoạn; priorities GIỮ ĐÚNG THỨ TỰ khách nêu trong buổi (không sort lại);",
    "conflicts gộp theo topic; members lấy giá trị hợp lệ đầu tiên; mọi `source_segment_ids` giữ nguyên không bịa thêm.",
    "Trả về duy nhất một đối tượng JSON theo schema needs_profile.",
    "",
    "<partial_results>",
    JSON.stringify(partials).replace(/</g, "\\u003c").replace(/>/g, "\\u003e"),
    "</partial_results>",
  ].join("\n");
  return callNeedsOnce(mergePrompt);
}

/**
 * Bản giả needs_profile cho GEMINI_FAKE (khuôn buildFakeLegalBundle): ưu tiên từ
 * đoạn chứa "muốn/cần", tổng tiền qua money.ts, mâu thuẫn bếp mở/kín, quyết/góp ý,
 * lô đất cần kiểm. ĐẦU RA THÔ — vẫn chạy qua validateNeedsProfile.
 */
function buildFakeNeedsProfile(segments: NeedsTranscriptSegment[]): Record<string, unknown> {
  const safe = Array.isArray(segments) ? segments.filter((s) => s && typeof s.text === "string") : [];
  const idsOf = (seg: { id: string } | undefined) => (seg ? [seg.id] : []);
  const combined = safe.map((s) => s.text).join(" ");
  const amounts = [...extractMentionedAmountsVnd(combined)].sort((a, b) => b - a);
  const total = amounts.find((a) => a >= 1_000_000) ?? null;

  const wantSeg = safe.find((s) => /muốn|cần|ưu tiên/i.test(s.text));
  const openSeg = safe.find((s) => /bếp mở/i.test(s.text));
  const closedSeg = safe.find((s) => /bếp kín/i.test(s.text));
  const decideSeg = safe.find((s) => /quyết/i.test(s.text));
  const adviceSeg = safe.find((s) => /góp ý/i.test(s.text));
  const siteSeg = safe.find((s) => /lô đất|sổ đỏ|quy hoạch/i.test(s.text));
  const wakeSeg = safe.find((s) => /dậy|thức dậy/i.test(s.text));
  const notAcceptSeg = safe.find((s) => /không.*(chấp nhận|thích)/i.test(s.text));

  const dailyWake = (() => {
    const t = wakeSeg?.text ?? "";
    if (/6\s*giờ\s*rưỡi/.test(t)) return "h630";
    if (/5\s*giờ\s*30|5\s*gi\u1edd\s*ba\u0300/.test(t)) return "h530";
    if (/5\s*giờ/.test(t)) return "h5";
    if (/sau\s*7\s*giờ/.test(t)) return "after7";
    return null;
  })();

  return {
    needs_profile: {
      members: {
        elders: null,
        adults: wantSeg ? 2 : null,
        kidsUnder10: null,
        kidsOver10: null,
        helper: null,
        workFromHome: null,
        pets: null,
        source_segment_ids: idsOf(wantSeg),
      },
      member_roles: [
        ...(decideSeg
          ? [{ label: "người quyết", relation: null, decision_role: "quyết", source_segment_ids: idsOf(decideSeg) }]
          : []),
        ...(adviceSeg
          ? [{ label: "người góp ý", relation: null, decision_role: "góp ý", source_segment_ids: idsOf(adviceSeg) }]
          : []),
      ],
      daily: { wake: dailyWake, cook: null, dish: null, nightWake: null, source_segment_ids: idsOf(wakeSeg) },
      priorities: wantSeg
        ? [{ label: wantSeg.text.trim().slice(0, 200), source_segment_ids: idsOf(wantSeg) }]
        : [],
      spaces: openSeg ? [{ label: "bếp", stance: "like", source_segment_ids: idsOf(openSeg) }] : [],
      budget: {
        total_vnd: total,
        category_hints_vnd: [],
        cut_first: null,
        source_segment_ids: idsOf(amounts.length > 0 ? (wantSeg ?? safe[0]) : undefined),
      },
      notes: {
        not_accept: notAcceptSeg
          ? { label: notAcceptSeg.text.trim().slice(0, 600), source_segment_ids: idsOf(notAcceptSeg) }
          : { label: null, source_segment_ids: [] },
        current_home: { label: null, source_segment_ids: [] },
      },
      site: siteSeg
        ? {
            stated_facts: [{ text: siteSeg.text.trim().slice(0, 300), source_segment_ids: idsOf(siteSeg) }],
            needs_verification: ["sổ đỏ", "quy hoạch 1/500"],
          }
        : { stated_facts: [], needs_verification: [] },
      conflicts:
        openSeg && closedSeg
          ? [
              {
                topic: "bếp",
                positions: [
                  { who: openSeg.speaker_name ?? null, wants: "bếp mở", source_segment_ids: idsOf(openSeg) },
                  { who: closedSeg.speaker_name ?? null, wants: "bếp kín", source_segment_ids: idsOf(closedSeg) },
                ],
              },
            ]
          : [],
    },
  };
}

/**
 * P3-01: sinh hồ sơ nhu cầu `needs_profile` — buổi ngắn MỘT lượt AI; buổi dài
 * map-reduce (trích thô từng đoạn ~12k ký tự rồi MỘT lượt gộp cuối). Đầu ra AI
 * LUÔN chạy qua validator xác định trước khi trả về.
 */
export async function generateNeedsProfile(
  segments: NeedsTranscriptSegment[],
  options?: { speakerReliability?: "ok" | "low" },
): Promise<NeedsProfileOutputData> {
  const needsSegments: NeedsTranscriptSegment[] = (Array.isArray(segments) ? segments : []).map((s) => ({
    id: String(s?.id ?? ""),
    speaker_id: String(s?.speaker_id ?? "SPK"),
    speaker_name: typeof s?.speaker_name === "string" && s.speaker_name.trim() ? s.speaker_name : null,
    start_sec: Number.isFinite(Number(s?.start_sec)) ? Math.max(0, Math.round(Number(s.start_sec))) : 0,
    text: String(s?.text ?? ""),
  }));
  const reliability = options?.speakerReliability === "low" ? "low" : "ok";

  if (geminiFakeActive()) {
    const rawFake = buildFakeNeedsProfile(needsSegments);
    return NeedsProfileOutputDataSchema.parse(validateNeedsProfile(rawFake, needsSegments, { speakerReliability: reliability }));
  }

  const chunks = chunkSegmentsBySize(needsSegments, 12_000);
  let raw: unknown;
  if (chunks.length <= 1) {
    raw = await callNeedsOnce(buildNeedsUserPrompt(needsSegments));
  } else {
    const partials: unknown[] = [];
    for (const chunk of chunks) {
      partials.push(await callNeedsOnce(buildNeedsUserPrompt(chunk)));
    }
    raw = await mergeNeedsPartials(partials);
  }
  return NeedsProfileOutputDataSchema.parse(
    validateNeedsProfile(raw, needsSegments, { speakerReliability: reliability }),
  );
}

/* ---------- P2-01: gói học tập study_pack (Gói sinh viên) ---------- */

/** Gọi MỘT lượt AI trả về `study_pack`; thử tối đa 2 lần (lỗi mạng/JSON hỏng) — khuôn callNeedsOnce. */
async function callStudyOnce(userPrompt: string): Promise<unknown> {
  let lastErrorCode = "ai_failed";
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const rawText = await geminiJsonCall({
        system: STUDY_PACK_SYSTEM_PROMPT,
        user: userPrompt,
        responseSchema: STUDY_PACK_RESPONSE_SCHEMA,
        maxOutputTokens: 4096,
        logTag: "output:study_pack",
      });
      return JSON.parse(rawText);
    } catch (error) {
      lastErrorCode = error instanceof Error && error.message === "ai_json_invalid" ? "ai_json_invalid" : "ai_failed";
    }
  }
  throw new Error(lastErrorCode);
}

/**
 * Bản giả study_pack cho GEMINI_FAKE (khuôn buildFakeNeedsProfile): ý chính,
 * khái niệm, ví dụ, điểm thi, bài tập + hạn — ưu tiên từ đoạn chứa từ khóa.
 * ĐẦU RA THÔ — vẫn chạy qua validateStudyPack (quote là NGUYÊN VĂN bản chữ).
 */
function buildFakeStudyPack(segments: StudyTranscriptSegment[]): Record<string, unknown> {
  const safe = Array.isArray(segments) ? segments.filter((s) => s && typeof s.text === "string") : [];
  const bulletOf = (seg: { id: string; text: string } | undefined, text?: string) =>
    seg
      ? {
          text: (text ?? seg.text).trim().slice(0, 600),
          source_quote: seg.text.trim().slice(0, 200),
          source_segment_ids: [seg.id],
        }
      : null;
  const pick = (re: RegExp) => safe.find((s) => re.test(s.text));

  const ideaSeg = pick(/định nghĩa|khái niệm|nghĩa là|quan niệm/i);
  const conceptSeg = pick(/công thức|chuẩn hóa|primary key|cân bằng|equilibrium/i);
  const exampleSeg = pick(/ví dụ|giả sử|tình huống/i);
  const examSeg = pick(/sẽ thi|trọng tâm|chú ý|ghi nhớ|nhấn mạnh/i);
  const assignSeg = pick(/bài tập|về nhà|nộp/i);
  const anchorSeg = pick(/hôm nay thứ|ngày mười|thứ sáu|thứ hai/i);

  const dueText = (() => {
    const t = assignSeg?.text ?? "";
    if (/thứ\s*[Hh]ai\s*tuần\s*sau|thu hai tuan sau/i.test(t)) return "thứ Hai tuần sau";
    if (/tuần\s*sau/i.test(t)) return "tuần sau";
    return null;
  })();

  return {
    study_pack: {
      study_notes: {
        main_ideas: [bulletOf(ideaSeg)].filter(Boolean),
        concepts: [bulletOf(conceptSeg)].filter(Boolean),
        examples: [bulletOf(exampleSeg)].filter(Boolean),
        exam_watch: examSeg ? [bulletOf(examSeg, "Điểm giảng viên nhắc sẽ thi")].filter(Boolean) : [],
      },
      lecturer_cues: {
        emphases: examSeg
          ? [
              {
                kind: "emphasis",
                text: examSeg.text.trim().slice(0, 600),
                source_quote: examSeg.text.trim().slice(0, 200),
                source_segment_ids: [examSeg.id],
                due_text: null,
                start_anchor_text: null,
              },
            ]
          : [],
        assignments:
          assignSeg
            ? [
                {
                  kind: "assignment",
                  text: assignSeg.text.trim().slice(0, 600),
                  source_quote: assignSeg.text.trim().slice(0, 200),
                  source_segment_ids: [assignSeg.id],
                  due_text: dueText,
                  start_anchor_text: anchorSeg ? anchorSeg.text.trim().slice(0, 200) : null,
                },
              ]
            : [],
      },
    },
  };
}

/**
 * P2-01: sinh gói học tập `study_pack` — bản chữ ≤ 48k ký tự MỘT lượt AI;
 * vượt trần thì map-reduce (trích thô từng đoạn ~12k ký tự rồi MỘT lượt gộp
 * cuối, đặc tả P2 mục 2.4). Đầu ra AI LUÔN chạy qua validator xác định trước
 * khi trả về.
 */
export async function generateStudyPack(
  segments: StudyTranscriptSegment[],
  options?: { referenceDateVN?: Date | string },
): Promise<StudyPackOutputData> {
  const studySegments: StudyTranscriptSegment[] = (Array.isArray(segments) ? segments : []).map((s) => ({
    id: String(s?.id ?? ""),
    speaker_id: String(s?.speaker_id ?? "SPK"),
    speaker_name: typeof s?.speaker_name === "string" && s.speaker_name.trim() ? s.speaker_name : null,
    start_sec: Number.isFinite(Number(s?.start_sec)) ? Math.max(0, Math.round(Number(s.start_sec))) : 0,
    text: String(s?.text ?? ""),
  }));

  if (geminiFakeActive()) {
    const rawFake = buildFakeStudyPack(studySegments);
    return StudyPackOutputDataSchema.parse(validateStudyPack(rawFake, studySegments, options));
  }

  const totalChars = studySegments.reduce((sum, s) => sum + s.text.length, 0);
  let raw: unknown;
  if (totalChars <= 48_000) {
    raw = await callStudyOnce(buildStudyUserPrompt(studySegments));
  } else {
    const partials: unknown[] = [];
    for (const chunk of chunkStudySegments(studySegments, 12_000)) {
      partials.push(await callStudyOnce(buildStudyUserPrompt(chunk)));
    }
    raw = await callStudyOnce(buildStudyMergePrompt(partials));
  }
  return StudyPackOutputDataSchema.parse(validateStudyPack(raw, studySegments, options));
}

export const OUTPUT_REGISTRY: Record<OutputKind, OutputKindSpec> = {
  action_items: {
    kind: "action_items",
    version: 1,
    schema: ActionItemsOutputDataSchema,
    systemPrompt: ACTION_ITEMS_SYSTEM_PROMPT,
    responseSchema: ACTION_ITEMS_RESPONSE_SCHEMA,
    generate: generateActionItems,
  },
  meeting_minutes: {
    kind: "meeting_minutes",
    version: 1,
    schema: MeetingMinutesOutputDataSchema,
    systemPrompt: buildMeetingMinutesSystemPrompt("agency"),
    responseSchema: MEETING_MINUTES_RESPONSE_SCHEMA,
    generate: generateMeetingMinutes,
  },
  soap_note: {
    kind: "soap_note",
    version: CLINICAL_BUNDLE_VERSION,
    schema: SoapNoteOutputDataSchema,
    systemPrompt: CLINICAL_BUNDLE_SYSTEM_PROMPT,
    responseSchema: CLINICAL_BUNDLE_RESPONSE_SCHEMA,
    generate: generateSoapNoteOnly,
  },
  patient_instructions: {
    kind: "patient_instructions",
    version: CLINICAL_BUNDLE_VERSION,
    schema: PatientInstructionsOutputDataSchema,
    systemPrompt: CLINICAL_BUNDLE_SYSTEM_PROMPT,
    responseSchema: CLINICAL_BUNDLE_RESPONSE_SCHEMA,
    generate: generatePatientInstructionsOnly,
  },
  legal_minutes: {
    kind: "legal_minutes",
    version: LEGAL_BUNDLE_VERSION,
    schema: LegalMinutesOutputDataSchema,
    systemPrompt: LEGAL_BUNDLE_SYSTEM_PROMPT,
    responseSchema: LEGAL_BUNDLE_RESPONSE_SCHEMA,
    generate: generateLegalMinutesOnly,
  },
  client_letter: {
    kind: "client_letter",
    version: LEGAL_BUNDLE_VERSION,
    schema: ClientLetterOutputDataSchema,
    systemPrompt: LEGAL_BUNDLE_SYSTEM_PROMPT,
    responseSchema: LEGAL_BUNDLE_RESPONSE_SCHEMA,
    generate: generateClientLetterOnly,
  },
  needs_profile: {
    kind: "needs_profile",
    version: NEEDS_PROFILE_VERSION,
    schema: NeedsProfileOutputDataSchema,
    systemPrompt: NEEDS_PROFILE_SYSTEM_PROMPT,
    responseSchema: NEEDS_PROFILE_RESPONSE_SCHEMA,
    generate: (segments) =>
      generateNeedsProfile(
        segments.map((s) => ({
          id: s.id,
          speaker_id: s.speaker_id,
          speaker_name: null,
          start_sec: 0,
          text: s.text,
        })),
      ),
  },
  deadline_ledger: {
    kind: "deadline_ledger",
    version: LEGAL_BUNDLE_VERSION,
    schema: DeadlineLedgerOutputDataSchema,
    systemPrompt: LEGAL_BUNDLE_SYSTEM_PROMPT,
    responseSchema: LEGAL_BUNDLE_RESPONSE_SCHEMA,
    generate: generateDeadlineLedgerOnly,
  },
  // P2-01: registry path chỉ dùng khi gọi qua spec.generate — createSessionOutput
  // gọi nhánh riêng kèm TÊN người nói + mốc giây (giống needs_profile).
  study_pack: {
    kind: "study_pack",
    version: STUDY_PACK_VERSION,
    schema: StudyPackOutputDataSchema,
    systemPrompt: STUDY_PACK_SYSTEM_PROMPT,
    responseSchema: STUDY_PACK_RESPONSE_SCHEMA,
    generate: (segments) =>
      generateStudyPack(
        segments.map((s) => ({
          id: s.id,
          speaker_id: s.speaker_id,
          speaker_name: null,
          start_sec: 0,
          text: s.text,
        })),
      ),
  },
};

export function getOutputSpec(kind: OutputKind): OutputKindSpec {
  return OUTPUT_REGISTRY[kind];
}

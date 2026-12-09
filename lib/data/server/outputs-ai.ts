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
  type ActionItemOutputEntry,
  type ActionItemsOutputData,
  type ConfirmationField,
  type OutputKind,
} from "@/lib/outputs/types";

import { geminiJsonCall } from "./gemini";
import { geminiFakeActive } from "./summarize";

export type OutputTranscriptSegment = {
  id: string;
  speaker_id: string;
  text: string;
};

export type OutputKindSpec<T = unknown> = {
  kind: OutputKind;
  version: number;
  schema: ZodType<T>;
  systemPrompt: string;
  responseSchema: Record<string, unknown>;
  generate: (segments: OutputTranscriptSegment[]) => Promise<T>;
};

const RawActionItemSchema = z.object({
  task: z.string().min(1).max(600),
  owner: z.string().max(160).nullable().optional(),
  due_date: z.string().max(32).nullable().optional(),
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
            description: "Mô tả ngắn gọn, rõ ràng việc cần làm, giữ nguyên số liệu gốc",
          },
          owner: {
            type: "string",
            nullable: true,
            description: "Tên người phụ trách nếu bản chữ nói rõ; KHÔNG đoán, nếu không rõ để null",
          },
          due_date: {
            type: "string",
            nullable: true,
            description: "Hạn chót định dạng YYYY-MM-DD nếu bản chữ nói rõ ngày cụ thể; nếu không rõ để null",
          },
          source_segment_ids: {
            type: "array",
            items: { type: "string" },
            description: "Danh sách mã đoạn [id] trong bản chữ làm căn cứ cho việc này",
          },
        },
        required: ["task", "owner", "due_date", "source_segment_ids"],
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
  "3. Trường due_date (hạn chót): chỉ điền định dạng ISO YYYY-MM-DD nếu bản chữ nêu rõ ngày cụ thể. Nếu chỉ nói mơ hồ (ví dụ 'tuần sau', 'sớm nhé') hoặc không nêu, BẮT BUỘC đặt null.",
  "4. Giữ nguyên số liệu, mốc tiền, phần trăm đúng như bản chữ gốc. Không tự làm tròn hay suy diễn số mới.",
  "5. Điền source_segment_ids bằng đúng mã đoạn [id] tương ứng trong bản chữ.",
  "6. Trả về duy nhất JSON hợp lệ theo schema đã khai báo.",
].join("\n");

function normalizeForMatch(input: string): string {
  return input
    .toLowerCase()
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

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
 * - Lọc `source_segment_ids` chỉ giữ các mã đoạn có thật trong bản chữ.
 */
export function validateActionItemsOutput(
  raw: RawActionItemsResponse,
  segments: OutputTranscriptSegment[],
): ActionItemsOutputData {
  const validSegmentIds = new Set(segments.map((s) => s.id));
  const combinedRaw = segments.map((s) => `${s.speaker_id} ${s.text}`).join(" ");
  const normalizedTranscript = normalizeForMatch(combinedRaw);

  const transcriptNumbers = new Set<string>();
  for (const tok of extractNumericTokens(combinedRaw)) {
    transcriptNumbers.add(tok);
    transcriptNumbers.add(tok.replace(/[.,]/g, ""));
  }

  const items: ActionItemOutputEntry[] = [];
  for (const entry of raw.items) {
    const task = entry.task.trim().slice(0, 500);
    if (!task) continue;

    const needs = new Set<ConfirmationField>();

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

    let dueDate: string | null = entry.due_date?.trim() ? entry.due_date.trim() : null;
    if (!dueDate || !isValidIsoDate(dueDate)) {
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

    const sourceIds = Array.from(
      new Set((entry.source_segment_ids ?? []).filter((id) => validSegmentIds.has(id))),
    );

    items.push({
      task,
      owner,
      due_date: dueDate,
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

function buildFakeActionItems(segments: OutputTranscriptSegment[]): RawActionItemsResponse {
  const joined = segments.map((s) => s.text).join(" ");
  if (joined.includes("[output-fail]")) {
    throw new Error("gemini_fake_failed");
  }

  const dateMatch = joined.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  const first = segments[0];
  const second = segments[1];

  const items: RawActionItemsResponse["items"] = [];

  if (joined.includes("[hallucinate-owner]")) {
    items.push({
      task: "Gửi báo giá 999999 USD cho khách hàng",
      owner: "NguoiKhongTonTai",
      due_date: "invalid-date",
      source_segment_ids: first ? [first.id, "seg-khong-ton-tai"] : [],
    });
  }

  if (first) {
    const snippet = first.text.replace(/\[[^\]]+\]/g, "").trim().slice(0, 120);
    items.push({
      task: snippet || "Rà soát nội dung buổi trao đổi và gửi biên bản",
      owner: null,
      due_date: dateMatch ? dateMatch[1] : null,
      source_segment_ids: [first.id],
    });
  }

  if (second) {
    const snippet2 = second.text.replace(/\[[^\]]+\]/g, "").trim().slice(0, 120);
    items.push({
      task: snippet2 || "Xác nhận lại lịch hẹn với nhóm liên quan",
      owner: null,
      due_date: null,
      source_segment_ids: [second.id],
    });
  }

  if (items.length === 0) {
    items.push({
      task: "Rà soát và chốt danh sách việc cần làm sau buổi trao đổi",
      owner: null,
      due_date: null,
      source_segment_ids: [],
    });
  }

  return { items };
}

async function generateActionItems(
  segments: OutputTranscriptSegment[],
): Promise<ActionItemsOutputData> {
  if (geminiFakeActive()) {
    const rawFake = buildFakeActionItems(segments);
    return validateActionItemsOutput(rawFake, segments);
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

      return validateActionItemsOutput(parsed.data, segments);
    } catch (err) {
      // Không lưu thông điệp lỗi nội bộ của Gemini (có thể lộ chi tiết hệ thống ra client).
      void err;
      lastErrorCode = "gemini_call_failed";
    }
  }

  throw new Error(lastErrorCode);
}

export const OUTPUT_REGISTRY: Record<OutputKind, OutputKindSpec<ActionItemsOutputData>> = {
  action_items: {
    kind: "action_items",
    version: 1,
    schema: ActionItemsOutputDataSchema,
    systemPrompt: ACTION_ITEMS_SYSTEM_PROMPT,
    responseSchema: ACTION_ITEMS_RESPONSE_SCHEMA,
    generate: generateActionItems,
  },
};

export function getOutputSpec(kind: OutputKind): OutputKindSpec<ActionItemsOutputData> {
  return OUTPUT_REGISTRY[kind];
}

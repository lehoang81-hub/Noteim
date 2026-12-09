/**
 * Registry & bộ trích xuất ý định có cấu trúc cho `noteim.intents` (P1 Phase 1.3).
 *
 * Quy tắc:
 * - Registry 3 loại (`expense`, `poi`, `incident`), mỗi loại có `{ version, schema, promptHint }`.
 * - Quyền riêng tư: chỉ gửi đoạn bản chữ (`segments`) cho Gemini — KHÔNG gửi tọa độ vị trí,
 *   tiêu đề buổi hay thông tin cá nhân khác.
 * - Một lời gọi Gemini JSON mode (`geminiJsonCall`, `temperature: 0.1`, tự ghi `ai_usage_events`),
 *   thử lại tối đa 1 lần khi lỗi mạng hoặc JSON/Zod hỏng.
 * - Validator xác định (`validateDetectedIntents`): số tiền (hỗ trợ chuẩn hóa tiếng Việt như
 *   "200 nghìn", "2 trăm k", "1,5 triệu"), tên người, tên địa điểm phải có căn cứ trong đoạn
 *   bản chữ gốc; sai hoặc thiếu -> đặt `null` và đưa vào `needs_confirmation`. KHÔNG đoán.
 */
import { z, type ZodType } from "zod";

import {
  ExpenseIntentDataSchema,
  IncidentIntentDataSchema,
  INTENT_TYPES,
  PoiIntentDataSchema,
  type ExpenseIntentData,
  type IncidentIntentData,
  type IntentData,
  type IntentDataByType,
  type IntentType,
  type PoiIntentData,
} from "@/lib/intents/types";

import { geminiJsonCall } from "./gemini";
import { geminiFakeActive } from "./summarize";

export const INTENT_ROUTER_VERSION = 1;

export type IntentTranscriptSegment = {
  id: string;
  speaker_id: string;
  text: string;
};

export type DetectedIntentItem<T extends IntentType = IntentType> = {
  type: T;
  data: IntentDataByType[T];
  needs_confirmation: string[];
  source_segment_ids: string[];
};

export type IntentSpec<T extends IntentType = IntentType> = {
  type: T;
  version: number;
  schema: ZodType<IntentDataByType[T]>;
  promptHint: string;
};

export const INTENT_REGISTRY: { [K in IntentType]: IntentSpec<K> } = {
  expense: {
    type: "expense",
    version: 1,
    schema: ExpenseIntentDataSchema,
    promptHint:
      "Khoản chi tiêu / chia tiền: amount_vnd (số nguyên VND hoặc null), currency (mặc định VND), payer (người trả hoặc null), participants (danh sách người tham gia), category (nhóm chi hoặc null), note (ghi chú hoặc null), date (YYYY-MM-DD hoặc null).",
  },
  poi: {
    type: "poi",
    version: 1,
    schema: PoiIntentDataSchema,
    promptHint:
      "Địa điểm muốn lưu/ghim: name (tên địa điểm đúng trong bản chữ hoặc null), note (ghi chú hoặc null), use_session_geo (true/false — KHÔNG tự đoán tọa độ).",
  },
  incident: {
    type: "incident",
    version: 1,
    schema: IncidentIntentDataSchema,
    promptHint:
      "Sự cố / vấn đề cần ghi nhận: summary (tóm tắt ngắn gọn), severity ('low'|'medium'|'high'|null), location_text (địa điểm nhắc trong bản chữ hoặc null), time_text (thời điểm nhắc trong bản chữ hoặc null).",
  },
};

export function parseIntentData(type: IntentType, raw: unknown): IntentData {
  return INTENT_REGISTRY[type].schema.parse(raw);
}

const RawDetectedIntentSchema = z.object({
  type: z.enum(INTENT_TYPES),
  data: z.record(z.string(), z.unknown()),
  source_segment_ids: z.array(z.string()).optional().default([]),
});

const RawIntentRouterResponseSchema = z.object({
  intents: z.array(RawDetectedIntentSchema).max(20),
});

type RawIntentRouterResponse = z.infer<typeof RawIntentRouterResponseSchema>;

const INTENT_ROUTER_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    intents: {
      type: "array",
      description: "Danh sách các ý định phát hiện trực tiếp từ đoạn bản chữ",
      items: {
        type: "object",
        properties: {
          type: {
            type: "string",
            enum: ["expense", "poi", "incident"],
          },
          data: {
            type: "object",
            properties: {
              amount_vnd: { type: "integer", nullable: true },
              currency: { type: "string", nullable: true },
              payer: { type: "string", nullable: true },
              participants: { type: "array", items: { type: "string" } },
              category: { type: "string", nullable: true },
              note: { type: "string", nullable: true },
              date: { type: "string", nullable: true },
              name: { type: "string", nullable: true },
              use_session_geo: { type: "boolean", nullable: true },
              summary: { type: "string", nullable: true },
              severity: { type: "string", enum: ["low", "medium", "high"], nullable: true },
              location_text: { type: "string", nullable: true },
              time_text: { type: "string", nullable: true },
            },
          },
          source_segment_ids: {
            type: "array",
            items: { type: "string" },
          },
        },
        required: ["type", "data", "source_segment_ids"],
      },
    },
  },
  required: ["intents"],
};

const INTENT_ROUTER_SYSTEM_PROMPT = [
  "Bạn là bộ phân loại ý định (Intent Router) từ đoạn bản chữ ghi âm tiếng Việt/Anh/Hàn.",
  "Chỉ phát hiện các ý định thuộc đúng 3 loại sau:",
  ...INTENT_TYPES.map((k) => `- ${k}: ${INTENT_REGISTRY[k].promptHint}`),
  "Quy tắc bắt buộc:",
  "1. KHÔNG đoán bất kỳ trường nào không được nói rõ trong đoạn bản chữ. Nếu mơ hồ (ví dụ 'vài trăm', 'hôm bữa', 'đâu đó') -> BẮT BUỘC đặt null.",
  "2. Với expense: amount_vnd chỉ điền khi có con số cụ thể (ví dụ '200 nghìn' -> 200000, '1,5 triệu' -> 1500000). Nếu không rõ số -> null.",
  "3. Với poi: KHÔNG tự đoán tọa độ. Chỉ đặt use_session_geo = true nếu người nói muốn lưu điểm tại chỗ ghi âm.",
  "4. Giữ nguyên tên người, tên địa điểm đúng như bản chữ gốc.",
  "5. Điền source_segment_ids bằng đúng mã [id] của các đoạn liên quan.",
  "6. Nếu không có ý định nào rõ ràng, trả về {\"intents\": []}. Trả duy nhất JSON hợp lệ.",
].join("\n");

export function normalizeForMatch(input: string): string {
  return input
    .toLowerCase()
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

const VI_WORD_DIGITS: Record<string, number> = {
  mot: 1,
  hai: 2,
  ba: 3,
  bon: 4,
  tu: 4,
  nam: 5,
  sau: 6,
  bay: 7,
  tam: 8,
  chin: 9,
  muoi: 10,
};

function parseSmallNumberToken(tok: string): number | null {
  const cleaned = tok.replace(/,/g, ".");
  if (/^\d+(?:\.\d+)?$/.test(cleaned)) {
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  const w = VI_WORD_DIGITS[cleaned];
  return w !== undefined ? w : null;
}

/**
 * Trích xuất tất cả số tiền VND có căn cứ trong đoạn bản chữ gốc.
 * Hỗ trợ:
 * - Số nguyên / phân cách dấu chấm/phẩy: "200.000", "200,000", "200000"
 * - "200 nghìn", "200 ngàn", "200k", "200 k" -> 200000
 * - "2 trăm nghìn", "2 trăm ngàn", "2 trăm k", "hai trăm k", "2 trăm" (trong ngữ cảnh tiền) -> 200000
 * - "1,5 triệu", "1.5 trieu", "1 triệu 5", "1tr5", "2tr" -> 1500000, 2000000
 */
export function extractMentionedAmountsVnd(rawText: string): Set<number> {
  const amounts = new Set<number>();
  const norm = normalizeForMatch(rawText);

  // 1. Dạng "1 trieu 5" / "1tr5" / "1,5 trieu" / "2 trieu" / "2tr"
  const trieuRe =
    /\b(\d+(?:[.,]\d+)?|mot|hai|ba|bon|tu|nam|sau|bay|tam|chin|muoi)\s*(?:trieu|tr)(?:\s*(\d))?\b/g;
  for (const m of norm.matchAll(trieuRe)) {
    const base = parseSmallNumberToken(m[1]);
    if (base === null) continue;
    const fracDigit = m[2] ? Number(m[2]) : 0;
    const val = Math.round(base * 1_000_000 + fracDigit * 100_000);
    if (val > 0) amounts.add(val);
  }

  // 2. Dạng "2 tram nghin" / "2 tram ngan" / "2 tram k" / "hai tram k" / "2 tram"
  const tramRe =
    /\b(\d+|mot|hai|ba|bon|tu|nam|sau|bay|tam|chin)\s*tram(?:\s*(?:nghin|ngan|k))?\b/g;
  for (const m of norm.matchAll(tramRe)) {
    const base = parseSmallNumberToken(m[1]);
    if (base === null) continue;
    const val = Math.round(base * 100_000);
    if (val > 0) amounts.add(val);
  }

  // 3. Dạng "200 nghin" / "200 ngan" / "200k" / "200 k" / "50,5k"
  const nghinRe = /\b(\d+(?:[.,]\d+)?)\s*(?:nghin|ngan|k)\b/g;
  for (const m of norm.matchAll(nghinRe)) {
    const base = parseSmallNumberToken(m[1]);
    if (base === null) continue;
    const val = Math.round(base * 1_000);
    if (val > 0) amounts.add(val);
  }

  // 4. Số đầy đủ có dấu phân cách nghìn hoặc >= 1000 (vd: "200.000", "200,000", "200000", "500 dong")
  const fullNumRe = /\b\d{1,3}(?:[.,]\d{3})+\b|\b\d{4,}\b/g;
  for (const m of norm.matchAll(fullNumRe)) {
    const digits = m[0].replace(/[.,]/g, "");
    const val = Number.parseInt(digits, 10);
    if (Number.isFinite(val) && val > 0) amounts.add(val);
  }

  // 5. Số kèm chữ "dong" / "vnd"
  const dongRe = /\b(\d+(?:[.,]\d{3})*)\s*(?:dong|vnd)\b/g;
  for (const m of norm.matchAll(dongRe)) {
    const digits = m[1].replace(/[.,]/g, "");
    const val = Number.parseInt(digits, 10);
    if (Number.isFinite(val) && val > 0) amounts.add(val);
  }

  return amounts;
}

function isGroundedText(candidate: string | null | undefined, normalizedTranscript: string): string | null {
  const trimmed = candidate?.trim();
  if (!trimmed) return null;
  const normCandidate = normalizeForMatch(trimmed);
  if (!normCandidate) return null;
  return normalizedTranscript.includes(normCandidate) ? trimmed : null;
}

/**
 * Validator xác định cho cả 3 loại ý định (`expense`, `poi`, `incident`):
 * - Số tiền (`amount_vnd`), tên người (`payer`, `participants`), tên địa điểm (`poi.name`,
 *   `incident.location_text`) phải có căn cứ trong đoạn bản chữ gốc.
 * - Sai hoặc thiếu -> đặt `null` và đưa tên trường vào `needs_confirmation`.
 * - `poi.use_session_geo` chỉ được `true` nếu buổi có tọa độ (`opts.hasSessionGeo`).
 */
export function validateDetectedIntents(
  raw: RawIntentRouterResponse,
  segments: IntentTranscriptSegment[],
  opts: { hasSessionGeo: boolean },
): DetectedIntentItem[] {
  const validSegIds = new Set(segments.map((s) => s.id));
  const combinedRaw = segments.map((s) => `${s.speaker_id} ${s.text}`).join(" ");
  const normalizedTranscript = normalizeForMatch(combinedRaw);
  const groundedAmounts = extractMentionedAmountsVnd(combinedRaw);

  const results: DetectedIntentItem[] = [];

  for (const entry of raw.intents) {
    const sourceIds = Array.from(
      new Set((entry.source_segment_ids ?? []).filter((id) => validSegIds.has(id))),
    );

    if (entry.type === "expense") {
      const d = entry.data;
      const needs = new Set<string>();

      const rawAmount = typeof d.amount_vnd === "number" && Number.isFinite(d.amount_vnd) ? Math.round(d.amount_vnd) : null;
      let amountVnd: number | null = rawAmount && rawAmount > 0 ? rawAmount : null;
      if (amountVnd === null || !groundedAmounts.has(amountVnd)) {
        amountVnd = null;
        needs.add("amount_vnd");
      }

      const rawPayer = typeof d.payer === "string" ? d.payer : null;
      const payer = isGroundedText(rawPayer, normalizedTranscript)?.slice(0, 120) ?? null;
      if (!payer) needs.add("payer");

      const rawParticipants = Array.isArray(d.participants)
        ? d.participants.filter((p): p is string => typeof p === "string")
        : [];
      const participants: string[] = [];
      let droppedParticipant = false;
      for (const p of rawParticipants) {
        const g = isGroundedText(p, normalizedTranscript)?.slice(0, 120);
        if (g) {
          if (!participants.includes(g)) participants.push(g);
        } else if (p.trim()) {
          droppedParticipant = true;
        }
      }
      if (droppedParticipant) needs.add("participants");

      const rawDate = typeof d.date === "string" ? d.date.trim() : null;
      const date = rawDate && isValidIsoDate(rawDate) ? rawDate : null;
      if (!date) needs.add("date");

      const currency =
        typeof d.currency === "string" && d.currency.trim().length > 0
          ? d.currency.trim().toUpperCase().slice(0, 10)
          : "VND";
      const category =
        typeof d.category === "string" && d.category.trim().length > 0
          ? d.category.trim().slice(0, 80)
          : null;
      const note =
        typeof d.note === "string" && d.note.trim().length > 0 ? d.note.trim().slice(0, 400) : null;

      const validated: ExpenseIntentData = ExpenseIntentDataSchema.parse({
        amount_vnd: amountVnd,
        currency,
        payer,
        participants,
        category,
        note,
        date,
      });

      results.push({
        type: "expense",
        data: validated,
        needs_confirmation: Array.from(needs),
        source_segment_ids: sourceIds,
      });
    } else if (entry.type === "poi") {
      const d = entry.data;
      const needs = new Set<string>();

      const rawName = typeof d.name === "string" ? d.name : null;
      const name = isGroundedText(rawName, normalizedTranscript)?.slice(0, 160) ?? null;
      if (!name) needs.add("name");

      const note =
        typeof d.note === "string" && d.note.trim().length > 0 ? d.note.trim().slice(0, 400) : null;
      const useSessionGeo = opts.hasSessionGeo && d.use_session_geo === true;

      const validated: PoiIntentData = PoiIntentDataSchema.parse({
        name,
        note,
        use_session_geo: useSessionGeo,
      });

      results.push({
        type: "poi",
        data: validated,
        needs_confirmation: Array.from(needs),
        source_segment_ids: sourceIds,
      });
    } else if (entry.type === "incident") {
      const d = entry.data;
      const needs = new Set<string>();

      const summary =
        typeof d.summary === "string" && d.summary.trim().length > 0
          ? d.summary.trim().slice(0, 500)
          : segments[0]?.text.slice(0, 200) || "Sự cố cần kiểm tra";

      const rawSev = typeof d.severity === "string" ? d.severity.trim().toLowerCase() : null;
      const severity =
        rawSev === "low" || rawSev === "medium" || rawSev === "high" ? rawSev : null;
      if (!severity) needs.add("severity");

      const rawLoc = typeof d.location_text === "string" ? d.location_text : null;
      const locationText = isGroundedText(rawLoc, normalizedTranscript)?.slice(0, 200) ?? null;
      if (!locationText) needs.add("location_text");

      const rawTime = typeof d.time_text === "string" ? d.time_text : null;
      const timeText = isGroundedText(rawTime, normalizedTranscript)?.slice(0, 120) ?? null;
      if (!timeText) needs.add("time_text");

      const validated: IncidentIntentData = IncidentIntentDataSchema.parse({
        summary,
        severity,
        location_text: locationText,
        time_text: timeText,
      });

      results.push({
        type: "incident",
        data: validated,
        needs_confirmation: Array.from(needs),
        source_segment_ids: sourceIds,
      });
    }
  }

  return results;
}

function formatTranscriptForPrompt(segments: IntentTranscriptSegment[]): string {
  // Chỉ gửi đoạn bản chữ — KHÔNG gửi tọa độ, tiêu đề hay thông tin cá nhân khác
  return segments
    .slice(0, 300)
    .map((s) => `[${s.id}] ${s.speaker_id}: ${s.text}`)
    .join("\n");
}

/** Fixture giả xác định cho cả 3 loại (chỉ chạy khi GEMINI_FAKE=1 ngoài production). */
function buildFakeIntents(
  segments: IntentTranscriptSegment[],
  opts: { hasSessionGeo: boolean },
): RawIntentRouterResponse {
  const joined = segments.map((s) => s.text).join(" ");
  const norm = normalizeForMatch(joined);
  const firstId = segments[0]?.id;
  const segIds = firstId ? [firstId] : [];

  if (joined.includes("[intent-fail]")) {
    throw new Error("gemini_fake_failed");
  }

  const out: RawIntentRouterResponse["intents"] = [];

  if (joined.includes("[intent-hallucinate]")) {
    out.push({
      type: "expense",
      data: {
        amount_vnd: 888000,
        currency: "VND",
        payer: "NguoiKhongTonTai",
        participants: ["NguoiAo"],
        category: "Ăn uống",
        note: "Khoản chi giả định để kiểm validator",
        date: "not-a-date",
      },
      source_segment_ids: [...segIds, "seg-khong-ton-tai"],
    });
    out.push({
      type: "poi",
      data: {
        name: "DiaDiemKhongTonTai",
        note: "Kiểm validator lọc tên địa điểm bịa",
        use_session_geo: true,
      },
      source_segment_ids: segIds,
    });
    return { intents: out };
  }

  // 1. Expense detection
  if (/(chi|tra|tien|nghin|ngan|trieu|tram|vnd|dong|\d+k\b)/.test(norm)) {
    const amounts = Array.from(extractMentionedAmountsVnd(joined));
    const dateMatch = joined.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
    const payerMatch = joined.match(/\b(Minh|Lan|An|Bình|Hoàng|Nam|Huy)\b/i);
    const participants: string[] = [];
    for (const candidate of ["Minh", "Lan", "An", "Bình", "Hoàng", "Nam", "Huy"]) {
      if (new RegExp(`\\b${candidate}\\b`, "i").test(joined)) {
        participants.push(candidate);
      }
    }
    out.push({
      type: "expense",
      data: {
        amount_vnd: amounts[0] ?? null,
        currency: "VND",
        payer: payerMatch ? payerMatch[1] : null,
        participants,
        category: norm.includes("ca phe") || norm.includes("an") ? "Ăn uống" : null,
        note: joined.replace(/\[[^\]]+\]/g, "").trim().slice(0, 140),
        date: dateMatch ? dateMatch[1] : null,
      },
      source_segment_ids: segIds,
    });
  }

  // 2. POI detection
  if (/(quan|dia diem|ghim|ca phe|nha hang|tram dung|doi thong|\bpoi\b)/.test(norm)) {
    const nameMatch =
      joined.match(/(Quán\s+[^,.;!?]{2,40}|Đồi\s+[^,.;!?]{2,40}|Trạm\s+[^,.;!?]{2,40}|Nhà hàng\s+[^,.;!?]{2,40})/i);
    out.push({
      type: "poi",
      data: {
        name: nameMatch ? nameMatch[1].trim() : null,
        note: joined.replace(/\[[^\]]+\]/g, "").trim().slice(0, 140),
        use_session_geo: opts.hasSessionGeo,
      },
      source_segment_ids: segIds,
    });
  }

  // 3. Incident detection
  if (/(su co|hong|ngap|sat lo|tai nan|mat dien|ro ri|incident)/.test(norm)) {
    const sev =
      norm.includes("nghiem trong") || norm.includes("cao") || norm.includes("high")
        ? "high"
        : norm.includes("trung binh") || norm.includes("medium")
          ? "medium"
          : norm.includes("nhe") || norm.includes("thap") || norm.includes("low")
            ? "low"
            : null;
    const locMatch = joined.match(/(Km\s*\d+[^,.;!?]{0,30}|Đèo\s+[^,.;!?]{2,40}|Cầu\s+[^,.;!?]{2,40}|Ngã tư\s+[^,.;!?]{2,40})/i);
    const timeMatch = joined.match(/(\d{1,2}\s*(?:giờ|h)(?:\s*\d{1,2})?)/i);
    out.push({
      type: "incident",
      data: {
        summary: joined.replace(/\[[^\]]+\]/g, "").trim().slice(0, 200),
        severity: sev,
        location_text: locMatch ? locMatch[1].trim() : null,
        time_text: timeMatch ? timeMatch[1].trim() : null,
      },
      source_segment_ids: segIds,
    });
  }

  // Nếu bản chữ chung chung không có từ khóa, trả 1 thẻ poi nháp để người dùng duyệt
  if (out.length === 0) {
    out.push({
      type: "poi",
      data: {
        name: null,
        note: joined.replace(/\[[^\]]+\]/g, "").trim().slice(0, 140) || null,
        use_session_geo: opts.hasSessionGeo,
      },
      source_segment_ids: segIds,
    });
  }

  return { intents: out };
}

export async function detectIntentsWithAi(
  segments: IntentTranscriptSegment[],
  opts: { hasSessionGeo: boolean },
): Promise<DetectedIntentItem[]> {
  if (geminiFakeActive()) {
    const rawFake = buildFakeIntents(segments, opts);
    return validateDetectedIntents(rawFake, segments, opts);
  }

  const userPrompt = `Đoạn bản chữ buổi ghi âm:\n${formatTranscriptForPrompt(segments)}`;
  let lastErrorCode = "ai_failed";

  // Thử tối đa 2 lần (1 lần chính + 1 lần thử lại khi Gemini lỗi hoặc JSON/Zod hỏng)
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const rawText = await geminiJsonCall({
        system: INTENT_ROUTER_SYSTEM_PROMPT,
        user: userPrompt,
        responseSchema: INTENT_ROUTER_RESPONSE_SCHEMA,
        maxOutputTokens: 2048,
        logTag: "intent:route",
      });

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        lastErrorCode = "gemini_invalid_json";
        continue;
      }

      const parsed = RawIntentRouterResponseSchema.safeParse(parsedJson);
      if (!parsed.success) {
        lastErrorCode = "gemini_schema_invalid";
        continue;
      }

      return validateDetectedIntents(parsed.data, segments, opts);
    } catch (err) {
      lastErrorCode =
        err instanceof Error &&
        ["gemini_call_failed", "gemini_invalid_json", "gemini_schema_invalid", "ai_timeout"].includes(
          err.message,
        )
          ? err.message
          : "gemini_call_failed";
    }
  }

  throw new Error(lastErrorCode);
}

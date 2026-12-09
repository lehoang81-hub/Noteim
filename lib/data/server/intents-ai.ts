/**
 * Registry & bộ trích xuất ý định có cấu trúc cho `noteim.intents` (P1 Phase 1.3).
 * Bước 2/5 dựng khung registry 3 loại (`expense`, `poi`, `incident`);
 * Bước 3/5 nối đầy đủ Gemini JSON mode (`temperature: 0.1`, ghi `ai_usage_events`)
 * và validator xác định (số tiền kể cả "200 nghìn"/"2 trăm k", tên người, địa điểm).
 */
import type { ZodType } from "zod";

import {
  ExpenseIntentDataSchema,
  IncidentIntentDataSchema,
  PoiIntentDataSchema,
  type IntentData,
  type IntentDataByType,
  type IntentType,
} from "@/lib/intents/types";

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
    promptHint: "Khoản chi tiêu / chia tiền (amount_vnd, currency, payer, participants, category, note, date ISO).",
  },
  poi: {
    type: "poi",
    version: 1,
    schema: PoiIntentDataSchema,
    promptHint: "Địa điểm muốn lưu/ghim (name, note, use_session_geo; KHÔNG tự đoán tọa độ).",
  },
  incident: {
    type: "incident",
    version: 1,
    schema: IncidentIntentDataSchema,
    promptHint: "Sự cố / vấn đề cần ghi nhận (summary, severity low|medium|high|null, location_text, time_text).",
  },
};

export function parseIntentData(type: IntentType, raw: unknown): IntentData {
  return INTENT_REGISTRY[type].schema.parse(raw);
}

export async function detectIntentsWithAi(
  segments: IntentTranscriptSegment[],
  opts: { hasSessionGeo: boolean },
): Promise<DetectedIntentItem[]> {
  const firstId = segments[0]?.id;
  return [
    {
      type: "poi",
      data: {
        name: null,
        note: segments[0]?.text.slice(0, 120) || null,
        use_session_geo: opts.hasSessionGeo,
      },
      needs_confirmation: ["name"],
      source_segment_ids: firstId ? [firstId] : [],
    },
  ];
}

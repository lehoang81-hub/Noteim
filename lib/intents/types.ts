import { z } from "zod";

/*
 * P1 Phase 1.3 — Intent Router (expense, poi, incident).
 * Kiểu dữ liệu và schema Zod dùng chung cho cả máy chủ và giao diện.
 * Quy tắc: mọi trường người nói chưa nêu rõ = null và nằm trong needs_confirmation. KHÔNG đoán.
 */

export const INTENT_TYPES = ["expense", "poi", "incident"] as const;
export const IntentTypeSchema = z.enum(INTENT_TYPES);
export type IntentType = z.infer<typeof IntentTypeSchema>;

export const IntentStatusSchema = z.enum(["draft", "confirmed", "discarded"]);
export type IntentStatus = z.infer<typeof IntentStatusSchema>;

export const ExpenseIntentDataSchema = z.object({
  amount_vnd: z.number().int().positive().max(1_000_000_000_000).nullable(),
  currency: z.string().min(1).max(10).default("VND"),
  payer: z.string().max(120).nullable(),
  participants: z.array(z.string().max(120)).max(30).default([]),
  category: z.string().max(80).nullable(),
  note: z.string().max(400).nullable(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
});
export type ExpenseIntentData = z.infer<typeof ExpenseIntentDataSchema>;

export const PoiIntentDataSchema = z.object({
  name: z.string().max(160).nullable(),
  note: z.string().max(400).nullable(),
  use_session_geo: z.boolean().default(false),
});
export type PoiIntentData = z.infer<typeof PoiIntentDataSchema>;

export const IncidentSeveritySchema = z.enum(["low", "medium", "high"]);
export type IncidentSeverity = z.infer<typeof IncidentSeveritySchema>;

export const IncidentIntentDataSchema = z.object({
  summary: z.string().min(1).max(500),
  severity: IncidentSeveritySchema.nullable(),
  location_text: z.string().max(200).nullable(),
  time_text: z.string().max(120).nullable(),
});
export type IncidentIntentData = z.infer<typeof IncidentIntentDataSchema>;

export type IntentDataByType = {
  expense: ExpenseIntentData;
  poi: PoiIntentData;
  incident: IncidentIntentData;
};

export type IntentData = ExpenseIntentData | PoiIntentData | IncidentIntentData;

export type SessionIntentRecord = {
  id: string;
  session_id: string;
  type: IntentType;
  data: IntentData;
  needs_confirmation: string[];
  status: IntentStatus;
  source_segment_ids: string[];
  input_hash: string;
  created_at: string;
  updated_at: string;
};

export type SessionIntentsListResult = {
  intents: SessionIntentRecord[];
  limit: number | null;
  used_count: number;
  has_session_geo: boolean;
};

export type DetectSessionIntentsResult = {
  intents: SessionIntentRecord[];
  cached: boolean;
  limit: number | null;
  used_count: number;
  has_session_geo: boolean;
};

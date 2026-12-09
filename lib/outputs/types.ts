import { z } from "zod";

/*
 * P1 Phase 1.2 — Khung đầu ra có cấu trúc (session_outputs).
 * Kiểu dùng chung cho cả máy chủ và giao diện. Dễ mở rộng thêm kind mới ở các phase sau.
 */

export const OUTPUT_KINDS = ["action_items"] as const;
export const OutputKindSchema = z.enum(OUTPUT_KINDS);
export type OutputKind = z.infer<typeof OutputKindSchema>;

export const OutputStatusSchema = z.enum(["pending", "ready", "failed"]);
export type OutputStatus = z.infer<typeof OutputStatusSchema>;

export const ConfirmationFieldSchema = z.enum(["owner", "due_date", "numbers"]);
export type ConfirmationField = z.infer<typeof ConfirmationFieldSchema>;

/** Một việc cần làm trích xuất từ bản chữ buổi ghi âm (kind = "action_items"). */
export const ActionItemOutputEntrySchema = z.object({
  task: z.string().min(1).max(500),
  owner: z.string().max(120).nullable(),
  due_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  source_segment_ids: z.array(z.string().min(1)).default([]),
  needs_confirmation: z.array(ConfirmationFieldSchema).default([]),
});
export type ActionItemOutputEntry = z.infer<typeof ActionItemOutputEntrySchema>;

export const ActionItemsOutputDataSchema = z.object({
  items: z.array(ActionItemOutputEntrySchema),
});
export type ActionItemsOutputData = z.infer<typeof ActionItemsOutputDataSchema>;

export type SessionOutputRecord = {
  id: string;
  session_id: string;
  kind: OutputKind;
  data: ActionItemsOutputData | null;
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
  cached: boolean;
  limit: number | null;
  used_count: number;
};

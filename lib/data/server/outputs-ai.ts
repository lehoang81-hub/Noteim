/**
 * Registry & bộ sinh đầu ra có cấu trúc cho `session_outputs` (P1 Phase 1.2).
 * Bước 2/5 thiết lập khung registry `kind -> { version, schema, generate }`;
 * Bước 3/5 nối đầy đủ Gemini JSON mode (temperature thấp, retry 1 lần) và validator xác định.
 */
import type { ZodType } from "zod";
import {
  ActionItemsOutputDataSchema,
  type ActionItemsOutputData,
  type OutputKind,
} from "@/lib/outputs/types";

export type OutputTranscriptSegment = {
  id: string;
  speaker_id: string;
  text: string;
};

export type OutputKindSpec<T = unknown> = {
  kind: OutputKind;
  version: number;
  schema: ZodType<T>;
  generate: (segments: OutputTranscriptSegment[]) => Promise<T>;
};

async function generateActionItemsPlaceholder(
  segments: OutputTranscriptSegment[],
): Promise<ActionItemsOutputData> {
  const firstId = segments[0]?.id;
  return {
    items: [
      {
        task: "Rà soát và chốt danh sách việc cần làm sau buổi trao đổi",
        owner: null,
        due_date: null,
        source_segment_ids: firstId ? [firstId] : [],
        needs_confirmation: ["owner", "due_date"],
      },
    ],
  };
}

export const OUTPUT_REGISTRY: Record<OutputKind, OutputKindSpec<ActionItemsOutputData>> = {
  action_items: {
    kind: "action_items",
    version: 1,
    schema: ActionItemsOutputDataSchema,
    generate: generateActionItemsPlaceholder,
  },
};

export function getOutputSpec(kind: OutputKind): OutputKindSpec<ActionItemsOutputData> {
  return OUTPUT_REGISTRY[kind];
}

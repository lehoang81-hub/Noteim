/**
 * P1 Phase 1.2 + Phase 1.11 + Phase 1.7b — DELETE & PATCH /api/data/sessions/[id]/outputs/[outputId].
 * Chỉ chủ buổi thao tác được (401/403/404).
 */
import { z } from "zod";

import { ApiError, routeHandler, requireContext } from "@/lib/data/server/context";
import {
  confirmOutputItemDueDate,
  deleteSessionOutput,
  updateClinicalOutput,
  updateLegalOutput,
  type ClinicalOutputPatchAction,
  type LegalOutputPatchAction,
} from "@/lib/data/server/outputs";
import {
  ClientLetterOutputDataSchema,
  DeadlineLedgerOutputDataSchema,
  LegalMinutesOutputDataSchema,
  PatientInstructionsOutputDataSchema,
  SoapNoteOutputDataSchema,
} from "@/lib/outputs/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; outputId: string }> };

const PatchOutputBodySchema = z.union([
  z
    .object({
      item_index: z.number().int().min(0).max(100),
      confirm_due_date: z.literal(true),
    })
    .strict(),
  z
    .object({
      action: z.literal("update_soap"),
      data: SoapNoteOutputDataSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("update_patient_instructions"),
      data: PatientInstructionsOutputDataSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("confirm_follow_up_date"),
      date_iso: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional(),
    })
    .strict(),
  // P1.7b: các tác vụ Gói luật sư
  z
    .object({
      action: z.literal("update_legal_minutes"),
      data: LegalMinutesOutputDataSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("update_client_letter"),
      data: ClientLetterOutputDataSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("update_deadline_ledger"),
      data: DeadlineLedgerOutputDataSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("confirm_deadline_entry"),
      entry_index: z.number().int().min(0).max(50),
      date_iso: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("mark_minutes_reviewed"),
    })
    .strict(),
]);

const LEGAL_ACTIONS = new Set([
  "update_legal_minutes",
  "update_client_letter",
  "update_deadline_ledger",
  "confirm_deadline_entry",
  "mark_minutes_reviewed",
]);

export const PATCH = routeHandler(async (request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id, outputId } = await params;
  const raw = await request.json().catch(() => null);
  const parsed = PatchOutputBodySchema.safeParse(raw);
  if (!parsed.success) {
    throw new ApiError(400, "invalid_body", "Yêu cầu cập nhật đầu ra không hợp lệ.");
  }
  const body = parsed.data;
  if ("action" in body && LEGAL_ACTIONS.has(body.action)) {
    const output = await updateLegalOutput(ctx, id, outputId, body as LegalOutputPatchAction);
    return Response.json({ output });
  }
  const output =
    "action" in body
      ? await updateClinicalOutput(ctx, id, outputId, body as ClinicalOutputPatchAction)
      : await confirmOutputItemDueDate(ctx, id, outputId, body.item_index);
  return Response.json({ output });
});

export const DELETE = routeHandler(async (_request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id, outputId } = await params;
  await deleteSessionOutput(ctx, id, outputId);
  return Response.json({ ok: true });
});

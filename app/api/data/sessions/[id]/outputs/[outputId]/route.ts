/**
 * P1 Phase 1.2 + Phase 1.11 — DELETE & PATCH /api/data/sessions/[id]/outputs/[outputId].
 * Chỉ chủ buổi thao tác được (401/403/404).
 */
import { z } from "zod";

import { ApiError, routeHandler, requireContext } from "@/lib/data/server/context";
import {
  confirmOutputItemDueDate,
  deleteSessionOutput,
  updateClinicalOutput,
} from "@/lib/data/server/outputs";
import {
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
  const output =
    "action" in body
      ? await updateClinicalOutput(ctx, id, outputId, body)
      : await confirmOutputItemDueDate(ctx, id, outputId, body.item_index);
  return Response.json({ output });
});

export const DELETE = routeHandler(async (_request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id, outputId } = await params;
  await deleteSessionOutput(ctx, id, outputId);
  return Response.json({ ok: true });
});

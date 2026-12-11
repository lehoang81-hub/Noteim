/**
 * P1 Phase 1.2 + Phase 1.11 — DELETE & PATCH /api/data/sessions/[id]/outputs/[outputId].
 * Chỉ chủ buổi thao tác được (401/403/404).
 */
import { z } from "zod";

import { ApiError, routeHandler, requireContext } from "@/lib/data/server/context";
import { confirmOutputItemDueDate, deleteSessionOutput } from "@/lib/data/server/outputs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; outputId: string }> };

const PatchOutputBodySchema = z
  .object({
    item_index: z.number().int().min(0).max(100),
    confirm_due_date: z.literal(true),
  })
  .strict();

export const PATCH = routeHandler(async (request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id, outputId } = await params;
  const raw = await request.json().catch(() => null);
  const parsed = PatchOutputBodySchema.safeParse(raw);
  if (!parsed.success) {
    throw new ApiError(400, "invalid_body", "Yêu cầu xác nhận ngày không hợp lệ.");
  }
  const output = await confirmOutputItemDueDate(ctx, id, outputId, parsed.data.item_index);
  return Response.json({ output });
});

export const DELETE = routeHandler(async (_request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id, outputId } = await params;
  await deleteSessionOutput(ctx, id, outputId);
  return Response.json({ ok: true });
});

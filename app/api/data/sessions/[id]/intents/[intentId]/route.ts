/**
 * P1 Phase 1.3 — Sửa / xác nhận / bỏ hoặc xóa một ý định (`noteim.intents`).
 * Chỉ chủ buổi (401/403/404).
 */
import { z } from "zod";

import { requireContext, routeHandler } from "@/lib/data/server/context";
import { deleteSessionIntent, updateSessionIntent } from "@/lib/data/server/intents";
import { IntentStatusSchema } from "@/lib/intents/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const patchSchema = z
  .object({
    data: z.record(z.string(), z.unknown()).optional(),
    status: IntentStatusSchema.optional(),
  })
  .strict()
  .refine((v) => v.data !== undefined || v.status !== undefined, {
    message: "empty_patch",
  });

type Params = { params: Promise<{ id: string; intentId: string }> };

export const PATCH = routeHandler(async (request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id, intentId } = await params;
  let body: z.infer<typeof patchSchema>;
  try {
    body = patchSchema.parse(await request.json());
  } catch {
    return Response.json(
      { error: "bad_request", message: "Dữ liệu cập nhật ý định không hợp lệ." },
      { status: 400 },
    );
  }
  const intent = await updateSessionIntent(ctx, id, intentId, body);
  return Response.json({ intent });
});

export const DELETE = routeHandler(async (_request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id, intentId } = await params;
  await deleteSessionIntent(ctx, id, intentId);
  return Response.json({ ok: true });
});

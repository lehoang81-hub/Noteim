/**
 * P1 Phase 1.4 — Sửa / bật tắt / xóa tích hợp Webhook.
 * Chỉ chủ tích hợp (401/403/404); 503 khi thiếu INTEGRATION_ENC_KEY.
 */
import { z } from "zod";

import { requireContext, routeHandler } from "@/lib/data/server/context";
import { deleteIntegration, updateIntegration } from "@/lib/data/server/integrations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const patchSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    target_url: z.string().trim().min(1).max(2048).optional(),
    enabled: z.boolean().optional(),
  })
  .strict()
  .refine((v) => v.name !== undefined || v.target_url !== undefined || v.enabled !== undefined, {
    message: "empty_patch",
  });

type Params = { params: Promise<{ id: string }> };

export const PATCH = routeHandler(async (request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id } = await params;
  let body: z.infer<typeof patchSchema>;
  try {
    body = patchSchema.parse(await request.json());
  } catch {
    return Response.json(
      { error: "bad_request", message: "Dữ liệu cập nhật tích hợp không hợp lệ." },
      { status: 400 },
    );
  }
  const integration = await updateIntegration(ctx, id, body);
  return Response.json({ integration });
});

export const DELETE = routeHandler(async (_request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id } = await params;
  await deleteIntegration(ctx, id);
  return Response.json({ ok: true });
});

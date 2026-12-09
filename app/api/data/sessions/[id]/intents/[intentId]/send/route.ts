/**
 * P1 Phase 1.4 — Gửi một ý định ĐÃ XÁC NHẬN qua webhook tích hợp.
 * Chỉ chủ buổi & chủ tích hợp (401/403/404); 400 nếu ý định chưa xác nhận; 503 nếu thiếu INTEGRATION_ENC_KEY.
 */
import { z } from "zod";

import { requireContext, routeHandler } from "@/lib/data/server/context";
import { sendIntentToIntegration } from "@/lib/data/server/webhook-delivery";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const bodySchema = z
  .object({
    integration_id: z.string().uuid(),
  })
  .strict();

type Params = { params: Promise<{ id: string; intentId: string }> };

export const POST = routeHandler(async (request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id, intentId } = await params;
  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await request.json());
  } catch {
    return Response.json(
      { error: "bad_request", message: "Thiếu mã tích hợp hợp lệ." },
      { status: 400 },
    );
  }
  const result = await sendIntentToIntegration(ctx, id, intentId, body.integration_id);
  return Response.json(result);
});

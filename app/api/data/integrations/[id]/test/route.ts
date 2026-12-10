/**
 * P1 Phase 1.4 — Gửi thử webhook (payload mẫu, không chứa dữ liệu thật).
 * Chỉ chủ tích hợp (401/403/404); 503 khi thiếu INTEGRATION_ENC_KEY.
 */
import { requireContext, routeHandler } from "@/lib/data/server/context";
import { sendTestWebhook } from "@/lib/data/server/webhook-delivery";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

type Params = { params: Promise<{ id: string }> };

export const POST = routeHandler(async (_request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id } = await params;
  const result = await sendTestWebhook(ctx, id);
  return Response.json(result);
});

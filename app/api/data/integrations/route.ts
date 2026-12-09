/**
 * P1 Phase 1.4 — Danh sách & tạo tích hợp Webhook (tối đa 5/người dùng).
 * 401 chưa đăng nhập; 503 khi thiếu INTEGRATION_ENC_KEY; 400 nếu URL vi phạm SSRF.
 */
import { z } from "zod";

import { requireContext, routeHandler } from "@/lib/data/server/context";
import { createIntegration, listIntegrations } from "@/lib/data/server/integrations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    target_url: z.string().trim().min(1).max(2048),
  })
  .strict();

export const GET = routeHandler(async () => {
  const ctx = await requireContext();
  const result = await listIntegrations(ctx);
  return Response.json(result);
});

export const POST = routeHandler(async (request: Request) => {
  const ctx = await requireContext();
  let body: z.infer<typeof createSchema>;
  try {
    body = createSchema.parse(await request.json());
  } catch {
    return Response.json(
      { error: "bad_request", message: "Tên hoặc địa chỉ webhook không hợp lệ." },
      { status: 400 },
    );
  }
  const result = await createIntegration(ctx, body);
  return Response.json(result);
});

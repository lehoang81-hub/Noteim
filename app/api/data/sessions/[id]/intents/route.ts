/**
 * P1 Phase 1.3 — Intent Router cho từng buổi ghi âm (`noteim.intents`).
 * GET: liệt kê các ý định đã trích xuất của buổi (chỉ chủ buổi; 401/403/404).
 * POST: phân tích bản chữ (mặc định toàn buổi, hoặc `segment_ids`, hoặc `text`)
 *       và lưu ý định ở trạng thái `draft`, có cache theo `input_hash` và hạn mức nguyên tử.
 */
import { z } from "zod";

import { requireContext, routeHandler } from "@/lib/data/server/context";
import { detectSessionIntents, listSessionIntents } from "@/lib/data/server/intents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const postSchema = z
  .object({
    text: z.string().max(8000).optional(),
    segment_ids: z.array(z.string().min(1).max(120)).max(200).optional(),
  })
  .strict();

type Params = { params: Promise<{ id: string }> };

export const GET = routeHandler(async (_request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id } = await params;
  const result = await listSessionIntents(ctx, id);
  return Response.json(result);
});

export const POST = routeHandler(async (request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id } = await params;
  let body: z.infer<typeof postSchema> = {};
  const rawText = await request.text();
  if (rawText.trim().length > 0) {
    try {
      body = postSchema.parse(JSON.parse(rawText));
    } catch {
      return Response.json(
        { error: "bad_request", message: "Dữ liệu yêu cầu không hợp lệ." },
        { status: 400 },
      );
    }
  }
  const result = await detectSessionIntents(ctx, id, body);
  return Response.json(result);
});

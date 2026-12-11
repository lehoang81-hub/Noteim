/**
 * P1 Phase 1.2 — GET & POST /api/data/sessions/[id]/outputs.
 * Chỉ chủ buổi truy cập được (401 chưa đăng nhập, 403 chưa đồng ý điều khoản hoặc người khác, 404 không thấy buổi).
 */
import { z } from "zod";

import { routeHandler, requireContext } from "@/lib/data/server/context";
import { createSessionOutput, listSessionOutputs } from "@/lib/data/server/outputs";
import {
  MeetingMinutesMetaSchema,
  MeetingMinutesTemplateSchema,
  OutputKindSchema,
} from "@/lib/outputs/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Gemini có thể chậm; không để Vercel cắt giữa chừng và bỏ lại dòng `pending`. */
export const maxDuration = 60;

const postSchema = z
  .object({
    kind: OutputKindSchema,
    template: MeetingMinutesTemplateSchema.optional(),
    meta: MeetingMinutesMetaSchema.partial().optional(),
  })
  .strict();

type Params = { params: Promise<{ id: string }> };

export const GET = routeHandler(async (_request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id } = await params;
  const result = await listSessionOutputs(ctx, id);
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
});

export const POST = routeHandler(async (request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id } = await params;
  let body: z.infer<typeof postSchema>;
  try {
    body = postSchema.parse(await request.json());
  } catch {
    return Response.json(
      { error: "bad_request", message: "Loại đầu ra không hợp lệ." },
      { status: 400 },
    );
  }
  const result = await createSessionOutput(ctx, id, body.kind, {
    template: body.template,
    meta: body.meta,
  });
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
});

/**
 * /api/data/share — quản lý link chia sẻ của người dùng đã đăng nhập (P0-03a).
 * GET ?session_id=... → { link } ; GET không tham số → { links }
 * POST { session_id, scope?, expires_at?, password?, languages? } → { link }
 */
import { z } from "zod";

import { requireContext, routeHandler } from "@/lib/data/server/context";
import {
  createShareLink,
  getShareLinkForSession,
  listUserShareLinks,
} from "@/lib/data/server/share";
import { Lang } from "@/lib/data/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createSchema = z
  .object({
    session_id: z.string().min(1).max(200),
    scope: z.enum(["summary", "summary_audio"]).default("summary"),
    expires_at: z.string().nullable().optional(),
    password: z.string().max(128).optional(),
    languages: z.array(Lang).max(5).optional(),
    show_title: z.boolean().default(false),
    show_speakers: z.boolean().default(false),
  })
  .strict();

export const GET = routeHandler(async (request: Request) => {
  const ctx = await requireContext();
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("session_id");
  if (sessionId) {
    const link = await getShareLinkForSession(ctx, sessionId);
    return Response.json({ link });
  }
  const links = await listUserShareLinks(ctx);
  return Response.json({ links });
});

export const POST = routeHandler(async (request: Request) => {
  const ctx = await requireContext();
  let body: z.infer<typeof createSchema>;
  try {
    body = createSchema.parse(await request.json());
  } catch {
    return Response.json(
      { error: "bad_request", message: "Thân yêu cầu không đúng cấu trúc" },
      { status: 400 },
    );
  }
  const link = await createShareLink(ctx, body.session_id, {
    scope: body.scope,
    expires_at: body.expires_at ?? null,
    password: body.password,
    languages: body.languages,
    show_title: body.show_title,
    show_speakers: body.show_speakers,
  });
  return Response.json({ link });
});

/**
 * /api/public/share/[shareId] — đường đọc công khai KHÔNG cần đăng nhập (P0-03a).
 * - GET: xem link không mật khẩu (hoặc trả 401 needs_password / 410 expired|revoked / 404).
 * - POST { password?, lang? }: gửi mật khẩu qua thân yêu cầu (không bao giờ qua URL),
 *   kiểm rate limit trong bảng DB `share_rate_limits` (trả 429 khi sai nhiều lần).
 * - Chỉ trả DTO trong danh sách trắng; phản hồi không cache.
 */
import { z } from "zod";

import { isDatabaseConfigured } from "@/lib/db";
import { getPublicShareView, hashRequestIp } from "@/lib/data/server/share";
import { Lang } from "@/lib/data/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const postSchema = z
  .object({
    password: z.string().max(128).optional(),
    lang: Lang.optional(),
  })
  .strict();

function respond(outcome: Awaited<ReturnType<typeof getPublicShareView>>): Response {
  const headers = { "Cache-Control": "no-store" };
  if (outcome.status === 200) {
    return Response.json({ view: outcome.view }, { status: 200, headers });
  }
  if (outcome.status === 429) {
    return Response.json(
      { error: outcome.error, retry_after_sec: outcome.retry_after_sec },
      { status: 429, headers: { ...headers, "Retry-After": String(outcome.retry_after_sec) } },
    );
  }
  return Response.json({ error: outcome.error }, { status: outcome.status, headers });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ shareId: string }> },
): Promise<Response> {
  if (!isDatabaseConfigured()) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }
  const { shareId } = await params;
  const url = new URL(request.url);
  const rawLang = url.searchParams.get("lang");
  const langParsed = Lang.safeParse(rawLang);
  const outcome = await getPublicShareView(shareId, {
    lang: langParsed.success ? langParsed.data : undefined,
    ipHash: hashRequestIp(request),
  });
  return respond(outcome);
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ shareId: string }> },
): Promise<Response> {
  if (!isDatabaseConfigured()) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }
  const { shareId } = await params;
  let body: z.infer<typeof postSchema> = {};
  try {
    const raw = await request.json().catch(() => ({}));
    body = postSchema.parse(raw);
  } catch {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }
  const outcome = await getPublicShareView(shareId, {
    password: body.password,
    lang: body.lang,
    ipHash: hashRequestIp(request),
  });
  return respond(outcome);
}

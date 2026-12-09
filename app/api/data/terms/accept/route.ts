/**
 * POST /api/data/terms/accept — lưu đồng ý Điều khoản & Chính sách riêng tư
 * của người dùng đã đăng nhập (P0-02), kèm ghi `audit_log`.
 */
import { createHash } from "node:crypto";
import { z } from "zod";

import { acceptTerms } from "@/lib/data/server/account";
import { requireContext, routeHandler } from "@/lib/data/server/context";
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION } from "@/lib/legal/versions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z
  .object({
    terms_version: z.string().min(1).max(64).default(CURRENT_TERMS_VERSION),
    privacy_version: z.string().min(1).max(64).default(CURRENT_PRIVACY_VERSION),
    locale: z.enum(["vi", "en", "ko"]).default("vi"),
  })
  .strict();

function hashClientIp(request: Request): string | null {
  const raw = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    || request.headers.get("x-real-ip")?.trim();
  if (!raw) return null;
  const salt = process.env.AUTH_SECRET || "noteim-terms-ip-salt";
  return createHash("sha256").update(`${salt}:${raw}`).digest("hex").slice(0, 32);
}

export const POST = routeHandler(async (request: Request) => {
  const ctx = await requireContext({ skipTermsCheck: true });
  let body: z.infer<typeof bodySchema>;
  try {
    const raw = await request.json().catch(() => ({}));
    body = bodySchema.parse(raw);
  } catch {
    return Response.json({ error: "bad_request", message: "Thân yêu cầu không đúng cấu trúc" }, { status: 400 });
  }
  const terms = await acceptTerms(ctx, {
    termsVersion: body.terms_version,
    privacyVersion: body.privacy_version,
    locale: body.locale,
    ipHash: hashClientIp(request),
  });
  return Response.json({ ok: true, terms });
});

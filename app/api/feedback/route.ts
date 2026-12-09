import { getServerSession } from "next-auth";
import { z } from "zod";

import { authOptions } from "@/lib/auth/nextauth-options";
import { createUserFeedback } from "@/lib/data/server/beta";
import { isDatabaseConfigured } from "@/lib/db";
import { hitRateLimit } from "@/lib/data/server/rate-limit";
import { hashRequestIp } from "@/lib/data/server/share";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const feedbackSchema = z
  .object({
    category: z.enum(["bug", "feature", "general"]).default("general"),
    message: z.string().trim().min(3).max(2000),
    page_path: z.string().trim().max(200).optional(),
    locale: z.enum(["vi", "en", "ko"]).optional(),
  })
  .strict();

export async function POST(request: Request) {
  let body: z.infer<typeof feedbackSchema>;
  try {
    body = feedbackSchema.parse(await request.json());
  } catch {
    return Response.json({ error: "bad_request", message: "Nội dung góp ý cần từ 3 đến 2000 ký tự." }, { status: 400 });
  }

  if (!isDatabaseConfigured()) {
    return Response.json({ ok: true, stored: false });
  }

  const session = await getServerSession(authOptions).catch(() => null);
  // Chống spam: người đăng nhập 10 góp ý/giờ; ẩn danh 3 góp ý/giờ theo IP
  const rlKey = session?.user?.id ? `fb:u:${session.user.id}` : `fb:ip:${hashRequestIp(request)}`;
  if (!(await hitRateLimit(rlKey, session?.user?.id ? 10 : 3, 3_600_000))) {
    return Response.json(
      { error: "rate_limited", message: "Bạn gửi góp ý quá nhanh. Thử lại sau." },
      { status: 429 },
    );
  }
  const item = await createUserFeedback({
    userId: session?.user?.id ?? null,
    email: session?.user?.email ?? null,
    category: body.category,
    message: body.message,
    pagePath: body.page_path ?? null,
    locale: body.locale ?? "vi",
  });

  return Response.json({ ok: true, stored: true, item });
}

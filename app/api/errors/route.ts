import { getServerSession } from "next-auth";
import { z } from "zod";

import { authOptions } from "@/lib/auth/nextauth-options";
import { recordAppError } from "@/lib/data/server/beta";
import { isDatabaseConfigured } from "@/lib/db";
import { hitRateLimit } from "@/lib/data/server/rate-limit";
import { hashRequestIp } from "@/lib/data/server/share";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const errorSchema = z
  .object({
    code: z.string().trim().min(1).max(80),
    message: z.string().trim().min(1).max(500),
    route: z.string().trim().max(200).optional(),
    meta: z
      .record(z.string(), z.unknown())
      .refine((m) => JSON.stringify(m).length <= 2000, "meta quá lớn")
      .optional(),
  })
  .strict();

export async function POST(request: Request) {
  let body: z.infer<typeof errorSchema>;
  try {
    body = errorSchema.parse(await request.json());
  } catch {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }

  if (!isDatabaseConfigured()) {
    return Response.json({ ok: true, stored: false });
  }

  const session = await getServerSession(authOptions).catch(() => null);
  // Chống làm đầy DB: 30 lỗi/giờ theo người dùng hoặc IP
  const rlKey = session?.user?.id ? `err:u:${session.user.id}` : `err:ip:${hashRequestIp(request)}`;
  if (!(await hitRateLimit(rlKey, 30, 3_600_000))) {
    return Response.json({ error: "rate_limited" }, { status: 429 });
  }
  const item = await recordAppError({
    source: "client",
    code: body.code,
    message: body.message,
    route: body.route ?? null,
    userId: session?.user?.id ?? null,
    meta: body.meta ?? {},
  });

  return Response.json({ ok: true, stored: Boolean(item), id: item?.id ?? null });
}

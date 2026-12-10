/**
 * Trạng thái hướng dẫn lần đầu 3 bước (P1 Phase 1.8 — M10).
 * - GET: trả `intro_completed_at`, `session_count`, `should_show`
 *   (`should_show = true` CHỈ khi `intro_completed_at === null` và người dùng chưa có buổi nào).
 * - POST `{ completed: boolean }`: lưu hoặc đặt lại `users.intro_completed_at` của chính người dùng trong phiên.
 * - Quyền: yêu cầu đăng nhập (401) và đã đồng ý điều khoản (403 TERMS_REQUIRED).
 */
import { eq, sql } from "drizzle-orm";
import { z } from "zod";

import { requireContext, routeHandler } from "@/lib/data/server/context";
import { getDb } from "@/lib/db";
import { sessions, users } from "@/lib/db/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = routeHandler(async () => {
  const ctx = await requireContext();
  const db = getDb();
  const [userRow] = await db
    .select({ introCompletedAt: users.introCompletedAt })
    .from(users)
    .where(eq(users.id, ctx.userId))
    .limit(1);
  const [countRow] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(sessions)
    .where(eq(sessions.userId, ctx.userId));

  const introCompletedAt = userRow?.introCompletedAt ? userRow.introCompletedAt.toISOString() : null;
  const sessionCount = countRow?.n ?? 0;
  // Người dùng cũ đã có >= 1 buổi thì không tự hiện hướng dẫn
  const shouldShow = introCompletedAt === null && sessionCount === 0;

  return Response.json(
    {
      intro_completed_at: introCompletedAt,
      session_count: sessionCount,
      should_show: shouldShow,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
});

const postSchema = z.object({ completed: z.boolean() }).strict();

export const POST = routeHandler(async (request: Request) => {
  const ctx = await requireContext();
  let body: z.infer<typeof postSchema>;
  try {
    body = postSchema.parse(await request.json());
  } catch {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }
  const db = getDb();
  const value = body.completed ? new Date() : null;
  await db
    .update(users)
    .set({ introCompletedAt: value, updatedAt: new Date() })
    .where(eq(users.id, ctx.userId));

  return Response.json(
    { intro_completed_at: value ? value.toISOString() : null },
    { headers: { "Cache-Control": "no-store" } },
  );
});

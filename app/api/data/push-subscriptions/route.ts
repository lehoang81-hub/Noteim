/**
 * P1 Phase 1.9 (M5) — Đăng ký / liệt kê / hủy đăng ký Web Push.
 * 401 chưa đăng nhập; 503 khi thiếu biến VAPID; 400 nếu endpoint ngoài danh sách trắng.
 */
import { z } from "zod";

import { requireContext, routeHandler } from "@/lib/data/server/context";
import {
  listPushSubscriptions,
  subscribePush,
  unsubscribeAllPush,
  unsubscribePushByEndpoint,
} from "@/lib/data/server/push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const subscribeSchema = z
  .object({
    endpoint: z.string().trim().min(1).max(2048),
    keys: z
      .object({
        p256dh: z.string().trim().min(16).max(256),
        auth: z.string().trim().min(8).max(128),
      })
      .strict(),
    user_agent: z.string().max(300).optional().nullable(),
  })
  .strict();

const deleteSchema = z
  .object({
    endpoint: z.string().trim().min(1).max(2048).optional(),
    all: z.boolean().optional(),
  })
  .strict()
  .refine((v) => v.all === true || Boolean(v.endpoint), {
    message: "Cần truyền endpoint hoặc all=true.",
  });

export const GET = routeHandler(async () => {
  const ctx = await requireContext();
  const result = await listPushSubscriptions(ctx);
  return Response.json(result);
});

export const POST = routeHandler(async (request: Request) => {
  const ctx = await requireContext();
  let body: z.infer<typeof subscribeSchema>;
  try {
    body = subscribeSchema.parse(await request.json());
  } catch {
    return Response.json(
      { error: "bad_request", message: "Thông tin đăng ký thông báo không hợp lệ." },
      { status: 400 },
    );
  }
  const result = await subscribePush(ctx, {
    endpoint: body.endpoint,
    p256dh: body.keys.p256dh,
    auth: body.keys.auth,
    user_agent: body.user_agent ?? request.headers.get("user-agent"),
  });
  return Response.json(result, { status: 201 });
});

export const DELETE = routeHandler(async (request: Request) => {
  const ctx = await requireContext();
  let body: z.infer<typeof deleteSchema>;
  try {
    body = deleteSchema.parse(await request.json());
  } catch {
    return Response.json(
      { error: "bad_request", message: "Yêu cầu hủy đăng ký không hợp lệ." },
      { status: 400 },
    );
  }
  if (body.all) {
    return Response.json(await unsubscribeAllPush(ctx));
  }
  return Response.json(await unsubscribePushByEndpoint(ctx, body.endpoint!));
});

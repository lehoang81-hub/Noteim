/**
 * P1 Phase 1.9 (M5) — Web Push thông báo khi buổi ghi âm xử lý xong hoặc lỗi.
 *
 * - Cấu hình qua VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:).
 *   Thiếu bất kỳ biến nào -> tắt hẳn tính năng (API trả 503 push_not_configured).
 * - Tối đa 5 thiết bị/người dùng (khóa hàng users FOR UPDATE chống đua).
 * - Chống SSRF bằng danh sách trắng host push chính thức LÚC LƯU và LÚC GỬI.
 * - Nội dung thông báo TRUNG TÍNH: KHÔNG đưa tiêu đề, tên người nói hay nội dung buổi.
 * - Gửi gặp 404/410 -> tự xóa dòng đăng ký; lỗi gửi không bao giờ làm hỏng xử lý buổi.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import * as webpush from "web-push";

import { getDb } from "@/lib/db";
import { pushSubscriptions, users } from "@/lib/db/schema";
import { isLocalPushAllowedForTests, validatePushEndpoint } from "@/lib/push/endpoint";

import { ApiError, type ServerContext } from "./context";

export const MAX_PUSH_DEVICES_PER_USER = 5;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type VapidConfig = {
  publicKey: string;
  privateKey: string;
  subject: string;
};

export function getVapidConfig(): VapidConfig | null {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim() ?? "";
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim() ?? "";
  const subject = process.env.VAPID_SUBJECT?.trim() ?? "";
  if (!publicKey || !privateKey || !subject) return null;
  if (!subject.startsWith("mailto:")) return null;
  return { publicKey, privateKey, subject };
}

export function requireVapidConfig(): VapidConfig {
  const cfg = getVapidConfig();
  if (!cfg) {
    throw new ApiError(503, "push_not_configured", "Thông báo đẩy chưa được cấu hình trên máy chủ.");
  }
  return cfg;
}

export type PublicPushSubscription = {
  id: string;
  endpoint: string;
  user_agent: string | null;
  created_at: string;
  last_success_at: string | null;
  failure_count: number;
};

function toPublic(row: typeof pushSubscriptions.$inferSelect): PublicPushSubscription {
  return {
    id: row.id,
    endpoint: row.endpoint,
    user_agent: row.userAgent ?? null,
    created_at: row.createdAt.toISOString(),
    last_success_at: row.lastSuccessAt ? row.lastSuccessAt.toISOString() : null,
    failure_count: row.failureCount,
  };
}

export async function listPushSubscriptions(ctx: ServerContext): Promise<{
  vapid_public_key: string;
  max_devices: number;
  subscriptions: PublicPushSubscription[];
}> {
  const cfg = requireVapidConfig();
  const db = getDb();
  const rows = await db
    .select()
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, ctx.userId))
    .orderBy(desc(pushSubscriptions.createdAt));
  return {
    vapid_public_key: cfg.publicKey,
    max_devices: MAX_PUSH_DEVICES_PER_USER,
    subscriptions: rows.map(toPublic),
  };
}

export async function subscribePush(
  ctx: ServerContext,
  input: {
    endpoint: string;
    p256dh: string;
    auth: string;
    user_agent?: string | null;
  },
): Promise<{ subscription: PublicPushSubscription }> {
  requireVapidConfig();

  const check = validatePushEndpoint(input.endpoint);
  if (!check.ok) {
    throw new ApiError(400, check.code, "Địa chỉ nhận thông báo không hợp lệ hoặc không được hỗ trợ.");
  }

  const cleanUa = input.user_agent ? input.user_agent.trim().slice(0, 200) || null : null;
  const db = getDb();

  const row = await db.transaction(async (tx) => {
    // Khóa hàng user để đảm bảo giới hạn 5 thiết bị nguyên tử khi gửi song song
    await tx.execute(sql`SELECT id FROM noteim.users WHERE id = ${ctx.userId} FOR UPDATE`);

    const existingByEndpoint = (
      await tx
        .select()
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.endpoint, check.url))
        .limit(1)
    )[0];

    if (existingByEndpoint) {
      if (existingByEndpoint.userId !== ctx.userId) {
        throw new ApiError(409, "endpoint_in_use", "Thiết bị này đang đăng ký cho tài khoản khác.");
      }
      const [updated] = await tx
        .update(pushSubscriptions)
        .set({
          p256dh: input.p256dh,
          auth: input.auth,
          userAgent: cleanUa,
          failureCount: 0,
        })
        .where(eq(pushSubscriptions.id, existingByEndpoint.id))
        .returning();
      return updated!;
    }

    const userRows = await tx
      .select({ id: pushSubscriptions.id })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, ctx.userId));

    if (userRows.length >= MAX_PUSH_DEVICES_PER_USER) {
      throw new ApiError(409, "push_limit_reached", "Đã đạt giới hạn tối đa 5 thiết bị nhận thông báo.");
    }

    const [created] = await tx
      .insert(pushSubscriptions)
      .values({
        userId: ctx.userId,
        endpoint: check.url,
        p256dh: input.p256dh,
        auth: input.auth,
        userAgent: cleanUa,
      })
      .returning();
    return created!;
  });

  // Giữ tham chiếu users để bundler không bỏ sót import schema
  void users;

  return { subscription: toPublic(row) };
}

export async function unsubscribePushByEndpoint(
  ctx: ServerContext,
  endpoint: string,
): Promise<{ ok: true; deleted: number }> {
  requireVapidConfig();
  const db = getDb();
  const deleted = await db
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.userId, ctx.userId), eq(pushSubscriptions.endpoint, endpoint.trim())))
    .returning({ id: pushSubscriptions.id });
  return { ok: true, deleted: deleted.length };
}

export async function unsubscribeAllPush(ctx: ServerContext): Promise<{ ok: true; deleted: number }> {
  requireVapidConfig();
  const db = getDb();
  const deleted = await db
    .delete(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, ctx.userId))
    .returning({ id: pushSubscriptions.id });
  return { ok: true, deleted: deleted.length };
}

export async function deletePushSubscriptionById(
  ctx: ServerContext,
  id: string,
): Promise<{ ok: true }> {
  requireVapidConfig();
  if (!UUID_RE.test(id)) {
    throw new ApiError(404, "not_found", "Không tìm thấy thiết bị nhận thông báo.");
  }
  const db = getDb();
  const existing = (
    await db
      .select({ id: pushSubscriptions.id, userId: pushSubscriptions.userId })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.id, id))
      .limit(1)
  )[0];
  if (!existing) {
    throw new ApiError(404, "not_found", "Không tìm thấy thiết bị nhận thông báo.");
  }
  if (existing.userId !== ctx.userId) {
    throw new ApiError(403, "forbidden", "Bạn không có quyền xóa đăng ký thông báo này.");
  }
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, id));
  return { ok: true };
}

/**
 * Gửi thông báo Web Push TRUNG TÍNH khi buổi xử lý xong ("done") hoặc lỗi ("failed").
 * Bọc try/catch hoàn toàn — KHÔNG BAO GIỜ ném lỗi làm hỏng luồng /process.
 * Không chứa tiêu đề buổi, tên người nói hay nội dung bản chữ.
 */
export async function notifySessionPush(
  userId: string,
  sessionId: string,
  outcome: "done" | "failed",
): Promise<void> {
  try {
    const cfg = getVapidConfig();
    if (!cfg) return;

    const db = getDb();
    const subs = await db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, userId));
    if (subs.length === 0) return;

    // Nội dung TRUNG TÍNH tuyệt đối (đi qua máy chủ push của Google/Apple/Mozilla)
    const payload = JSON.stringify({
      title: "Noteim",
      body:
        outcome === "done"
          ? "Buổi ghi âm đã xử lý xong"
          : "Buổi ghi âm xử lý lỗi, mở app để thử lại",
      url: `/s/${sessionId}`,
      outcome,
    });

    await Promise.all(
      subs.map(async (sub) => {
        // Kiểm tra SSRF LẦN NỮA LÚC GỬI
        const check = validatePushEndpoint(sub.endpoint);
        if (!check.ok) {
          console.warn(
            `[push] ${JSON.stringify({ event: "blocked_endpoint_on_send", id: sub.id, code: check.code })}`,
          );
          return;
        }
        try {
          const subscription = {
            endpoint: check.url,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          };
          const options = {
            vapidDetails: {
              subject: cfg.subject,
              publicKey: cfg.publicKey,
              privateKey: cfg.privateKey,
            },
            timeout: 8000,
            TTL: 3600,
          };
          if (isLocalPushAllowedForTests() && check.url.startsWith("http://")) {
            const details = webpush.generateRequestDetails(subscription, payload, options);
            const headers: Record<string, string> = {};
            for (const [k, v] of Object.entries(details.headers)) {
              if (v !== undefined) headers[k] = String(v);
            }
            const res = await fetch(details.endpoint, {
              method: details.method,
              headers,
              body: details.body ? new Uint8Array(details.body) : undefined,
              redirect: "manual",
              signal: AbortSignal.timeout(8000),
            });
            if (!res.ok) {
              throw Object.assign(new Error(`Push local HTTP ${res.status}`), {
                statusCode: res.status,
              });
            }
          } else {
            await webpush.sendNotification(subscription, payload, options);
          }
          await db
            .update(pushSubscriptions)
            .set({ lastSuccessAt: new Date(), failureCount: 0 })
            .where(eq(pushSubscriptions.id, sub.id));
        } catch (err) {
          const statusCode =
            typeof err === "object" && err !== null && "statusCode" in err
              ? Number((err as { statusCode?: unknown }).statusCode)
              : 0;
          if (statusCode === 404 || statusCode === 410) {
            await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id));
            console.log(
              `[push] ${JSON.stringify({ event: "deleted_gone_subscription", id: sub.id, statusCode })}`,
            );
          } else {
            await db
              .update(pushSubscriptions)
              .set({ failureCount: sql`${pushSubscriptions.failureCount} + 1` })
              .where(eq(pushSubscriptions.id, sub.id));
            console.warn(
              `[push] ${JSON.stringify({ event: "send_failed", id: sub.id, statusCode })}`,
            );
          }
        }
      }),
    );
  } catch (err) {
    console.warn(
      `[push] ${JSON.stringify({ event: "notify_error", sessionId, message: err instanceof Error ? err.message : "unknown" })}`,
    );
  }
}

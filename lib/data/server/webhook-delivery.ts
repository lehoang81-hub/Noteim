/**
 * Gửi Webhook ký HMAC-SHA256 + thử lại trong cron hằng ngày (P1 Phase 1.4 — B3..B6).
 *
 * Quy tắc:
 * - Chỉ gửi ý định ĐÃ XÁC NHẬN (`status = "confirmed"`).
 * - Payload chỉ gồm `{ delivery_id, intent_id, type, data, created_at }`; KHÔNG gửi bản chữ,
 *   tiêu đề buổi, tên người nói hay tọa độ (trừ `poi` khi chủ buổi bật `use_session_geo` và xác nhận).
 * - Kiểm SSRF LẦN NỮA ngay trước `fetch` (chống DNS rebinding); `redirect: "manual"` (3xx = lỗi);
 *   timeout 10 giây; chỉ đọc tối đa 4 KB phản hồi.
 * - Trần 30 lần gửi/giờ mỗi người dùng (`hitRateLimit`).
 * - Lỗi thì đặt `next_attempt_at` theo backoff; cron hằng ngày thử lại tối đa 5 lần rồi đặt `failed`.
 */
import { randomUUID } from "node:crypto";
import { and, asc, eq, isNotNull, lt, lte } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { integrations, intents, sessions, webhookDeliveries } from "@/lib/db/schema";
import type {
  SendIntentWebhookResult,
  TestWebhookResult,
  WebhookErrorCode,
} from "@/lib/integrations/types";
import type { PoiIntentData } from "@/lib/intents/types";

import { recordAuditLog } from "./audit";
import { ApiError, type ServerContext } from "./context";
import {
  decryptWebhookSecret,
  isIntegrationsConfigured,
  signWebhookPayload,
} from "./integration-crypto";
import {
  assertIntegrationsConfigured,
  getOwnedIntegrationRow,
  toDeliveryRecord,
} from "./integrations";
import { hitRateLimit } from "./rate-limit";
import { getOwnedSessionRow } from "./sessions";
import { PinnedRequestError, pinnedHttpsPost } from "./pinned-https";
import { isLocalWebhookTestAllowed, validateWebhookUrl } from "./ssrf";

export const MAX_WEBHOOK_ATTEMPTS = 5;
const WEBHOOK_USER_HOURLY_MAX = 30;
const WEBHOOK_USER_WINDOW_MS = 60 * 60 * 1000;
const WEBHOOK_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 4096;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const BACKOFF_MS = [
  15 * 60 * 1000, // sau lần 1: 15 phút
  60 * 60 * 1000, // sau lần 2: 1 giờ
  4 * 60 * 60 * 1000, // sau lần 3: 4 giờ
  12 * 60 * 60 * 1000, // sau lần 4: 12 giờ
];

function computeNextAttemptAt(attemptsDone: number, now = new Date()): Date {
  if (isLocalWebhookTestAllowed() && process.env.WEBHOOK_FAST_RETRY_FOR_TESTS === "1") {
    return new Date(now.getTime() - 1000);
  }
  const delay = BACKOFF_MS[Math.min(attemptsDone - 1, BACKOFF_MS.length - 1)] ?? BACKOFF_MS[BACKOFF_MS.length - 1];
  return new Date(now.getTime() + delay);
}

/** Đọc tối đa 4 KB phản hồi rồi đóng stream ngay để tránh tốn bộ nhớ. */
async function drainResponseBounded(res: Response): Promise<void> {
  if (!res.body) return;
  const reader = res.body.getReader();
  let total = 0;
  try {
    while (total < MAX_RESPONSE_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value?.byteLength ?? 0;
    }
  } catch {
    // bỏ qua lỗi đọc body
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export async function deliverSignedWebhook(opts: {
  url: string;
  secret: string;
  deliveryId: string;
  rawBody: string;
}): Promise<{ ok: boolean; statusCode: number | null; errorCode: WebhookErrorCode | null }> {
  // Kiểm SSRF LẦN NỮA ngay lúc gửi (chống DNS rebinding)
  const ssrf = await validateWebhookUrl(opts.url);
  if (!ssrf.ok) {
    return { ok: false, statusCode: null, errorCode: "webhook_ssrf_blocked" };
  }

  const timestampSec = Math.floor(Date.now() / 1000);
  const signature = signWebhookPayload(opts.secret, timestampSec, opts.rawBody);

  const headers = {
    "Content-Type": "application/json",
    "X-Noteim-Timestamp": String(timestampSec),
    "X-Noteim-Signature": signature,
    "X-Noteim-Delivery-Id": opts.deliveryId,
  };

  let status: number;
  try {
    if (ssrf.isLocalTestTarget) {
      // Chỉ khi khóa kép kiểm thử (WEBHOOK_ALLOW_LOCAL_FOR_TESTS=1 + AUTH_FAKE=1, ngoài production).
      const res = await fetch(ssrf.url.toString(), {
        method: "POST",
        redirect: "manual",
        headers,
        body: opts.rawBody,
        signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
      });
      await drainResponseBounded(res);
      status = res.status;
    } else {
      // Đường thật: kết nối bằng IP đã kiểm ngay trong socket (không phân giải DNS lần hai).
      ({ status } = await pinnedHttpsPost({
        url: ssrf.url,
        headers,
        body: opts.rawBody,
        timeoutMs: WEBHOOK_TIMEOUT_MS,
        maxBytes: MAX_RESPONSE_BYTES,
      }));
    }
  } catch (err) {
    if (err instanceof PinnedRequestError && err.kind === "ssrf_blocked") {
      return { ok: false, statusCode: null, errorCode: "webhook_ssrf_blocked" };
    }
    const isTimeout =
      (err instanceof PinnedRequestError && err.kind === "timeout") ||
      (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError"));
    return { ok: false, statusCode: null, errorCode: isTimeout ? "webhook_timeout" : "webhook_network_error" };
  }

  if (status >= 300 && status < 400) {
    return { ok: false, statusCode: status, errorCode: "webhook_redirect_blocked" };
  }
  if (status >= 200 && status < 300) {
    return { ok: true, statusCode: status, errorCode: null };
  }
  return { ok: false, statusCode: status, errorCode: "webhook_http_error" };
}

export function buildIntentWebhookPayload(opts: {
  deliveryId: string;
  intentId: string;
  type: string;
  data: Record<string, unknown>;
  createdAt: Date;
  sessionGeo: { lat: number; lng: number } | null;
}): string {
  const cleanData: Record<string, unknown> = { ...opts.data };
  if (opts.type === "poi") {
    const poi = cleanData as Partial<PoiIntentData>;
    if (poi.use_session_geo === true && opts.sessionGeo) {
      cleanData.session_geo = { lat: opts.sessionGeo.lat, lng: opts.sessionGeo.lng };
    }
  }
  return JSON.stringify({
    delivery_id: opts.deliveryId,
    intent_id: opts.intentId,
    type: opts.type,
    data: cleanData,
    created_at: opts.createdAt.toISOString(),
  });
}

export async function sendIntentToIntegration(
  ctx: ServerContext,
  sessionId: string,
  intentId: string,
  integrationId: string,
): Promise<SendIntentWebhookResult> {
  assertIntegrationsConfigured();
  const sessionRow = await getOwnedSessionRow(ctx, sessionId);
  const integration = await getOwnedIntegrationRow(ctx, integrationId);
  if (!integration.enabled) {
    throw new ApiError(400, "integration_disabled", "Tích hợp này đang tắt.");
  }
  if (!UUID_RE.test(intentId)) {
    throw new ApiError(404, "not_found", "Không tìm thấy ý định này.");
  }

  const db = getDb();
  const intentRow = (
    await db
      .select()
      .from(intents)
      .where(and(eq(intents.id, intentId), eq(intents.sessionId, sessionId), eq(intents.userId, ctx.userId)))
      .limit(1)
  )[0];
  if (!intentRow) {
    throw new ApiError(404, "not_found", "Không tìm thấy ý định này.");
  }
  if (intentRow.status !== "confirmed") {
    throw new ApiError(400, "intent_not_confirmed", "Chỉ gửi được ý định đã xác nhận.");
  }

  if (!(await hitRateLimit(`wh:u:${ctx.userId}`, WEBHOOK_USER_HOURLY_MAX, WEBHOOK_USER_WINDOW_MS))) {
    throw new ApiError(429, "webhook_rate_limited", "Bạn đã vượt quá giới hạn 30 lần gửi webhook mỗi giờ.");
  }

  let secret: string;
  try {
    secret = decryptWebhookSecret(integration.secretEncrypted);
  } catch {
    throw new ApiError(500, "webhook_decrypt_failed", "Không giải mã được bí mật ký webhook.");
  }

  const now = new Date();
  const [inserted] = await db
    .insert(webhookDeliveries)
    .values({
      integrationId: integration.id,
      intentId: intentRow.id,
      status: "pending",
      attempts: 0,
      createdAt: now,
    })
    .returning();

  const sessionGeo =
    sessionRow.geoLat !== null && sessionRow.geoLng !== null
      ? { lat: sessionRow.geoLat, lng: sessionRow.geoLng }
      : null;

  const rawBody = buildIntentWebhookPayload({
    deliveryId: inserted.id,
    intentId: intentRow.id,
    type: intentRow.type,
    data: (intentRow.data ?? {}) as Record<string, unknown>,
    createdAt: intentRow.createdAt,
    sessionGeo,
  });

  const outcome = await deliverSignedWebhook({
    url: integration.targetUrl,
    secret,
    deliveryId: inserted.id,
    rawBody,
  });

  const finishedAt = new Date();
  const nextStatus = outcome.ok ? "delivered" : "pending";
  const nextAttemptAt = outcome.ok ? null : computeNextAttemptAt(1, finishedAt);

  const [updated] = await db
    .update(webhookDeliveries)
    .set({
      status: nextStatus,
      attempts: 1,
      lastStatusCode: outcome.statusCode,
      lastErrorCode: outcome.errorCode,
      nextAttemptAt,
      deliveredAt: outcome.ok ? finishedAt : null,
    })
    .where(eq(webhookDeliveries.id, inserted.id))
    .returning();

  await db
    .update(integrations)
    .set({ lastUsedAt: finishedAt })
    .where(eq(integrations.id, integration.id));

  await recordAuditLog({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    action: outcome.ok ? "webhook_delivered" : "webhook_failed",
    targetType: "webhook_delivery",
    targetId: updated.id,
    meta: {
      integration_id: integration.id,
      intent_id: intentRow.id,
      status_code: outcome.statusCode,
      error_code: outcome.errorCode,
      attempts: 1,
    },
  });

  return { delivery: toDeliveryRecord(updated, integration.name) };
}

export async function sendTestWebhook(
  ctx: ServerContext,
  integrationId: string,
): Promise<TestWebhookResult> {
  assertIntegrationsConfigured();
  const integration = await getOwnedIntegrationRow(ctx, integrationId);

  if (!(await hitRateLimit(`wh:u:${ctx.userId}`, WEBHOOK_USER_HOURLY_MAX, WEBHOOK_USER_WINDOW_MS))) {
    throw new ApiError(429, "webhook_rate_limited", "Bạn đã vượt quá giới hạn 30 lần gửi webhook mỗi giờ.");
  }

  let secret: string;
  try {
    secret = decryptWebhookSecret(integration.secretEncrypted);
  } catch {
    throw new ApiError(500, "webhook_decrypt_failed", "Không giải mã được bí mật ký webhook.");
  }

  const deliveryId = randomUUID();
  const rawBody = JSON.stringify({
    delivery_id: deliveryId,
    type: "test",
    sample: true,
    data: { message: "Noteim webhook test" },
    created_at: new Date().toISOString(),
  });

  const outcome = await deliverSignedWebhook({
    url: integration.targetUrl,
    secret,
    deliveryId,
    rawBody,
  });

  if (outcome.ok) {
    const db = getDb();
    await db
      .update(integrations)
      .set({ lastUsedAt: new Date() })
      .where(eq(integrations.id, integration.id));
  }

  await recordAuditLog({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    action: outcome.ok ? "webhook_delivered" : "webhook_failed",
    targetType: "integration",
    targetId: integration.id,
    meta: { test: true, status_code: outcome.statusCode, error_code: outcome.errorCode },
  });

  return {
    delivered: outcome.ok,
    status_code: outcome.statusCode,
    error_code: outcome.errorCode,
  };
}

export type WebhookRetrySummary = {
  checked: number;
  delivered: number;
  rescheduled: number;
  failed: number;
  skippedNotConfigured?: boolean;
};

/**
 * Thử lại các webhook `pending` đến hạn trong cron hằng ngày (tối đa 5 lần rồi đặt `failed`).
 * Bọc lỗi từng dòng để không bao giờ chặn phần còn lại của cron.
 */
export async function retryDueWebhookDeliveries(opts?: {
  batchSize?: number;
  now?: Date;
}): Promise<WebhookRetrySummary> {
  if (!isIntegrationsConfigured()) {
    return { checked: 0, delivered: 0, rescheduled: 0, failed: 0, skippedNotConfigured: true };
  }

  const db = getDb();
  const now = opts?.now ?? new Date();
  const batchSize = Math.max(1, Math.min(100, opts?.batchSize ?? 50));

  const due = await db
    .select({
      delivery: webhookDeliveries,
      integration: integrations,
      intent: intents,
      sessionGeoLat: sessions.geoLat,
      sessionGeoLng: sessions.geoLng,
    })
    .from(webhookDeliveries)
    .innerJoin(integrations, eq(webhookDeliveries.integrationId, integrations.id))
    .innerJoin(intents, eq(webhookDeliveries.intentId, intents.id))
    .innerJoin(sessions, eq(intents.sessionId, sessions.id))
    .where(
      and(
        eq(webhookDeliveries.status, "pending"),
        isNotNull(webhookDeliveries.nextAttemptAt),
        lte(webhookDeliveries.nextAttemptAt, now),
        lt(webhookDeliveries.attempts, MAX_WEBHOOK_ATTEMPTS),
      ),
    )
    .orderBy(asc(webhookDeliveries.nextAttemptAt))
    .limit(batchSize);

  let delivered = 0;
  let rescheduled = 0;
  let failed = 0;

  for (const row of due) {
    try {
      const nextAttempts = row.delivery.attempts + 1;
      if (!row.integration.enabled || row.intent.status !== "confirmed") {
        await db
          .update(webhookDeliveries)
          .set({
            status: "failed",
            attempts: nextAttempts,
            lastErrorCode: "webhook_http_error",
            nextAttemptAt: null,
          })
          .where(eq(webhookDeliveries.id, row.delivery.id));
        failed += 1;
        continue;
      }

      let secret: string;
      try {
        secret = decryptWebhookSecret(row.integration.secretEncrypted);
      } catch {
        await db
          .update(webhookDeliveries)
          .set({
            status: "failed",
            attempts: nextAttempts,
            lastErrorCode: "webhook_decrypt_failed",
            nextAttemptAt: null,
          })
          .where(eq(webhookDeliveries.id, row.delivery.id));
        failed += 1;
        continue;
      }

      const sessionGeo =
        row.sessionGeoLat !== null && row.sessionGeoLng !== null
          ? { lat: row.sessionGeoLat, lng: row.sessionGeoLng }
          : null;

      const rawBody = buildIntentWebhookPayload({
        deliveryId: row.delivery.id,
        intentId: row.intent.id,
        type: row.intent.type,
        data: (row.intent.data ?? {}) as Record<string, unknown>,
        createdAt: row.intent.createdAt,
        sessionGeo,
      });

      const outcome = await deliverSignedWebhook({
        url: row.integration.targetUrl,
        secret,
        deliveryId: row.delivery.id,
        rawBody,
      });

      const finishedAt = new Date();
      if (outcome.ok) {
        await db
          .update(webhookDeliveries)
          .set({
            status: "delivered",
            attempts: nextAttempts,
            lastStatusCode: outcome.statusCode,
            lastErrorCode: null,
            nextAttemptAt: null,
            deliveredAt: finishedAt,
          })
          .where(eq(webhookDeliveries.id, row.delivery.id));
        await db
          .update(integrations)
          .set({ lastUsedAt: finishedAt })
          .where(eq(integrations.id, row.integration.id));
        await recordAuditLog({
          workspaceId: null,
          actorUserId: row.integration.userId,
          action: "webhook_delivered",
          targetType: "webhook_delivery",
          targetId: row.delivery.id,
          meta: { retry: true, attempts: nextAttempts, status_code: outcome.statusCode },
        });
        delivered += 1;
      } else {
        const exhausted = nextAttempts >= MAX_WEBHOOK_ATTEMPTS;
        await db
          .update(webhookDeliveries)
          .set({
            status: exhausted ? "failed" : "pending",
            attempts: nextAttempts,
            lastStatusCode: outcome.statusCode,
            lastErrorCode: outcome.errorCode,
            nextAttemptAt: exhausted ? null : computeNextAttemptAt(nextAttempts, finishedAt),
          })
          .where(eq(webhookDeliveries.id, row.delivery.id));
        await recordAuditLog({
          workspaceId: null,
          actorUserId: row.integration.userId,
          action: "webhook_failed",
          targetType: "webhook_delivery",
          targetId: row.delivery.id,
          meta: {
            retry: true,
            attempts: nextAttempts,
            exhausted,
            status_code: outcome.statusCode,
            error_code: outcome.errorCode,
          },
        });
        if (exhausted) failed += 1;
        else rescheduled += 1;
      }
    } catch (err) {
      failed += 1;
      console.error("[webhook-retry] lỗi xử lý dòng", row.delivery.id, err instanceof Error ? err.message : err);
    }
  }

  return { checked: due.length, delivered, rescheduled, failed };
}

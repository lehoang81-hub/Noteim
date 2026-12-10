/**
 * Dịch vụ máy chủ cho Tích hợp Webhook (`noteim.integrations` — P1 Phase 1.4).
 *
 * Quy tắc:
 * - Thiếu `INTEGRATION_ENC_KEY` -> mọi API trả `503 integrations_not_configured` (KHÔNG chạy với khóa mặc định).
 * - Tối đa 5 tích hợp mỗi người dùng (`MAX_INTEGRATIONS_PER_USER = 5`).
 * - URL kiểm chống SSRF (`validateWebhookUrl`) ngay lúc tạo và lúc sửa.
 * - Bí mật ký 32 byte chỉ trả duy nhất 1 lần lúc tạo; DB lưu bản mã hóa AES-256-GCM + băm + 4 ký tự cuối.
 * - Chỉ chủ tích hợp đọc/sửa/xóa được (`401`/`403`/`404`).
 * - Ghi `audit_log` (`integration_created`, `integration_deleted`).
 */
import { desc, eq, inArray, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { integrations, webhookDeliveries, type IntegrationRow, type WebhookDeliveryRow } from "@/lib/db/schema";
import type {
  CreateIntegrationResult,
  IntegrationRecord,
  IntegrationsListResult,
  WebhookDeliveryRecord,
} from "@/lib/integrations/types";

import { recordAuditLog } from "./audit";
import { ApiError, type ServerContext } from "./context";
import {
  encryptWebhookSecret,
  generateWebhookSecret,
  hashWebhookSecret,
  isIntegrationsConfigured,
  webhookSecretHint,
} from "./integration-crypto";
import { validateWebhookUrl } from "./ssrf";

export const MAX_INTEGRATIONS_PER_USER = 5;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assertIntegrationsConfigured(): void {
  if (!isIntegrationsConfigured()) {
    throw new ApiError(
      503,
      "integrations_not_configured",
      "Tính năng tích hợp webhook chưa được cấu hình khóa mã hóa trên máy chủ.",
    );
  }
}

export function toIntegrationRecord(row: IntegrationRow): IntegrationRecord {
  return {
    id: row.id,
    name: row.name,
    kind: "webhook",
    target_url: row.targetUrl,
    secret_hint: row.secretHint,
    enabled: row.enabled,
    created_at: row.createdAt.toISOString(),
    last_used_at: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
  };
}

export function toDeliveryRecord(row: WebhookDeliveryRow, integrationName?: string): WebhookDeliveryRecord {
  return {
    id: row.id,
    integration_id: row.integrationId,
    integration_name: integrationName,
    intent_id: row.intentId,
    status: row.status as WebhookDeliveryRecord["status"],
    attempts: row.attempts,
    last_status_code: row.lastStatusCode ?? null,
    last_error_code: row.lastErrorCode ?? null,
    next_attempt_at: row.nextAttemptAt ? row.nextAttemptAt.toISOString() : null,
    created_at: row.createdAt.toISOString(),
    delivered_at: row.deliveredAt ? row.deliveredAt.toISOString() : null,
  };
}

export async function getOwnedIntegrationRow(ctx: ServerContext, id: string): Promise<IntegrationRow> {
  if (!UUID_RE.test(id)) {
    throw new ApiError(404, "not_found", "Không tìm thấy tích hợp này.");
  }
  const db = getDb();
  const row = (await db.select().from(integrations).where(eq(integrations.id, id)).limit(1))[0];
  if (!row) throw new ApiError(404, "not_found", "Không tìm thấy tích hợp này.");
  if (row.userId !== ctx.userId) throw new ApiError(403, "forbidden", "Không có quyền truy cập tích hợp này.");
  return row;
}

export async function listIntegrations(ctx: ServerContext): Promise<IntegrationsListResult> {
  assertIntegrationsConfigured();
  const db = getDb();
  const rows = await db
    .select()
    .from(integrations)
    .where(eq(integrations.userId, ctx.userId))
    .orderBy(desc(integrations.createdAt));

  const nameById = new Map(rows.map((r) => [r.id, r.name]));
  const ids = rows.map((r) => r.id);
  const deliveryRows = ids.length
    ? await db
        .select()
        .from(webhookDeliveries)
        .where(inArray(webhookDeliveries.integrationId, ids))
        .orderBy(desc(webhookDeliveries.createdAt))
        .limit(20)
    : [];

  return {
    integrations: rows.map(toIntegrationRecord),
    deliveries: deliveryRows.map((d) => toDeliveryRecord(d, nameById.get(d.integrationId))),
  };
}

export async function createIntegration(
  ctx: ServerContext,
  input: { name: string; target_url: string },
): Promise<CreateIntegrationResult> {
  assertIntegrationsConfigured();

  // Kiểm SSRF (kể cả DNS lookup) TRƯỚC khi mở transaction để không giữ khóa hàng lúc chờ mạng.
  const ssrf = await validateWebhookUrl(input.target_url);
  if (!ssrf.ok) {
    throw new ApiError(400, ssrf.code, "Địa chỉ webhook không hợp lệ hoặc bị chặn bởi chính sách bảo mật.");
  }

  const db = getDb();
  const secret = generateWebhookSecret();
  const created = await db.transaction(async (tx) => {
    // P1.8 A2: khóa hàng người dùng (FOR UPDATE) để các request tạo tích hợp song song
    // xếp hàng nguyên tử, không bao giờ vượt trần MAX_INTEGRATIONS_PER_USER (5).
    await tx.execute(sql`SELECT id FROM noteim.users WHERE id = ${ctx.userId}::uuid FOR UPDATE`);

    const existing = await tx
      .select({ id: integrations.id })
      .from(integrations)
      .where(eq(integrations.userId, ctx.userId));
    if (existing.length >= MAX_INTEGRATIONS_PER_USER) {
      throw new ApiError(
        400,
        "integration_limit_reached",
        `Mỗi tài khoản chỉ tạo tối đa ${MAX_INTEGRATIONS_PER_USER} tích hợp webhook.`,
      );
    }

    const [row] = await tx
      .insert(integrations)
      .values({
        userId: ctx.userId,
        name: input.name.trim().slice(0, 80),
        kind: "webhook",
        targetUrl: ssrf.url.toString(),
        secretHash: hashWebhookSecret(secret),
        secretEncrypted: encryptWebhookSecret(secret),
        secretHint: webhookSecretHint(secret),
        enabled: true,
        createdAt: new Date(),
      })
      .returning();
    return row;
  });

  await recordAuditLog({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    action: "integration_created",
    targetType: "integration",
    targetId: created.id,
    meta: { kind: "webhook" },
  });

  return {
    integration: toIntegrationRecord(created),
    secret,
  };
}

export async function updateIntegration(
  ctx: ServerContext,
  id: string,
  patch: { name?: string; target_url?: string; enabled?: boolean },
): Promise<IntegrationRecord> {
  assertIntegrationsConfigured();
  const existing = await getOwnedIntegrationRow(ctx, id);

  let nextUrl = existing.targetUrl;
  if (patch.target_url !== undefined) {
    const ssrf = await validateWebhookUrl(patch.target_url);
    if (!ssrf.ok) {
      throw new ApiError(400, ssrf.code, "Địa chỉ webhook không hợp lệ hoặc bị chặn bởi chính sách bảo mật.");
    }
    nextUrl = ssrf.url.toString();
  }

  const db = getDb();
  const [updated] = await db
    .update(integrations)
    .set({
      name: patch.name !== undefined ? patch.name.trim().slice(0, 80) : existing.name,
      targetUrl: nextUrl,
      enabled: patch.enabled !== undefined ? patch.enabled : existing.enabled,
    })
    .where(eq(integrations.id, existing.id))
    .returning();

  return toIntegrationRecord(updated);
}

export async function deleteIntegration(ctx: ServerContext, id: string): Promise<void> {
  assertIntegrationsConfigured();
  const existing = await getOwnedIntegrationRow(ctx, id);
  const db = getDb();
  await db.delete(integrations).where(eq(integrations.id, existing.id));

  await recordAuditLog({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    action: "integration_deleted",
    targetType: "integration",
    targetId: existing.id,
    meta: { kind: existing.kind },
  });
}

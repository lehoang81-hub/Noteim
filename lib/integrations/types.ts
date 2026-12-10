/*
 * P1 Phase 1.4 — Kiểu dữ liệu dùng chung cho Tích hợp Webhook & Deep link `/r`.
 */

export type IntegrationKind = "webhook";

export type WebhookDeliveryStatus = "pending" | "delivered" | "failed";

/** Mã lỗi cố định trả về client cho webhook (không bao giờ lộ thông điệp nội bộ). */
export const WEBHOOK_ERROR_CODES = [
  "webhook_http_error",
  "webhook_redirect_blocked",
  "webhook_timeout",
  "webhook_network_error",
  "webhook_ssrf_blocked",
  "webhook_decrypt_failed",
] as const;
export type WebhookErrorCode = (typeof WEBHOOK_ERROR_CODES)[number];

export type IntegrationRecord = {
  id: string;
  name: string;
  kind: IntegrationKind;
  target_url: string;
  secret_hint: string;
  enabled: boolean;
  created_at: string;
  last_used_at: string | null;
};

export type WebhookDeliveryRecord = {
  id: string;
  integration_id: string;
  integration_name?: string;
  intent_id: string;
  status: WebhookDeliveryStatus;
  attempts: number;
  last_status_code: number | null;
  last_error_code: string | null;
  next_attempt_at: string | null;
  created_at: string;
  delivered_at: string | null;
};

export type IntegrationsListResult = {
  integrations: IntegrationRecord[];
  deliveries: WebhookDeliveryRecord[];
};

export type CreateIntegrationResult = {
  integration: IntegrationRecord;
  /** Bí mật ký 32 byte — CHỈ trả duy nhất một lần lúc tạo. */
  secret: string;
};

export type TestWebhookResult = {
  delivered: boolean;
  status_code: number | null;
  error_code: string | null;
};

export type SendIntentWebhookResult = {
  delivery: WebhookDeliveryRecord;
};

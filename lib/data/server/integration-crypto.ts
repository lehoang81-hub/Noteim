/**
 * Mã hóa bí mật ký webhook (AES-256-GCM) và ký HMAC-SHA256 (P1 Phase 1.4 — B2 & B3).
 *
 * Quy tắc bảo mật:
 * - Khóa mã hóa đọc từ biến môi trường `INTEGRATION_ENC_KEY` (32 byte dạng 64 hex hoặc base64).
 * - TUYỆT ĐỐI KHÔNG dùng khóa mặc định: nếu thiếu hoặc sai độ dài, `isIntegrationsConfigured()`
 *   trả `false`, mọi API tích hợp trả `503 integrations_not_configured` và UI ẩn tính năng.
 * - Bí mật ký sinh ngẫu nhiên 32 byte (`whsec_<64 hex>`), chỉ trả 1 lần lúc tạo; DB chỉ lưu
 *   `secret_hash` (SHA-256), `secret_encrypted` (AES-256-GCM) và `secret_hint` (4 ký tự cuối).
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const AES_ALGO = "aes-256-gcm";
const IV_BYTES = 12;

export function getIntegrationEncKey(): Buffer | null {
  const raw = process.env.INTEGRATION_ENC_KEY?.trim();
  if (!raw) return null;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, "hex");
  }
  try {
    const buf = Buffer.from(raw, "base64");
    if (buf.length === 32) return buf;
  } catch {
    return null;
  }
  return null;
}

export function isIntegrationsConfigured(): boolean {
  return getIntegrationEncKey() !== null;
}

export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(32).toString("hex")}`;
}

export function hashWebhookSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

export function webhookSecretHint(secret: string): string {
  return secret.slice(-4);
}

export function encryptWebhookSecret(secret: string): string {
  const key = getIntegrationEncKey();
  if (!key) throw new Error("integrations_not_configured");
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(AES_ALGO, key, iv);
  const ct = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("hex")}:${tag.toString("hex")}:${ct.toString("hex")}`;
}

export function decryptWebhookSecret(payload: string): string {
  const key = getIntegrationEncKey();
  if (!key) throw new Error("integrations_not_configured");
  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("webhook_decrypt_failed");
  }
  const iv = Buffer.from(parts[1], "hex");
  const tag = Buffer.from(parts[2], "hex");
  const ct = Buffer.from(parts[3], "hex");
  const decipher = createDecipheriv(AES_ALGO, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
}

/**
 * Chữ ký webhook Noteim:
 * `X-Noteim-Signature = hex(HMAC-SHA256(secret, `${timestampSec}.${rawBody}`))`
 */
export function signWebhookPayload(secret: string, timestampSec: number | string, rawBody: string): string {
  return createHmac("sha256", secret).update(`${timestampSec}.${rawBody}`).digest("hex");
}

/** Hàm kiểm chữ ký + chống phát lại (dùng cho test đối chiếu với docs/WEBHOOK.md). */
export function verifyWebhookSignature(opts: {
  secret: string;
  timestampHeader: string;
  signatureHeader: string;
  rawBody: string;
  nowSec?: number;
  maxSkewSec?: number;
}): { ok: boolean; reason?: "invalid_timestamp" | "timestamp_expired" | "invalid_signature" } {
  const ts = Number(opts.timestampHeader);
  if (!Number.isInteger(ts) || ts <= 0) {
    return { ok: false, reason: "invalid_timestamp" };
  }
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const maxSkew = opts.maxSkewSec ?? 300; // 5 phút
  if (Math.abs(nowSec - ts) > maxSkew) {
    return { ok: false, reason: "timestamp_expired" };
  }
  const expected = signWebhookPayload(opts.secret, ts, opts.rawBody);
  const sigBuf = Buffer.from(opts.signatureHeader.trim(), "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    return { ok: false, reason: "invalid_signature" };
  }
  return { ok: true };
}

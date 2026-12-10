/**
 * Mã hóa / giải mã AES-256-GCM + nén gzip + SHA-256 cho sao lưu hằng ngày (P1 Phase 1.8 M8).
 *
 * Luật cứng:
 * - Chỉ đọc `BACKUP_ENC_KEY` (KHÔNG dùng lại `INTEGRATION_ENC_KEY`, KHÔNG có khóa mặc định).
 * - Khóa hợp lệ là đúng 32 byte (64 ký tự hex hoặc chuỗi base64 giải mã ra 32 byte).
 * - Định dạng nhị phân: magic `"NIMB1"` (5 byte) + IV (12 byte) + GCM authTag (16 byte) + ciphertext.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";

export const BACKUP_MAGIC = Buffer.from("NIMB1", "ascii");
const IV_LEN = 12;
const TAG_LEN = 16;

export type BackupManifestTable = {
  table: string;
  file: string;
  rows: number;
  sha256: string;
  ciphertext_sha256: string;
};

export type BackupManifest = {
  version: 1;
  date: string;
  created_at: string;
  status: "completed" | "partial";
  migration_count: number;
  latest_migration_hash: string | null;
  skipped_tables: string[];
  total_rows: number;
  tables: BackupManifestTable[];
};

export function parseBackupKey(raw?: string): Buffer | null {
  const value = (raw ?? process.env.BACKUP_ENC_KEY ?? "").trim();
  if (!value) return null;
  if (/^[0-9a-fA-F]{64}$/.test(value)) {
    return Buffer.from(value, "hex");
  }
  try {
    const decoded = Buffer.from(value, "base64");
    if (decoded.length === 32) return decoded;
  } catch {
    return null;
  }
  return null;
}

export function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

export function encryptBackupBuffer(plain: Buffer, key: Buffer): Buffer {
  if (key.length !== 32) {
    throw new Error("backup_key_invalid_length");
  }
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([BACKUP_MAGIC, iv, tag, enc]);
}

export function decryptBackupBuffer(payload: Buffer, key: Buffer): Buffer {
  if (key.length !== 32) {
    throw new Error("backup_key_invalid_length");
  }
  const minLen = BACKUP_MAGIC.length + IV_LEN + TAG_LEN;
  if (payload.length < minLen || !payload.subarray(0, BACKUP_MAGIC.length).equals(BACKUP_MAGIC)) {
    throw new Error("backup_payload_invalid_header");
  }
  const ivStart = BACKUP_MAGIC.length;
  const tagStart = ivStart + IV_LEN;
  const dataStart = tagStart + TAG_LEN;
  const iv = payload.subarray(ivStart, tagStart);
  const tag = payload.subarray(tagStart, dataStart);
  const ciphertext = payload.subarray(dataStart);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function compressJsonLines(lines: string[]): Buffer {
  const joined = lines.length > 0 ? `${lines.join("\n")}\n` : "";
  return gzipSync(Buffer.from(joined, "utf8"), { level: 6 });
}

export function decompressJsonLines(gz: Buffer): Array<Record<string, unknown>> {
  const text = gunzipSync(gz).toString("utf8");
  if (!text.trim()) return [];
  return text
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

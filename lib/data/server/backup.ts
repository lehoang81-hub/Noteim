/**
 * Sao lưu logic hằng ngày cho schema `noteim` (P1 Phase 1.8 — M8).
 *
 * - Chạy trong cron hằng ngày sẵn có (`/api/cron/audio-expiry`, bọc `try/catch` riêng).
 * - Đọc lần lượt mọi bảng trong schema `noteim` theo lô 1000 dòng (khóa chính tăng dần),
 *   bỏ qua `share_rate_limits` và `app_errors` cũ hơn 30 ngày; KHÔNG sao lưu file âm thanh.
 * - Nén gzip JSON Lines và mã hóa AES-256-GCM bằng khóa riêng `BACKUP_ENC_KEY`
 *   (KHÔNG dùng lại `INTEGRATION_ENC_KEY`).
 * - Lưu lên bucket R2 riêng (`BACKUP_R2_BUCKET`) tại `backups/YYYY-MM-DD/`, giữ 14 bản gần nhất.
 * - Sắp hết thời gian chạy (`budgetMs`) thì dừng sạch, ghi manifest `"partial"`, ghi `audit_log`
 *   `backup_completed` hoặc `backup_partial` kèm số dòng/số bảng (không kèm nội dung).
 * - Thiếu `BACKUP_ENC_KEY` hoặc `BACKUP_R2_BUCKET` -> bỏ qua, ghi `app_errors`, không chặn cron.
 */
import fs from "node:fs/promises";
import path from "node:path";

import {
  DeleteObjectsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { desc, inArray, sql } from "drizzle-orm";

import {
  compressJsonLines,
  encryptBackupBuffer,
  parseBackupKey,
  sha256Hex,
  type BackupManifest,
  type BackupManifestTable,
} from "@/lib/backup/crypto";
import { getDb } from "@/lib/db";
import { appErrors, auditLog } from "@/lib/db/schema";

import { recordAuditLog } from "./audit";
import { recordAppError } from "./beta";

export const BACKUP_BATCH_SIZE = 1000;
export const BACKUP_RETENTION_DAYS = 14;
export const BACKUP_DEFAULT_BUDGET_MS = 45_000;
const SKIPPED_TABLES = new Set([
  "share_rate_limits",
  "__drizzle_migrations",
  "mcp_clients",
  "mcp_auth_codes",
  "mcp_tokens",
]);
const SAFE_IDENT_RE = /^[a-z_][a-z0-9_]*$/;

export type BackupRunResult =
  | { skipped: true; reason: string }
  | {
      skipped: false;
      date: string;
      status: "completed" | "partial";
      tableCount: number;
      totalRows: number;
      prunedDays: number;
    };

export type LatestBackupStatus = {
  date: string;
  status: "completed" | "partial";
  table_count: number;
  total_rows: number;
  at: string;
};

/* ---------- Kho lưu trữ sao lưu (R2 riêng hoặc giả lập cho test) ---------- */

type BackupStorage = {
  put: (key: string, body: Buffer) => Promise<void>;
  listKeys: (prefix: string) => Promise<string[]>;
  deleteKeys: (keys: string[]) => Promise<void>;
};

const fakeBackupMemory = new Map<string, Buffer>();

export function getFakeBackupStore(): Map<string, Buffer> {
  return fakeBackupMemory;
}

export { classifyBackupError, type BackupFailureKind } from "@/lib/backup/classify";
import { type BackupFailureKind } from "@/lib/backup/classify";

/** Chỉ cho test: giả lập R2 từ chối khi ghi. Khóa kép: R2_FAKE + AUTH_FAKE + không phải production. */
function fakeBackupFailure(): Error | null {
  const mode = process.env.BACKUP_FAKE_FAIL?.trim();
  if (!mode || process.env.R2_FAKE !== "1" || process.env.AUTH_FAKE !== "1" || process.env.VERCEL_ENV === "production") {
    return null;
  }
  const err = new Error(mode === "access_denied" ? "Access Denied" : "Simulated backup failure");
  err.name = mode === "access_denied" ? "AccessDenied" : "Error";
  return err;
}

function resolveBackupStorage(): { storage: BackupStorage; mode: "fake" | "real" } | null {
  if (process.env.R2_FAKE === "1" && process.env.VERCEL_ENV !== "production") {
    const fakeDir = process.env.BACKUP_FAKE_DIR?.trim();
    if (fakeDir) {
      return {
        mode: "fake",
        storage: {
          async put(key, body) {
            const injected = fakeBackupFailure();
            if (injected) throw injected;
            const full = path.join(fakeDir, key);
            await fs.mkdir(path.dirname(full), { recursive: true });
            await fs.writeFile(full, body);
          },
          async listKeys(prefix) {
            const out: string[] = [];
            async function walk(dir: string) {
              let entries;
              try {
                entries = await fs.readdir(dir, { withFileTypes: true });
              } catch {
                return;
              }
              for (const ent of entries) {
                const full = path.join(dir, ent.name);
                if (ent.isDirectory()) {
                  await walk(full);
                } else {
                  const rel = path.relative(fakeDir!, full).split(path.sep).join("/");
                  if (rel.startsWith(prefix)) out.push(rel);
                }
              }
            }
            await walk(fakeDir);
            return out.sort();
          },
          async deleteKeys(keys) {
            for (const key of keys) {
              const full = path.join(fakeDir, key);
              await fs.rm(full, { force: true }).catch(() => undefined);
            }
          },
        },
      };
    }

    return {
      mode: "fake",
      storage: {
        async put(key, body) {
          fakeBackupMemory.set(key, body);
        },
        async listKeys(prefix) {
          return Array.from(fakeBackupMemory.keys())
            .filter((k) => k.startsWith(prefix))
            .sort();
        },
        async deleteKeys(keys) {
          for (const k of keys) fakeBackupMemory.delete(k);
        },
      },
    };
  }

  const bucket = process.env.BACKUP_R2_BUCKET?.trim();
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  if (!bucket || !accountId || !accessKeyId || !secretAccessKey) return null;

  const client = new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
  });

  return {
    mode: "real",
    storage: {
      async put(key, body) {
        await client.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: body,
            ContentType: "application/octet-stream",
          }),
        );
      },
      async listKeys(prefix) {
        const keys: string[] = [];
        let token: string | undefined;
        do {
          const resp = await client.send(
            new ListObjectsV2Command({
              Bucket: bucket,
              Prefix: prefix,
              ContinuationToken: token,
            }),
          );
          for (const obj of resp.Contents ?? []) {
            if (obj.Key) keys.push(obj.Key);
          }
          token = resp.IsTruncated ? resp.NextContinuationToken : undefined;
        } while (token);
        return keys.sort();
      },
      async deleteKeys(keys) {
        for (let i = 0; i < keys.length; i += 500) {
          const chunk = keys.slice(i, i + 500);
          if (chunk.length === 0) continue;
          await client.send(
            new DeleteObjectsCommand({
              Bucket: bucket,
              Delete: { Objects: chunk.map((Key) => ({ Key })), Quiet: true },
            }),
          );
        }
      },
    },
  };
}

function todayDateUtc(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function quoteIdent(ident: string): string {
  if (!SAFE_IDENT_RE.test(ident)) {
    throw new Error(`unsafe_sql_identifier:${ident}`);
  }
  return `"${ident}"`;
}

async function listSchemaTables(): Promise<string[]> {
  const db = getDb();
  const res = await db.execute(sql`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'noteim'
      AND table_type = 'BASE TABLE'
    ORDER BY table_name ASC
  `);
  const rows = (res as unknown as { rows?: Array<{ table_name: string }> }).rows ?? (res as unknown as Array<{ table_name: string }>);
  return rows
    .map((r) => String(r.table_name))
    .filter((name) => SAFE_IDENT_RE.test(name) && !SKIPPED_TABLES.has(name));
}

async function getPrimaryKeyColumns(tableName: string): Promise<string[]> {
  const db = getDb();
  const res = await db.execute(sql`
    SELECT kcu.column_name
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu
      ON tc.constraint_name = kcu.constraint_name
      AND tc.table_schema = kcu.table_schema
    WHERE tc.table_schema = 'noteim'
      AND tc.table_name = ${tableName}
      AND tc.constraint_type = 'PRIMARY KEY'
    ORDER BY kcu.ordinal_position ASC
  `);
  const rows = (res as unknown as { rows?: Array<{ column_name: string }> }).rows ?? (res as unknown as Array<{ column_name: string }>);
  return rows.map((r) => String(r.column_name)).filter((c) => SAFE_IDENT_RE.test(c));
}

async function getMigrationInfo(): Promise<{ count: number; latestHash: string | null }> {
  const db = getDb();
  try {
    const res = await db.execute(sql`
      SELECT "hash" FROM "noteim"."__drizzle_migrations" ORDER BY "id" DESC
    `);
    const rows = (res as unknown as { rows?: Array<{ hash: string }> }).rows ?? (res as unknown as Array<{ hash: string }>);
    return {
      count: rows.length,
      latestHash: rows[0]?.hash ? String(rows[0].hash) : null,
    };
  } catch {
    return { count: 0, latestHash: null };
  }
}

async function pruneOldBackupDays(storage: BackupStorage, keepDays: number): Promise<number> {
  const keys = await storage.listKeys("backups/");
  const byDate = new Map<string, string[]>();
  for (const key of keys) {
    const m = /^backups\/(\d{4}-\d{2}-\d{2})\//.exec(key);
    if (!m) continue;
    const date = m[1]!;
    const arr = byDate.get(date) ?? [];
    arr.push(key);
    byDate.set(date, arr);
  }
  const dates = Array.from(byDate.keys()).sort(); // cũ -> mới
  if (dates.length <= keepDays) return 0;
  const toDeleteDates = dates.slice(0, dates.length - keepDays);
  const toDeleteKeys: string[] = [];
  for (const d of toDeleteDates) {
    toDeleteKeys.push(...(byDate.get(d) ?? []));
  }
  await storage.deleteKeys(toDeleteKeys);
  return toDeleteDates.length;
}

export async function runDailyBackup(options?: {
  now?: Date;
  budgetMs?: number;
  retentionDays?: number;
}): Promise<BackupRunResult> {
  const now = options?.now ?? new Date();
  const budgetMs = options?.budgetMs ?? BACKUP_DEFAULT_BUDGET_MS;
  const retentionDays = options?.retentionDays ?? BACKUP_RETENTION_DAYS;
  const startedAt = Date.now();

  const key = parseBackupKey();
  if (!key) {
    await recordAppError({
      source: "server",
      route: "/api/cron/audio-expiry",
      code: "backup_not_configured",
      message: "Thiếu hoặc sai định dạng BACKUP_ENC_KEY (cần 32 byte); bỏ qua sao lưu hằng ngày.",
      meta: { missing: "BACKUP_ENC_KEY" },
    }).catch(() => undefined);
    return { skipped: true, reason: "missing_backup_enc_key" };
  }

  const resolved = resolveBackupStorage();
  if (!resolved) {
    await recordAppError({
      source: "server",
      route: "/api/cron/audio-expiry",
      code: "backup_not_configured",
      message: "Thiếu cấu hình BACKUP_R2_BUCKET hoặc R2; bỏ qua sao lưu hằng ngày.",
      meta: { missing: "BACKUP_R2_BUCKET" },
    }).catch(() => undefined);
    return { skipped: true, reason: "missing_backup_r2_bucket" };
  }

  const { storage } = resolved;
  const dateStr = todayDateUtc(now);
  const prefix = `backups/${dateStr}`;
  const db = getDb();

  const tables = await listSchemaTables();
  const migrationInfo = await getMigrationInfo();

  const manifestTables: BackupManifestTable[] = [];
  let totalRows = 0;
  let partial = false;

  for (const table of tables) {
    if (Date.now() - startedAt >= budgetMs) {
      partial = true;
      break;
    }

    const pkCols = await getPrimaryKeyColumns(table);
    const orderBy =
      pkCols.length > 0
        ? pkCols.map((c) => `${quoteIdent(c)} ASC`).join(", ")
        : "1";
    const whereClause =
      table === "app_errors"
        ? `WHERE "created_at" >= (now() - interval '30 days')`
        : "";

    const lines: string[] = [];
    let offset = 0;

    while (true) {
      if (Date.now() - startedAt >= budgetMs) {
        partial = true;
        break;
      }
      const query = sql.raw(
        `SELECT * FROM "noteim".${quoteIdent(table)} ${whereClause} ORDER BY ${orderBy} LIMIT ${BACKUP_BATCH_SIZE} OFFSET ${offset}`,
      );
      const res = await db.execute(query);
      const batch =
        (res as unknown as { rows?: Array<Record<string, unknown>> }).rows ??
        (res as unknown as Array<Record<string, unknown>>);
      if (batch.length === 0) break;
      for (const row of batch) {
        lines.push(JSON.stringify(row));
      }
      if (batch.length < BACKUP_BATCH_SIZE) break;
      offset += BACKUP_BATCH_SIZE;
    }

    if (partial) break;

    const gz = compressJsonLines(lines);
    const plainSha = sha256Hex(gz);
    const encrypted = encryptBackupBuffer(gz, key);
    const cipherSha = sha256Hex(encrypted);
    const fileName = `${table}.jsonl.gz.enc`;

    await storage.put(`${prefix}/${fileName}`, encrypted);

    manifestTables.push({
      table,
      file: fileName,
      rows: lines.length,
      sha256: plainSha,
      ciphertext_sha256: cipherSha,
    });
    totalRows += lines.length;
  }

  const status: "completed" | "partial" = partial ? "partial" : "completed";
  const manifest: BackupManifest = {
    version: 1,
    date: dateStr,
    created_at: now.toISOString(),
    status,
    migration_count: migrationInfo.count,
    latest_migration_hash: migrationInfo.latestHash,
    skipped_tables: Array.from(SKIPPED_TABLES),
    total_rows: totalRows,
    tables: manifestTables,
  };

  const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2), "utf8");
  const encryptedManifest = encryptBackupBuffer(manifestBuf, key);
  await storage.put(`${prefix}/manifest.json.enc`, encryptedManifest);

  const prunedDays = await pruneOldBackupDays(storage, retentionDays).catch(() => 0);

  await recordAuditLog({
    action: status === "completed" ? "backup_completed" : "backup_partial",
    targetType: "backup",
    targetId: dateStr,
    meta: {
      date: dateStr,
      status,
      table_count: manifestTables.length,
      total_rows: totalRows,
      pruned_days: prunedDays,
    },
  });

  return {
    skipped: false,
    date: dateStr,
    status,
    tableCount: manifestTables.length,
    totalRows,
    prunedDays,
  };
}

export async function getLatestBackupStatus(): Promise<LatestBackupStatus | null> {
  const db = getDb();
  const rows = await db
    .select({
      action: auditLog.action,
      targetId: auditLog.targetId,
      at: auditLog.at,
      meta: auditLog.meta,
    })
    .from(auditLog)
    .where(inArray(auditLog.action, ["backup_completed", "backup_partial"]))
    .orderBy(desc(auditLog.at))
    .limit(1);

  const row = rows[0];
  if (!row) return null;
  const meta = (row.meta ?? {}) as Record<string, unknown>;
  return {
    date: typeof meta.date === "string" ? meta.date : row.targetId,
    status: row.action === "backup_partial" ? "partial" : "completed",
    table_count: typeof meta.table_count === "number" ? meta.table_count : 0,
    total_rows: typeof meta.total_rows === "number" ? meta.total_rows : 0,
    at: row.at.toISOString(),
  };
}

export type LatestBackupFailure = {
  code: "backup_failed" | "backup_not_configured";
  kind: BackupFailureKind | "not_configured";
  at: string;
};

/** Lỗi sao lưu gần nhất (app_errors). /admin hiện cảnh báo đỏ khi lỗi mới hơn lần sao lưu thành công. */
export async function getLatestBackupFailure(): Promise<LatestBackupFailure | null> {
  const db = getDb();
  const rows = await db
    .select({ code: appErrors.code, meta: appErrors.meta, createdAt: appErrors.createdAt })
    .from(appErrors)
    .where(inArray(appErrors.code, ["backup_failed", "backup_not_configured"]))
    .orderBy(desc(appErrors.createdAt))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  const meta = (row.meta ?? {}) as Record<string, unknown>;
  const kinds = ["access_denied", "timeout", "not_found", "other"] as const;
  const kind =
    row.code === "backup_not_configured"
      ? ("not_configured" as const)
      : (kinds as readonly string[]).includes(String(meta.kind))
        ? (meta.kind as BackupFailureKind)
        : ("other" as const);
  return { code: row.code as LatestBackupFailure["code"], kind, at: row.createdAt.toISOString() };
}

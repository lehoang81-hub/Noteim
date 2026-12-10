#!/usr/bin/env node
/**
 * Kịch bản khôi phục sao lưu logic hằng ngày (P1 Phase 1.8 — M8).
 *
 * Cách dùng:
 *   BACKUP_ENC_KEY=<64-hex> BACKUP_R2_BUCKET=<bucket> R2_ACCOUNT_ID=... R2_ACCESS_KEY_ID=... R2_SECRET_ACCESS_KEY=... \
 *     node scripts/backup-restore.mjs --date YYYY-MM-DD --target-url <postgres-url-khac> [--i-know-target-is-empty]
 *
 * Bảo vệ an toàn:
 * - Từ chối chạy nếu `--target-url` trùng `process.env.DATABASE_URL` (tránh ghi đè production).
 * - Từ chối chạy nếu DB đích đã có dữ liệu trong schema `noteim`, trừ khi có cờ `--i-know-target-is-empty`.
 * - Giải mã từng file bằng `BACKUP_ENC_KEY` (AES-256-GCM), kiểm SHA-256 khớp `manifest.json.enc`.
 * - Sắp xếp bảng theo thứ tự khóa ngoại (cha trước, con sau) và khôi phục trong MỘT transaction.
 */
import { createDecipheriv, createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { gunzipSync } from "node:zlib";

import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";

const BACKUP_MAGIC = Buffer.from("NIMB1", "ascii");
const IV_LEN = 12;
const TAG_LEN = 16;
const SAFE_IDENT_RE = /^[a-z_][a-z0-9_]*$/;

export function parseBackupKey(raw = process.env.BACKUP_ENC_KEY ?? "") {
  const value = String(raw).trim();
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

/**
 * Nhận diện cùng một cơ sở dữ liệu dù chuỗi kết nối khác nhau: Supabase có cả pooler
 * (user `postgres.<ref>` @ *.pooler.supabase.com) lẫn kết nối thẳng (`db.<ref>.supabase.co`).
 * Trả về các "dấu vân tay" để so: mã dự án Supabase (nếu có) và host:port/db.
 */
export function dbFingerprints(rawUrl) {
  const out = new Set();
  let u;
  try {
    u = new URL(rawUrl.trim());
  } catch {
    return out;
  }
  const host = u.hostname.toLowerCase();
  const db = decodeURIComponent(u.pathname.replace(/^\//, "")) || "postgres";
  const user = decodeURIComponent(u.username || "");
  const fromUser = /^[^.]+\.([a-z0-9]{15,30})$/i.exec(user);
  if (fromUser) out.add(`supabase:${fromUser[1].toLowerCase()}`);
  const fromHost = /^db\.([a-z0-9]{15,30})\.supabase\.(co|com)$/i.exec(host);
  if (fromHost) out.add(`supabase:${fromHost[1].toLowerCase()}`);
  // Host pooler Supabase dùng chung giữa nhiều dự án: khi đã có mã dự án thì chỉ so mã dự án.
  if (out.size === 0) out.add(`hostdb:${host}:${u.port || "5432"}/${db}`);
  return out;
}

export function sameDatabase(a, b) {
  const fa = dbFingerprints(a);
  for (const f of dbFingerprints(b)) if (fa.has(f)) return true;
  return false;
}

export function sha256Hex(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

export function decryptBackupBuffer(payload, key) {
  if (!key || key.length !== 32) {
    throw new Error("Thiếu hoặc sai độ dài BACKUP_ENC_KEY (cần đúng 32 byte).");
  }
  const minLen = BACKUP_MAGIC.length + IV_LEN + TAG_LEN;
  if (payload.length < minLen || !payload.subarray(0, BACKUP_MAGIC.length).equals(BACKUP_MAGIC)) {
    throw new Error("File sao lưu sai định dạng hoặc không phải file mã hóa của Noteim.");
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

function quoteIdent(ident) {
  if (!SAFE_IDENT_RE.test(ident)) throw new Error(`Tên bảng/cột không hợp lệ: ${ident}`);
  return `"${ident}"`;
}

function topoSortTables(tableNames, edges) {
  // edges: Array<{ child: string, parent: string }>
  const set = new Set(tableNames);
  const inDegree = new Map();
  const dependents = new Map();
  for (const t of tableNames) {
    inDegree.set(t, 0);
    dependents.set(t, new Set());
  }
  for (const { child, parent } of edges) {
    if (child === parent) continue;
    if (!set.has(child) || !set.has(parent)) continue;
    const deps = dependents.get(parent);
    if (!deps.has(child)) {
      deps.add(child);
      inDegree.set(child, (inDegree.get(child) ?? 0) + 1);
    }
  }
  const queue = tableNames.filter((t) => (inDegree.get(t) ?? 0) === 0).sort();
  const ordered = [];
  while (queue.length > 0) {
    const cur = queue.shift();
    ordered.push(cur);
    for (const next of Array.from(dependents.get(cur) ?? []).sort()) {
      const deg = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, deg);
      if (deg === 0) queue.push(next);
    }
  }
  // Phòng hờ vòng lặp khóa ngoại (nếu có)
  for (const t of tableNames) {
    if (!ordered.includes(t)) ordered.push(t);
  }
  return ordered;
}

/**
 * Khôi phục một bản sao lưu đã tải qua `readObject(key) -> Promise<Buffer>` vào
 * một kết nối Postgres/PGlite (`query(sql, params)`). Dùng chung cho cả CLI lẫn `db:test`.
 */
export async function restoreBackupIntoClient({
  date,
  key,
  readObject,
  query,
  allowNonEmpty = false,
}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(`Ngày sao lưu không hợp lệ (cần YYYY-MM-DD): ${date}`);
  }
  const prefix = `backups/${date}`;
  const manifestEnc = await readObject(`${prefix}/manifest.json.enc`);
  const manifestPlain = decryptBackupBuffer(manifestEnc, key);
  const manifest = JSON.parse(manifestPlain.toString("utf8"));

  if (manifest.version !== 1 || !Array.isArray(manifest.tables)) {
    throw new Error("Manifest sao lưu không hợp lệ.");
  }

  // Kiểm tra DB đích đã có dữ liệu hay chưa
  if (!allowNonEmpty) {
    let existingRows = 0;
    for (const entry of manifest.tables) {
      const r = await query(`SELECT count(*)::int AS n FROM "noteim".${quoteIdent(entry.table)}`);
      existingRows += Number(r.rows?.[0]?.n ?? 0);
      if (existingRows > 0) break;
    }
    if (existingRows > 0) {
      throw new Error(
        "Từ chối khôi phục: cơ sở dữ liệu đích đã có dữ liệu. Hãy dùng DB mới hoàn toàn hoặc truyền --i-know-target-is-empty.",
      );
    }
  }

  // Tải, giải mã và kiểm SHA-256 TOÀN BỘ bảng trước khi mở transaction
  const decodedByTable = new Map();
  for (const entry of manifest.tables) {
    const encBuf = await readObject(`${prefix}/${entry.file}`);
    if (entry.ciphertext_sha256 && sha256Hex(encBuf) !== entry.ciphertext_sha256) {
      throw new Error(`Sai SHA-256 bản mã hóa của bảng ${entry.table}`);
    }
    const gzBuf = decryptBackupBuffer(encBuf, key);
    if (sha256Hex(gzBuf) !== entry.sha256) {
      throw new Error(`Sai SHA-256 dữ liệu giải nén của bảng ${entry.table}`);
    }
    const text = gunzipSync(gzBuf).toString("utf8");
    const rows = text
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line));
    if (rows.length !== entry.rows) {
      throw new Error(`Số dòng bảng ${entry.table} không khớp manifest (${rows.length} != ${entry.rows}).`);
    }
    decodedByTable.set(entry.table, rows);
  }

  // Đọc đồ thị khóa ngoại từ Postgres để sắp xếp cha trước -> con sau
  const fkRes = await query(`
    SELECT
      tc.table_name AS child_table,
      ccu.table_name AS parent_table
    FROM information_schema.table_constraints tc
    JOIN information_schema.constraint_column_usage ccu
      ON tc.constraint_name = ccu.constraint_name
      AND tc.table_schema = ccu.table_schema
    WHERE tc.table_schema = 'noteim'
      AND tc.constraint_type = 'FOREIGN KEY'
  `);
  const edges = (fkRes.rows ?? []).map((r) => ({
    child: String(r.child_table),
    parent: String(r.parent_table),
  }));

  const orderedTables = topoSortTables(
    manifest.tables.map((t) => t.table),
    edges,
  );

  // Đọc kiểu dữ liệu cột (để JSON.stringify đúng cho cột json/jsonb)
  const colRes = await query(`
    SELECT table_name, column_name, data_type
    FROM information_schema.columns
    WHERE table_schema = 'noteim'
  `);
  const jsonColsByTable = new Map();
  for (const r of colRes.rows ?? []) {
    if (r.data_type === "json" || r.data_type === "jsonb") {
      const set = jsonColsByTable.get(r.table_name) ?? new Set();
      set.add(r.column_name);
      jsonColsByTable.set(r.table_name, set);
    }
  }

  let restoredRows = 0;
  await query("BEGIN");
  try {
    for (const table of orderedTables) {
      const rows = decodedByTable.get(table) ?? [];
      if (rows.length === 0) continue;
      const jsonCols = jsonColsByTable.get(table) ?? new Set();
      const cols = Object.keys(rows[0]).filter((c) => SAFE_IDENT_RE.test(c));
      const colList = cols.map(quoteIdent).join(", ");
      const placeholders = cols.map((_, idx) => `$${idx + 1}`).join(", ");
      const insertSql = `INSERT INTO "noteim".${quoteIdent(table)} (${colList}) VALUES (${placeholders})`;

      for (const row of rows) {
        const values = cols.map((c) => {
          const v = row[c];
          if (v === undefined || v === null) return null;
          if (jsonCols.has(c)) return JSON.stringify(v);
          return v;
        });
        await query(insertSql, values);
        restoredRows += 1;
      }
    }
    await query("COMMIT");
  } catch (err) {
    await query("ROLLBACK");
    throw err;
  }

  return {
    date: manifest.date,
    status: manifest.status,
    tablesRestored: orderedTables.length,
    rowsRestored: restoredRows,
    manifest,
  };
}

function parseCliArgs(argv) {
  const args = { date: "", targetUrl: "", fakeDir: "", allowNonEmpty: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--date") args.date = argv[++i] ?? "";
    else if (a === "--target-url") args.targetUrl = argv[++i] ?? "";
    else if (a === "--fake-dir") args.fakeDir = argv[++i] ?? "";
    else if (a === "--i-know-target-is-empty") args.allowNonEmpty = true;
  }
  return args;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (!args.date || !args.targetUrl) {
    console.error(
      "Cách dùng: node scripts/backup-restore.mjs --date YYYY-MM-DD --target-url <postgres-url> [--i-know-target-is-empty] [--fake-dir <dir>]",
    );
    process.exit(1);
  }

  // Chặn ghi đè production: so cả chuỗi, host/db và mã dự án Supabase (pooler hay kết nối thẳng
  // đều là cùng một DB). Dự án Supabase này dùng chung với app khác — KHÔNG có cờ nào bỏ qua được chặn này.
  const prodUrls = [process.env.DATABASE_URL, process.env.PRODUCTION_DATABASE_URL].filter(Boolean);
  if (prodUrls.some((p) => args.targetUrl.trim() === p.trim() || sameDatabase(args.targetUrl, p))) {
    console.error(
      "TỪ CHỐI: --target-url trỏ vào cùng cơ sở dữ liệu với DATABASE_URL/PRODUCTION_DATABASE_URL (production). Hãy dùng một DB đích khác.",
    );
    process.exit(1);
  }

  const key = parseBackupKey();
  if (!key) {
    console.error("Thiếu hoặc sai BACKUP_ENC_KEY (cần 32 byte dạng 64 hex hoặc base64).");
    process.exit(1);
  }

  let readObject;
  if (args.fakeDir) {
    readObject = async (objKey) => fs.readFile(path.join(args.fakeDir, objKey));
  } else {
    const bucket = process.env.BACKUP_R2_BUCKET?.trim();
    const accountId = process.env.R2_ACCOUNT_ID?.trim();
    const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
    const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
    if (!bucket || !accountId || !accessKeyId || !secretAccessKey) {
      console.error("Thiếu biến môi trường R2 (BACKUP_R2_BUCKET, R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY).");
      process.exit(1);
    }
    const client = new S3Client({
      region: "auto",
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId, secretAccessKey },
    });
    readObject = async (objKey) => {
      const resp = await client.send(new GetObjectCommand({ Bucket: bucket, Key: objKey }));
      const chunks = [];
      for await (const chunk of resp.Body) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      return Buffer.concat(chunks);
    };
  }

  const { default: postgres } = await import("postgres");
  const sql = postgres(args.targetUrl, { max: 1 });
  try {
    const result = await restoreBackupIntoClient({
      date: args.date,
      key,
      readObject,
      query: async (sqlText, params = []) => {
        const rows = await sql.unsafe(sqlText, params);
        return { rows };
      },
      allowNonEmpty: args.allowNonEmpty,
    });
    console.log(
      `Khôi phục xong ngày ${result.date} (${result.status}): ${result.tablesRestored} bảng, ${result.rowsRestored} dòng.`,
    );
  } finally {
    await sql.end({ timeout: 5 });
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  main().catch((err) => {
    console.error("[backup-restore] LỖI:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}

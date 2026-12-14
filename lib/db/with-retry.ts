/**
 * Hạn chờ và thử lại cho truy vấn Postgres (fix/db-treo).
 *
 * Bối cảnh đã đo trên production (14/12): các route `/api/data/me`,
 * `/sessions`, `/workspaces`, `/user-templates`, `/api/auth/callback/google`
 * chạy tới 300 s rồi bị Vercel cắt; `/api/mcp` nổ "canceling statement due
 * to statement timeout" (120 s) ở truy vấn tra một dòng. Database bên kia
 * khỏe — kết nối `noteim_app` kẹt ở `ClientRead` 1–3 phút: truy vấn gắn vào
 * kết nối mà Supavisor đã đóng âm thầm, chờ tới statement_timeout của nền
 * tảng thay vì nổ sớm.
 *
 * Giải pháp ở lớp ứng dụng (không đổi DATABASE_URL, không migration):
 * - Mỗi truy vấn đọc nóng được bọc hạn chờ 10 giây: hết giờ nổ
 *   `DbTimeoutError` — lỗi nhanh thay vì treo 300 s.
 * - Truy vấn ĐỌC nổ vì hết giờ hoặc đứt kết nối được thử lại ĐÚNG MỘT LẦN
 *   trên kết nối MỚI (mở riêng, không dùng lại pool có thể đang chết).
 * - Ghi (INSERT/UPDATE/DELETE/giao dịch) KHÔNG được bọc thử lại — tránh
 *   ghi hai lần khi lần đầu thực ra đã thành.
 * - Log có cấu trúc một dòng JSON qua console: chỉ tên điểm gọi, thời gian,
 *   số lần thử — không chứa dữ liệu người dùng.
 */
import type postgres from "postgres";

import { getDb, openFreshClient, resetPool, type Database } from "./index.ts";

/** Hạn chờ mặc định cho một truy vấn đọc (≈10 giây theo đặc tả fix/db-treo). */
export const QUERY_TIMEOUT_MS = 10_000;

/** Ngưỡng log truy vấn chậm (đặc tả: ghi log truy vấn trên 2 giây). */
export const SLOW_QUERY_LOG_MS = 2_000;

/** Tổng số lần thử của truy vấn đọc: lần đầu + đúng một lần thử lại. */
export const READ_ATTEMPTS = 2;

export class DbTimeoutError extends Error {
  constructor(label: string, timeoutMs: number) {
    super(`db_query_timeout: ${label} quá ${timeoutMs}ms`);
    this.name = "DbTimeoutError";
  }
}

/**
 * Bọc hạn chờ cho một lời hứa truy vấn. Hết giờ thì hứa bọc nổ ngay;
 * truy vấn gốc vẫn tiếp tục phía dưới (postgres.js không hủy được) nên
 * người gọi phải đi đường thử lại trên kết nối mới, không chờ lại pool cũ.
 */
export function withQueryTimeout<T>(
  query: PromiseLike<T>,
  timeoutMs: number = QUERY_TIMEOUT_MS,
  label = "db",
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DbTimeoutError(label, timeoutMs)), timeoutMs);
  });
  return Promise.race([Promise.resolve(query), deadline]).finally(() => clearTimeout(timer));
}

/** Mã lỗi Postgres thuộc nhóm kết nối/hủy — đủ căn cứ thử lại trên kết nối mới. */
const RETRYABLE_SQL_CODES = new Set([
  "08000", // connection_exception
  "08001", // sqlclient_unable_to_establish_sqlconnection
  "08003", // connection_does_not_exist
  "08004", // sqlserver_rejected_establishment_of_sqlconnection
  "08006", // connection_failure
  "53300", // too_many_connections
  "57P01", // admin_shutdown
  "57P02", // crash_shutdown
  "57P03", // cannot_connect_now
  "57014", // query_canceled (statement_timeout phía máy chủ)
]);

/** Mã lỗi của chính postgres.js v4 khi hết giờ/hủy kết nối kẹt (xem lib/db/index.ts). */
const RETRYABLE_DRIVER_CODES = new Set([
  "QUERY_TIMEOUT",
  "QUEUE_TIMEOUT",
  "CANCEL_UNANSWERED",
  "CONNECTION_CLOSED",
  "CONNECTION_DESTROYED",
  "CONNECT_TIMEOUT",
  "CONNECTION_ENDED",
]);

/** Lỗi có thể thử lại: hết giờ ứng dụng, đứt/không tạo được kết nối, máy chủ đóng. */
export function isRetryableDbError(error: unknown, depth = 0): boolean {
  if (error instanceof DbTimeoutError) return true;
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; message?: unknown; errno?: unknown; cause?: unknown };
  // Drizzle bọc lỗi driver ("Failed query: …") — xét lỗi gốc trong `cause`, không đoán theo
  // câu SQL (tên cột có thể chứa chữ "connection"/"timeout").
  if (e.cause && depth < 3) return isRetryableDbError(e.cause, depth + 1);
  if (typeof e.code === "string" && (RETRYABLE_SQL_CODES.has(e.code) || RETRYABLE_DRIVER_CODES.has(e.code))) return true;
  const parts = [e.message, e.errno].filter((p): p is string => typeof p === "string");
  return /ECONNRESET|ECONNREFUSED|EPIPE|ETIMEDOUT|terminated|terminating|connection|socket|broken|timeout|too many connections/i.test(
    parts.join(" "),
  );
}

/** Log có cấu trúc một dòng JSON; chỉ sự kiện, điểm gọi, thời gian — không dữ liệu người dùng. */
function logDb(event: string, fields: Record<string, unknown>, level: "info" | "warn" = "info"): void {
  const line = JSON.stringify({ event, ...fields, ts: new Date().toISOString() });
  if (level === "warn") {
    console.warn(line);
  } else {
    console.info(line);
  }
}

export type ReadRetryOptions = {
  /** Tên điểm gọi cho log, dạng route.hàm, ví dụ "api/data/me.getMe". */
  label?: string;
  /** Hạn chờ mỗi lần thử; mặc định QUERY_TIMEOUT_MS. */
  timeoutMs?: number;
  /** Mở kết nối cho lần thử đầu (mặc định pool singleton — chỗ chèn cho unit test). */
  open?: () => Database;
  /** Mở kết nối mới cho lần thử lại (mặc định openFreshClient — chỗ chèn cho unit test). */
  openFresh?: () => { client: postgres.Sql; db: Database };
  /** Bỏ pool nghi chết trước lần thử lại (mặc định resetPool khi dùng pool singleton). */
  resetPool?: (db: Database) => void;
};

/**
 * Chạy MỘT truy vấn ĐỌC với hạn chờ; nổ vì hết giờ hoặc đứt kết nối thì
 * thử lại ĐÚNG MỘT LẦN trên kết nối mới.
 *
 * Chỉ dùng cho SELECT. Ghi và giao dịch gọi trực tiếp qua getDb() như cũ.
 */
export async function withReadRetry<T>(
  run: (db: Database) => Promise<T>,
  opts: ReadRetryOptions = {},
): Promise<T> {
  const label = opts.label ?? "db.read";
  const timeoutMs = opts.timeoutMs ?? QUERY_TIMEOUT_MS;
  const open = opts.open ?? getDb;
  const openFresh = opts.openFresh ?? openFreshClient;

  const attempt = async (db: Database, n: number): Promise<T> => {
    const startedAt = Date.now();
    try {
      const out = await withQueryTimeout(run(db), timeoutMs, label);
      const ms = Date.now() - startedAt;
      if (ms > SLOW_QUERY_LOG_MS) logDb("db_query_slow", { label, ms, attempt: n });
      return out;
    } catch (error) {
      if (error instanceof DbTimeoutError) {
        logDb("db_query_timeout", { label, timeout_ms: timeoutMs, attempt: n }, "warn");
      }
      throw error;
    }
  };

  const firstDb = open();
  try {
    return await attempt(firstDb, 1);
  } catch (error) {
    if (!isRetryableDbError(error)) throw error;
    logDb("db_read_retry", { label }, "warn");
    // Pool singleton vừa gây hết giờ có thể chứa kết nối chết: bỏ nó để các yêu cầu
    // sau không tiếp tục xếp hàng 10 giây trên cùng kết nối hỏng.
    (opts.resetPool ?? (opts.open ? () => undefined : (d: Database) => resetPool(d)))(firstDb);
    const fresh = openFresh();
    try {
      return await attempt(fresh.db, 2);
    } finally {
      void fresh.client.end({ timeout: 1 }).catch(() => undefined);
    }
  }
}

/**
 * Kết nối Postgres (Supabase) — đặc tả C1 §1.3.
 *
 * Nguyên tắc bắt buộc (yêu cầu bổ sung nhịp 2, §1.3):
 * - `DATABASE_URL` chỉ đọc trên máy chủ, không bao giờ ra trình duyệt.
 *   Không đặt `NEXT_PUBLIC_*` cho khóa nào; client chỉ nói chuyện với
 *   API Route của app.
 * - Supabase chỉ dùng như một Postgres: không Auth, không RLS của
 *   Supabase. Quyền kiểm ở lớp repository phía máy chủ.
 * - Vùng Singapore (ap-southeast-1) chọn lúc tạo project Supabase.
 *
 * Kết nối là singleton lười: chỉ tạo lần đầu có người dùng cần DB
 * (đăng nhập hoặc API gọi DB). Thiếu `DATABASE_URL` thì lỗi khi gọi
 * mới nổ — không nổ lúc import, để chế độ ẩn danh/mock vẫn chạy
 * (nguyên tắc rollback §5: lỗi auth không chặn người dùng cũ).
 *
 * fix/db-treo (2026-12-14):
 * - Pool gọn trên Vercel: mỗi instance serverless giữ tối đa 2 kết nối
 *   (trước đây 5) vì Supavisor của project còn phục vụ app khác và
 *   kết nối chết im không được trả lại nhanh.
 * - `idle_timeout` 5 giây (trước đây 20) và `max_lifetime` 90 giây:
 *   kết nối rãnh/già được thay mới chủ động, tránh cầm kết nối mà
 *   Supavisor bên kia đã đóng âm thầm.
 * - `openFreshClient()` cho lib/db/with-retry.ts: truy vấn đọc nổ vì
 *   hết giờ hoặc đứt kết nối được thử lại đúng một lần trên kết nối
 *   mới, không dùng lại pool có thể đang chết.
 * - Hạn chờ từng truy vấn phía ứng dụng nằm ở lib/db/with-retry.ts.
 */
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema.ts";

export type Database = PostgresJsDatabase<typeof schema>;

type DbSingleton = { client: postgres.Sql; db: Database };

const globalForDb = globalThis as typeof globalThis & { __noteimDb?: DbSingleton };

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

/**
 * Thông số kết nối dùng chung cho pool singleton và kết nối một-lần.
 * PGlite giữ nguyên hành vi cũ (một kết nối duy nhất, tuần tự hóa).
 */
export function clientOptions() {
  const url = process.env.DATABASE_URL ?? "";
  const isPglite = url.includes("pglite");
  const isVercel = process.env.VERCEL === "1";
  return {
    // Pooler của Supabase chạy chế độ transaction: phải tắt prepare
    // (chuẩn nối serverless theo §1.3).
    prepare: false,
    // Mỗi kết nối chỉ chạy MỘT truy vấn tại một thời điểm (max_pipeline 1): mặc định của
    // postgres.js là xếp tới 100 truy vấn chồng lên một kết nối, mà pooler Supavisor chế độ
    // transaction xử lý kém → kết nối kẹt ở ClientRead tới statement_timeout (đã đo 14/12).
    // Bù lại cho phép nhiều kết nối hơn trên Vercel.
    max: isPglite ? 1 : isVercel ? 4 : 5,
    max_pipeline: 1,
    // Hạn chót của chính driver cho MỌI truy vấn (đọc lẫn ghi, tính cả thời gian xếp hàng):
    // quá 15 giây thì gửi lệnh hủy; máy chủ im thêm cancel_timeout (5 giây) thì driver PHÁ
    // kết nối kẹt và trả lỗi QUERY_TIMEOUT/CANCEL_UNANSWERED. Đã thử với proxy nuốt gói:
    // không có hạn này, kết nối chết treo mãi và kéo cả truy vấn sau treo theo.
    // Lớn hơn hạn 10 giây của withReadRetry để lần đọc kịp thử lại trên kết nối mới trước.
    ...(isPglite ? {} : { query_timeout: 15, cancel_timeout: 5 }),
    idle_timeout: isPglite ? 20 : 5,
    connect_timeout: 10,
    ...(isPglite ? {} : { max_lifetime: 90 }),
  };
}

function requireDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "DATABASE_URL chưa đặt — đặt qua biến môi trường (Supabase Postgres vùng ap-southeast-1), không commit khóa.",
    );
  }
  return url;
}

export function getDb(): Database {
  if (globalForDb.__noteimDb) return globalForDb.__noteimDb.db;

  const client = postgres(requireDatabaseUrl(), clientOptions());

  globalForDb.__noteimDb = { client, db: drizzle(client, { schema }) };
  return globalForDb.__noteimDb.db;
}

/**
 * Bỏ pool singleton đang nghi chết (truy vấn hết giờ/đứt kết nối) để yêu cầu
 * sau mở pool mới ngay, thay vì chờ `max_lifetime` mới thay kết nối. Đóng êm
 * pool cũ (chờ tối đa 5 giây cho truy vấn đang chạy). Truyền `db` đã dùng để
 * không bỏ nhầm pool mới do yêu cầu khác vừa tạo.
 */
export function resetPool(db?: Database): void {
  const current = globalForDb.__noteimDb;
  if (!current) return;
  if (db && current.db !== db) return;
  globalForDb.__noteimDb = undefined;
  void current.client.end({ timeout: 5 }).catch(() => undefined);
}

/**
 * Kết nối Postgres một-lần (không qua pool singleton) cho thử lại truy vấn
 * đọc trên "kết nối mới" — lib/db/with-retry.ts tự đóng sau khi dùng xong.
 */
export function openFreshClient(): { client: postgres.Sql; db: Database } {
  const client = postgres(requireDatabaseUrl(), clientOptions());
  return { client, db: drizzle(client, { schema }) };
}

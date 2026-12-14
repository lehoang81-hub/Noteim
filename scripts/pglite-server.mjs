/*
 * Máy Postgres giả bằng PGlite qua giao thức wire (chỉ dùng cho e2e trên máy
 * làm việc không có Postgres thật — scripts/pglite-server.mjs). DATABASE_URL
 * trỏ vào đây: postgres://postgres:pglite@127.0.0.1:54321/noteim
 * Không dùng trong production; Supabase thật vẫn là nơi duy nhất chạy thật.
 */
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const port = Number(process.env.PGLITE_PORT || 54321);
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`CREATE SCHEMA IF NOT EXISTS noteim`);
await db.exec(`CREATE EXTENSION IF NOT EXISTS pgcrypto`);
// maxConnections: mặc định của pglite-socket là 1 — kết nối thứ hai bị đóng
// ngay ("Too many connections") làm e2e rung khi app mở kết nối mới để thử
// lại truy vấn đọc (lib/db/with-retry.ts mở fresh client song song pool).
// PGlite vẫn thực hiện MỘT truy vấn mỗi lúc: hàng đợi sẵn có của
// pglite-socket tuần tự hóa truy vấn giữa các kết nối (nhận diện transaction
// theo handler), chỉ mở van số KẾT NỐI.
const server = new PGLiteSocketServer({
  db,
  port,
  host: "127.0.0.1",
  username: "postgres",
  database: "noteim",
  maxConnections: Number(process.env.PGLITE_MAX_CONNECTIONS || 10),
});
// Tắt nhánh "ưu tiên query cùng handler khi đang có transaction mở" của hàng
// đợi pglite-socket: nhánh này làm KẾT CHẾT khi lib/db/with-retry.ts thử lại
// một truy vấn đọc (quá hạn 10 giây) trên KẾT NỐI KHÁC trong khi transaction
// (reserveMonthlyQuota, FOR UPDATE) còn mở — query của kết nối mới bị bỏ qua
// trong hàng đợi, transaction chờ kết quả nó, không bao giờ tới lượt. PGlite
// là Postgres thật: statement của kết nối khác xen giữa các statement của một
// transaction mở là ngữ nghĩa bình thường (khóa hàng/đọc nhất quán do Postgres
// đảm bảo), FIFO thuần là đúng.
db.isInTransaction = () => false;
await server.start();
console.log(`[pglite-server] listening on 127.0.0.1:${port}`);

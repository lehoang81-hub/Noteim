# Hướng dẫn sao lưu và khôi phục dữ liệu Noteim (M8)

> **CẢNH BÁO QUAN TRỌNG**: Toàn bộ bản sao lưu trên Cloudflare R2 đều được mã hóa bằng **AES-256-GCM** với khóa `BACKUP_ENC_KEY`. **Mất `BACKUP_ENC_KEY` đồng nghĩa với mất toàn bộ các bản sao lưu** (không ai, kể cả Cloudflare hay nhà phát triển, có thể giải mã lại được). Hãy lưu bản sao của `BACKUP_ENC_KEY` ở trình quản lý mật khẩu an toàn ngoài Vercel (ví dụ 1Password / Bitwarden).

## 1. Cách hoạt động

- Mỗi ngày một lần, cron có sẵn của Vercel (`/api/cron/audio-expiry`) sẽ chạy thêm bước sao lưu logic toàn bộ các bảng trong schema `noteim` (trừ bảng đếm tạm `share_rate_limits` và lỗi `app_errors` cũ hơn 30 ngày).
- **Không sao lưu file âm thanh** (âm thanh đã nằm trên bucket R2 riêng và có hạn tự xóa theo gói).
- Mỗi bảng được đọc theo lô 1000 dòng, nén `gzip` dạng JSON Lines, mã hóa bằng `BACKUP_ENC_KEY` và tải lên bucket R2 riêng (`BACKUP_R2_BUCKET`) theo đường dẫn `backups/YYYY-MM-DD/`.
- Kèm theo file `manifest.json.enc` ghi danh sách bảng, số dòng, mã kiểm tra `sha256` từng file và số migration hiện tại.
- Hệ thống tự giữ **14 bản sao lưu gần nhất** và xóa bản cũ hơn.
- Nếu thiếu `BACKUP_ENC_KEY` hoặc `BACKUP_R2_BUCKET`, bước sao lưu sẽ tự bỏ qua và ghi một dòng lỗi `backup_not_configured` vào bảng `app_errors` (không làm gián đoạn các công việc khác của cron).
- Trang `/admin` hiển thị dòng **Sao lưu gần nhất** (`ngày`, `trạng thái`, `số bảng`).

## 2. Cách cấu hình biến môi trường trên Vercel

1. **Tạo bucket R2 riêng cho sao lưu** trong Cloudflare R2 (ví dụ đặt tên `noteim-backups`), tách biệt hoàn toàn với bucket âm thanh `R2_BUCKET`.
2. **Sinh khóa mã hóa riêng 32 byte** (KHÔNG dùng lại `INTEGRATION_ENC_KEY`):
   ```bash
   openssl rand -hex 32
   ```
   Lưu chuỗi 64 ký tự hex này vào nơi an toàn ngay lập tức.
3. **Đặt 2 biến môi trường mới trên Vercel** (Production):
   - `BACKUP_ENC_KEY` = chuỗi 64 ký tự hex vừa sinh.
   - `BACKUP_R2_BUCKET` = tên bucket sao lưu (ví dụ `noteim-backups`).
   - (Các biến `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` dùng chung; đảm bảo API token R2 có quyền đọc/ghi/xóa trên bucket `BACKUP_R2_BUCKET`.)

## 3. Cách khôi phục từng bước (khi cần cứu dữ liệu)

> Nguyên tắc an toàn: **không bao giờ khôi phục thẳng lên cơ sở dữ liệu production đang chạy**. Kịch bản `scripts/backup-restore.mjs` sẽ tự từ chối nếu địa chỉ DB đích trùng `DATABASE_URL` hoặc DB đích đã có dữ liệu.

1. **Tạo một cơ sở dữ liệu Postgres mới hoàn toàn** (ví dụ một project Supabase mới hoặc Postgres tạm để kiểm tra), tạo sẵn schema `noteim`, và lấy chuỗi kết nối `TARGET_DATABASE_URL`.
2. **Chạy migration lên DB đích** để tạo đúng cấu trúc bảng (từ thư mục repo Noteim):
   ```bash
   DATABASE_URL="$TARGET_DATABASE_URL" node scripts/db-migrate.mjs
   ```
3. **Chạy lệnh khôi phục** cho ngày muốn lấy lại (ví dụ `2026-12-10`):
   ```bash
   BACKUP_ENC_KEY="<khóa 64 hex>" \
   BACKUP_R2_BUCKET="noteim-backups" \
   R2_ACCOUNT_ID="<account_id>" \
   R2_ACCESS_KEY_ID="<access_key>" \
   R2_SECRET_ACCESS_KEY="<secret_key>" \
   node scripts/backup-restore.mjs \
     --date 2026-12-10 \
     --target-url "$TARGET_DATABASE_URL"
   ```
   - Kịch bản sẽ tải `manifest.json.enc`, giải mã, kiểm tra mã `sha256` của từng bảng, sắp xếp thứ tự khóa ngoại (bảng cha trước, bảng con sau) và khôi phục toàn bộ trong **một transaction duy nhất** (nếu có bất kỳ lỗi nào thì rollback sạch).
   - Nếu DB đích đã được kiểm tra là trống hoặc bạn cố ý cho phép ghi tiếp, chỉ truyền thêm cờ `--i-know-target-is-empty` khi hiểu rõ hậu quả.
4. **Kiểm tra dữ liệu trên DB đích** trước khi đổi `DATABASE_URL` trên Vercel sang DB mới.

# Báo cáo hoàn thành P0 — Noteim

> Theo kế hoạch `docs/P0-ke-hoach-v2.md`. Mỗi phase xong sẽ thêm một mục ở đây và dừng chờ duyệt.

---

## Phase 0.1 — Nền: hạn mức phút tháng, đồng ý điều khoản, font tự host, sạch cảnh báo

- **Nhánh / PR nháp**: `p0/01-nen-han-muc` (PR #101)
- **Ngày**: 08/12/2026

### 1. Làm được gì
- **Hạn mức phút theo tháng (P0-01)**: Tính tổng phút đã dùng từ bảng `sessions` theo tháng lịch múi giờ `Asia/Ho_Chi_Minh` (không dùng `usage_counters`), đọc hạn mức gói tập trung từ `PLAN_LIMITS` (Free 180 phút/tháng, Pro 1200 phút/tháng). Trước khi gọi Soniox, `reserveMonthlyQuota` khóa hàng `users` (`FOR UPDATE`) trong giao dịch để đặt chỗ vào `sessions.quota_reserved_sec`; vượt trần trả ngay HTTP 429 `MONTHLY_QUOTA_EXCEEDED` kèm `{ usedMinutes, limitMinutes, resetAt }` và ghi `audit_log`; ASR thất bại trả `quota_reserved_sec = 0` nên không mất phút.
- **Giao diện hạn mức**: Cài đặt → Gói dịch vụ có thanh tiến độ + cảnh báo rõ ở 80% và 100% (kèm trạng thái đang tải và lỗi); màn hình ghi âm khi hết hạn mức tháng hiện cảnh báo rõ nhưng **vẫn cho ghi** để không mất bản ghi (chặn ở bước xử lý AI); màn xử lý hiện lời giải thích tiếng Việt/Anh/Hàn khi gặp `MONTHLY_QUOTA_EXCEEDED`.
- **Đồng ý điều khoản (P0-02)**: Tạo bảng riêng `noteim.terms_acceptances` (không đụng `consent_receipts`), modal `TermsGate` chặn vào app (không đóng được bằng Escape hay bấm ra ngoài) ở lần đăng nhập đầu hoặc khi đổi phiên bản điều khoản (`lib/legal/versions.ts`). Nối `POST /api/data/terms/accept` (có băm IP tùy chọn) và `DELETE /api/data/me` (xóa tài khoản thật), ghi `audit_log` cho cả 3 sự kiện: `terms_accepted`, `account_deleted`, `quota_exceeded`.
- **Font tự host (P0-03)**: Gỡ `next/font/google`, dùng `@fontsource/bricolage-grotesque` (600, 700) và `@fontsource/be-vietnam-pro` (400, 500, 600) tự đóng gói `.woff2` kèm phân mảnh `unicode-range` cho tiếng Việt và Latin, giữ nguyên Pretendard Variable tự host cho tiếng Hàn. Build hoàn toàn không phụ thuộc mạng ngoài.
- **Dọn nhỏ (P0-08)**: Sửa sạch 2 cảnh báo lint cũ (`isHttpFatal` ở `lib/gap-check/provider.ts`, `Folder` ở `app/api/data/folders/route.ts`), rà và cập nhật `.env.example` đủ các biến đang dùng (chuyển `GEMINI_API_KEY`, `GEMINI_MODEL` ra khu chính, thêm ghi chú `ADMIN_EMAILS`/`BETA_INVITE_ONLY` cho 0.4, không điền giá trị thật), và ghi `token_count` (`input`/`output`/`total`) từ `usageMetadata` cho mọi lần gọi Gemini (`gemini.ts`, `summarize.ts`, `gap-check/provider.ts`).

### 2. Quyết định khác với kế hoạch + lý do
- **Chặn hạn mức tháng ở bước xử lý (`POST /api/sessions/[id]/process` / `stepQueued`) thay vì chặn tải lên `presign`**: Để đúng nguyên tắc "không chặn lúc ghi để không mất bản ghi" — người dùng lỡ hết phút vẫn ghi và tải băng an toàn lên R2, nhưng hệ thống từ chối ngay trước khi gọi Soniox (trả 429 `MONTHLY_QUOTA_EXCEEDED`), không tốn chi phí ASR.
- **Dùng CSS `@fontsource/*` trực tiếp thay vì `next/font/local` trỏ từng file `.woff2`**: Vì `@fontsource` chia `vietnamese`, `latin-ext` và `latin` thành 3 file `.woff2` theo `unicode-range`; `next/font/local` không hỗ trợ `unicodeRange` cho từng entry nên import CSS `@fontsource/*/{400,500,600,700}.css` giữ đúng phân mảnh `unicode-range` mà Next.js vẫn đóng gói `.woff2` cục bộ (0 request ra Google Fonts, build offline sạch).
- **Pool Postgres đặt `max: 1` riêng cho PGlite wire (e2e cục bộ)**: `PGLiteSocketServer` chạy một kết nối WASM nên `max: 5` làm va chạm transaction khi kiểm đồng thời; Postgres thật (Supabase) vẫn giữ `max: 5` + khóa hàng `FOR UPDATE`.
- **Tự ghi nhận điều khoản cho 2 tài khoản giả cũ `demo` và `demo-b` (chỉ khi `AUTH_FAKE=1` ngoài production)**: Giữ 7 bộ e2e C1 cũ chạy nguyên vẹn; thêm tài khoản giả `demo-new` để kiểm luồng thật "chưa đồng ý → bị chặn → đồng ý → vào app". Người dùng thật và production tuyệt đối không tự đồng ý.

### 3. Kết quả cổng (số liệu thật)
- `pnpm lint`: **Đạt** (0 lỗi, **0 cảnh báo**; Bốn điều cấm sạch).
- `pnpm typecheck`: **Đạt** (0 lỗi).
- `pnpm i18n:check`: **Đạt** (vi/en/ko cùng **1616 khóa**).
- `pnpm db:test`: **Đạt** toàn bộ (5/5 migration dưới role `noteim_app`, 25/25 bảng trong schema `noteim`, 0 bảng trong `public`, mục 5c mới: hạn mức tháng VN, hoàn trả khi ASR lỗi, qua tháng mới, khóa hàng `FOR UPDATE` 2 đặt chỗ đồng thời không vượt trần, `terms_acceptances` unique + cascade, `audit_log` giữ dòng `account_deleted`).
- `pnpm build` (cả bản thường lẫn `NEXT_PUBLIC_AUTH_FAKE=1 NEXT_PUBLIC_DATA_SOURCE=remote`): **Đạt** (biên dịch offline sạch, không gọi Google Fonts).
- Playwright e2e (trên PGlite wire + `AUTH_FAKE=1` + `R2_FAKE=1` + `SONIOX_FAKE=1` + `GEMINI_FAKE=1`, cả `phone` 390px và `desktop` 1280px):
  - Mới `tests/e2e/p0-01.spec.ts`: **12/12 đạt** (6 phone + 6 desktop).
  - Hồi quy `c1-asr.spec.ts` + `c1-audio.spec.ts` + `smoke.spec.ts`: **38 đạt, 2 bỏ qua đúng thiết kế, 0 lỗi**.

### 4. Migration (CHƯA áp lên prod)
- **File**: `drizzle/0004_clever_satana.sql` (sinh bằng `pnpm db:generate`, không chứa `CREATE SCHEMA`).
- **Nội dung**:
  - Tạo bảng `noteim.terms_acceptances` (`id`, `user_id` FK `users.id` ON DELETE CASCADE, `terms_version`, `privacy_version`, `accepted_at`, `locale`, `ip_hash`), unique index `(user_id, terms_version, privacy_version)` và index `(user_id, accepted_at)`.
  - Thêm cột `quota_reserved_sec integer NOT NULL DEFAULT 0` vào `noteim.sessions`.
- **Rủi ro**: Thấp — thuần bổ sung bảng mới và cột có giá trị mặc định, không khóa ghi lâu, tương thích ngược với code cũ.
- **Hoàn tác (nếu cần)**:
  ```sql
  ALTER TABLE "noteim"."sessions" DROP COLUMN IF EXISTS "quota_reserved_sec";
  DROP TABLE IF EXISTS "noteim"."terms_acceptances";
  DELETE FROM "noteim"."__drizzle_migrations" WHERE hash = '<hash của 0004_clever_satana.sql>';
  ```

### 5. CHƯA kiểm
- **Gemini thật**: Máy làm việc không có `GEMINI_API_KEY`; log `token_count` từ `usageMetadata` viết theo cấu trúc chuẩn của Gemini REST API nhưng chưa đối chiếu trên phản hồi Gemini thật sau deploy.
- **Soniox thật & Supabase thật**: Chưa chạy kiểm tra đồng thời 2 request trên Supabase Postgres pooler thật (đã kiểm trên PGlite với `FOR UPDATE` trong `db:test` và `p0-01.spec.ts`).
- **Thiết bị thật (iOS Safari / Android Chrome)**: Chưa cầm điện thoại thật kiểm tra font tự host, hiển thị modal đồng ý điều khoản và màn ghi âm khi hết hạn mức.

### 6. Việc Hoang cần tự thử trên điện thoại (sau khi áp migration & mở bản preview)
1. **Kiểm tra font tự host**: Mở app trên điện thoại ở tiếng Việt, tiếng Anh và tiếng Hàn — kiểm tra tiêu đề và chữ thân hiển thị đúng nét (không bị rơi về font hệ thống), chữ có dấu tiếng Việt không bị lệch.
2. **Kiểm tra modal đồng ý điều khoản**: Đăng nhập bằng tài khoản chưa đồng ý điều khoản (hoặc mở `?debug=1` → bật "Bắt buộc đồng ý điều khoản"):
   - Thử chạm ra vùng tối bên ngoài: modal **không** được đóng.
   - Khi chưa tick ô xác nhận: nút "Tôi đồng ý và tiếp tục" bị mờ, không bấm được.
   - Tick ô xác nhận → bấm "Tôi đồng ý và tiếp tục" → vào được app; tải lại trang không hiện lại modal.
3. **Kiểm tra hạn mức 80% và 100% trong Cài đặt**: Mở `?debug=1` → vào Cài đặt → Gói dịch vụ:
   - Bật "Sắp hết hạn mức (85%)" → thấy thanh đổi màu vàng hổ phách và hiện cảnh báo 85% kèm ngày đặt lại.
   - Tắt 85%, bật "Hết hạn mức tháng" → thấy thanh đỏ và cảnh báo hết hạn mức (nêu rõ vẫn ghi được nhưng chưa xử lý AI).
4. **Kiểm tra màn ghi âm khi hết hạn mức**: Giữ cờ "Hết hạn mức tháng" đang bật → bấm nút Ghi âm ở thanh dưới → thấy dải cảnh báo hết hạn mức tháng ở trên cùng nhưng **vẫn bắt đầu ghi âm được** (không bị chặn mất bản ghi).

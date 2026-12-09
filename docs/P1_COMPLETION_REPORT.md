# Báo cáo hoàn thành P1 — Noteim

Tài liệu này tổng kết kết quả triển khai từng phase thuộc kế hoạch P1 (`docs/P1-ke-hoach.md`). Mọi số liệu dưới đây đều ghi từ kết quả chạy thật trên máy kiểm thử; các mục chưa có điều kiện kiểm thật (thiết bị thật, Gemini thật, Soniox thật, Vercel/Supabase prod) được tách rõ trong mục **CHƯA kiểm**.

---

## Phase 1.0 — Vá nợ P0, Xuất/Xóa tài khoản (M1) & Chi phí AI trên `/admin` (M7)

- **Nhánh**: `p1/00-va-no-p0`
- **PR nháp**: [#107](https://github.com/lehoang81-hub/Noteim/pull/107)
- **Trạng thái**: Hoàn thành đủ 5 bước commit + toàn bộ cổng kiểm thử, **chưa merge, chưa áp migration lên prod** — dừng chờ duyệt.

### 1. Làm được gì (đủ 9 hạng mục yêu cầu)

1. **Hạn mức tháng tính theo thời điểm bắt đầu xử lý (`processing_started_at`)**:
   - Thêm cột `noteim.sessions.processing_started_at` (`timestamptz`, nullable).
   - `computeMonthlyUsedSeconds` trong `lib/data/server/monthly-quota.ts` tính cửa sổ tháng VN (UTC+7) theo `COALESCE(sessions.processing_started_at, sessions.created_at)` thay vì `created_at`.
   - `reserveMonthlyQuota` cập nhật `processingStartedAt = now` ngay khi đặt chỗ xử lý, nên phiên lỗi tạo tháng trước được thử lại sang tháng sau sẽ tính vào tháng mới.
2. **Chặn ở API khi chưa đồng ý điều khoản (`403 TERMS_REQUIRED`)**:
   - `requireContext(opts?: { skipTermsCheck?: boolean })` trong `lib/data/server/context.ts` kiểm tra bảng `noteim.terms_acceptances` với phiên bản hiện hành (`CURRENT_TERMS_VERSION`, `CURRENT_PRIVACY_VERSION`), trả HTTP **403** `{ error: "TERMS_REQUIRED" }` trên mọi route dữ liệu khi người dùng chưa đồng ý.
   - Các route miễn trừ giữ nguyên hoạt động: `GET/POST /api/terms` (mới thêm), `POST /api/data/terms/accept`, `GET/DELETE /api/data/me`, đăng xuất (`/api/auth/*`), `/p/*`, `/api/public/*`.
3. **Trang chia sẻ công khai mặc định ẩn tiêu đề & tên người nói**:
   - Thêm 2 cột `noteim.share_links.show_title` và `show_speakers` (`boolean NOT NULL DEFAULT false`).
   - `getPublicShareView` (`lib/data/server/share.ts`) mặc định che `title` thành nhãn trung tính theo ngôn ngữ (`"Ghi chú được chia sẻ"` / `"Shared note"` / `"공유된 노트"`) và đặt `speakers[*].display_name = null`, `is_me = false` trừ khi chủ buổi bật tùy chọn.
   - Bổ sung 2 công tắc (`Switch`) mặc định TẮT trong `components/session/detail/share-sheet.tsx` kèm đủ bản dịch `vi`/`en`/`ko`.
4. **Mật khẩu chia sẻ tối thiểu 8 ký tự (API + UI)**:
   - API `POST /api/data/share` kiểm `MIN_SHARE_PASSWORD_LEN = 8`, trả HTTP **400** `{ error: "password_too_short" }` nếu người dùng nhập 1–7 ký tự.
   - UI `ShareSheet` báo lỗi ngay dưới ô mật khẩu và khóa nút tạo liên kết khi mật khẩu < 8 ký tự.
5. **Vỏ app ngoại tuyến (Offline App Shell)**:
   - Thêm trang `/offline` (`app/offline/page.tsx` + `components/shell/offline-shell-screen.tsx`) dùng đúng token giao diện, không gọi `/api/*`, hiển thị số bản ghi chưa gửi từ IndexedDB (`countPendingUploads()`) và nút Thử lại.
   - Nâng cấp Service Worker (`app/sw.js/route.ts`) pre-cache `/offline` vào bộ đệm theo mã build (`noteim-shell-<BUILD_VERSION>`) với `credentials: "omit"`, dọn cache cũ khi cập nhật, và **vẫn tuyệt đối không cache** `/api/*`, `/api/data/*`, `/api/public/*`, `/p/*`, `/login`, `/join/*`, hay phản hồi có `Set-Cookie` / `Authorization` / `private` / `no-store`.
6. **Kiểm lại hướng dẫn cài iPhone**:
   - Đã kiểm tự động trên Playwright viewport 390px giả lập iPhone Safari UA: `pwa-ios-install-banner` hiện rõ hướng dẫn Chia sẻ → Thêm vào Màn hình chính, không tràn ngang (`scrollWidth <= clientWidth`), đóng được. Thiết bị iPhone thật ghi ở mục **CHƯA kiểm**.
7. **Bộ test hồi quy đầy đủ cho từng mục**:
   - `tests/e2e/p1-00.spec.ts` kiểm 401 (chưa đăng nhập), 403 (`TERMS_REQUIRED` và người thường vào `/api/admin/metrics`), 404 (share ID không tồn tại), 400 (`password_too_short`), ẩn/hiện tiêu đề & tên người nói, vỏ offline + `/sw.js`, iPhone install banner, xuất JSON + xóa tài khoản (xóa file R2), và `/admin` chi phí/lỗi/cảnh báo trên cả 2 viewport `phone` (390px) & `desktop` (1280px).
   - `scripts/db-test.mjs` (mục `5g`) kiểm cột mới, quyền CRUD `noteim_app` trên 30/30 bảng, và bài test chéo tháng `COALESCE(processing_started_at, created_at)` (tạo tháng 11, xử lý tháng 12 → tháng 11 = 0s, tháng 12 = 600s).
8. **(M1) Tự xuất dữ liệu JSON & tự xóa tài khoản**:
   - `GET /api/data/export` (`lib/data/server/export.ts`) trả file tải xuống JSON (`Content-Disposition: attachment`, `Cache-Control: no-store`) gồm thông tin người dùng, hạn mức, buổi ghi, bản chữ, tóm tắt, việc cần làm, thư mục, liên hệ, từ vựng, danh sách liên kết chia sẻ an toàn (không lộ `password_hash`), đồng thời ghi `audit_log` (`account_exported`).
   - `DELETE /api/data/me` (`lib/data/server/account.ts`) lấy toàn bộ `audio_path` hợp lệ của người dùng, xóa file trên R2 (`deleteObjectSafe`), xóa dòng `users` (cascade dọn toàn bộ dữ liệu liên quan), giữ lại dòng `audit_log` (`account_deleted`, kèm số buổi & số file âm thanh đã xóa).
   - UI `components/settings/privacy-section.tsx` yêu cầu nhập rõ chữ xác nhận (`XÓA`), xóa xong gọi NextAuth `signOut({ callbackUrl: "/welcome" })` để xóa sạch cookie phiên.
9. **(M7) Trang `/admin` theo dõi chi phí AI theo ngày, số lỗi & cảnh báo vượt ngưỡng**:
   - Thêm bảng `noteim.ai_usage_events` và module `lib/data/server/ai-usage.ts`, nối ghi nhận token Gemini (`lib/data/server/gemini.ts`, `lib/data/server/summarize.ts`) và số giây Soniox (`lib/data/server/asr-pipeline.ts`), **không lưu văn bản hay PII**.
   - Thêm `GET /api/admin/metrics` (bảo vệ bằng `ADMIN_EMAILS`, trả 401/403/200) tổng hợp 14 ngày gần nhất theo ngày VN và tổng 30 ngày.
   - Ngưỡng cảnh báo cấu hình qua biến môi trường (`.env.example`), mặc định thấp so với trần tổng 5 USD của Hoang:
     - `ADMIN_DAILY_COST_WARN_USD=0.50`
     - `ADMIN_MONTHLY_COST_WARN_USD=3.50`
     - `ADMIN_DAILY_ERROR_WARN_COUNT=10`
   - Giao diện `/admin` (`components/admin/admin-screen.tsx`) bổ sung dải cảnh báo vượt ngưỡng (`data-testid="admin-alerts"`) và tab **Chi phí AI** (`data-testid="admin-costs-panel"`) hiển thị 3 thẻ tổng quan + bảng theo ngày.

### 2. Quyết định khác kế hoạch hoặc bổ sung nhỏ

- `tests/e2e/p0-03a.spec.ts` dòng 197 được cập nhật để phản ánh hành vi mới ở mục #3: liên kết chia sẻ mặc định nay ẩn tiêu đề thật thành `"Ghi chú được chia sẻ"` thay vì hiện `secretTitle`.
- `lib/data/server/ai-usage.ts` chạy 2 truy vấn tổng hợp tuần tự với ép kiểu `::timestamptz` rõ ràng để tương thích hoàn hảo với cả PGlite (1 kết nối) lẫn Supabase Postgres.
- Đơn giá tham chiếu ước tính chi phí đặt trong `lib/data/server/ai-usage.ts` (Gemini Flash-Lite `$0.10 / 1M` input + `$0.40 / 1M` output; Soniox `$0.106 / giờ`) và hiển thị rõ ghi chú "ước tính" trên UI `/admin`.

### 3. Kết quả cổng kiểm thử (số liệu thật)

| Cổng | Kết quả | Chi tiết |
| --- | --- | --- |
| `pnpm lint` | **Đạt** | 0 lỗi, 0 cảnh báo; `check-rules.mjs` (4 điều cấm) sạch |
| `pnpm typecheck` | **Đạt** | `tsc --noEmit` 0 lỗi |
| `pnpm i18n:check` | **Đạt** | Đủ 3 file `vi` / `en` / `ko` khớp 100% khóa, không lỗi ICU |
| `pnpm db:test` | **Đạt** | 9/9 migration dưới role `noteim_app`, 30/30 bảng đủ quyền `SELECT/INSERT/UPDATE/DELETE`, mục `5g` kiểm cột P1.0 + CRUD `ai_usage_events` + hạn mức chéo tháng `processing_started_at` |
| `pnpm build` | **Đạt** | Next.js 16.4.6 production build sạch (28 trang tĩnh/động, gồm `/offline`, `/api/terms`, `/api/admin/metrics`) |
| Playwright E2E (`phone` + `desktop`) | **Đạt** | Bộ chính (`p1-00`, `p0-01`, `p0-03a`, `p0-03b`, `smoke`): **38 đạt / 2 bỏ qua đúng thiết kế (cử chỉ chạm chỉ chạy ở `phone`) / 0 lỗi**. Bộ `p0-04` (`BETA_INVITE_ONLY=1` + `ADMIN_EMAILS`): **6/6 đạt** (chạy cùng `p0-03b` + `smoke` = **20 đạt / 2 bỏ qua / 0 lỗi**) |

### 4. Migration DB (CHƯA áp lên prod)

- **File**: `drizzle/0008_glossy_talon.sql` (sinh bởi `drizzle-kit`, đã bổ sung `GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "noteim"."ai_usage_events" TO "noteim_app"`).
- **Tóm tắt thay đổi**:
  1. Tạo bảng `noteim.ai_usage_events` + 2 index (`ai_usage_events_created_idx`, `ai_usage_events_provider_created_idx`) + `GRANT SELECT, INSERT, UPDATE, DELETE` cho `"noteim_app"`.
  2. Thêm cột `noteim.sessions.processing_started_at timestamptz` (nullable, không khóa bảng lâu).
  3. Thêm 2 cột `noteim.share_links.show_title boolean DEFAULT false NOT NULL` và `show_speakers boolean DEFAULT false NOT NULL`.
- **Rủi ro**: Thấp — hoàn toàn cộng thêm (additive), không xóa/đổi kiểu cột cũ; các `share_links` cũ tự động nhận `false` (an toàn hơn về quyền riêng tư).
- **Cách hoàn tác (Rollback SQL)**:
  ```sql
  DROP TABLE IF EXISTS "noteim"."ai_usage_events";
  ALTER TABLE "noteim"."share_links" DROP COLUMN IF EXISTS "show_speakers";
  ALTER TABLE "noteim"."share_links" DROP COLUMN IF EXISTS "show_title";
  ALTER TABLE "noteim"."sessions" DROP COLUMN IF EXISTS "processing_started_at";
  ```

### 5. CHƯA kiểm

- **Thiết bị di động thật (iPhone Safari / Android Chrome)**: Chưa thử cài PWA lên màn hình chính bằng tay, chưa bật chế độ máy bay trên điện thoại thật để mở vỏ `/offline` từ biểu tượng màn hình chính.
- **Gemini API thật & Soniox API thật**: Các bài kiểm thử E2E chạy với `GEMINI_FAKE=1` và `SONIOX_FAKE=1`; chưa đo số token trả về từ `usageMetadata` của Gemini thật và chưa đối chiếu hóa đơn thật của Soniox/Gemini với ước tính trên `/admin`.
- **Vercel & Supabase prod thật**: Chưa áp migration `0008_glossy_talon.sql` lên Supabase prod, chưa kiểm xóa file trên Cloudflare R2 thật khi tự xóa tài khoản.

### 6. Danh sách việc Hoang cần tự thử trên điện thoại (sau khi merge & áp migration)

1. **Điều khoản & API**: Đăng nhập bằng 1 tài khoản mới chưa đồng ý điều khoản → xác nhận không vào được dữ liệu cho đến khi tick đồng ý; sau khi đồng ý thì dùng bình thường.
2. **Chia sẻ công khai & mật khẩu**:
   - Mở 1 buổi đã có tên người nói → bấm Chia sẻ bằng liên kết → xác nhận 2 công tắc **Hiện tiêu đề buổi ghi âm** và **Hiện tên người nói** mặc định TẮT.
   - Thử nhập mật khẩu 7 ký tự → thấy báo lỗi đỏ và nút Tạo liên kết bị khóa; nhập 8 ký tự → tạo được.
   - Mở link vừa tạo trên trình duyệt ẩn danh → xác nhận tiêu đề hiển thị là **"Ghi chú được chia sẻ"** và không lộ tên người nói thật. Sau đó tạo link mới bật cả 2 công tắc → xác nhận hiện đủ tiêu đề và tên.
3. **Vỏ app offline & hướng dẫn cài iPhone**:
   - Mở app bằng Safari trên iPhone thật → kiểm banner hướng dẫn bấm **Chia sẻ → Thêm vào Màn hình chính**; cài lên màn hình chính.
   - Bật chế độ máy bay trên điện thoại → mở lại biểu tượng Noteim → xác nhận mở được màn hình ngoại tuyến sạch đẹp (không trang trắng lỗi mạng), có nút Thử lại.
4. **Xuất dữ liệu & tự xóa tài khoản (dùng tài khoản phụ để thử)**:
   - Vào Cài đặt → Quyền riêng tư → bấm **Xuất dữ liệu** → kiểm file JSON tải về có đủ buổi, bản chữ, tóm tắt.
   - Bấm **Xóa tài khoản**, nhập `XÓA` để xác nhận → xác nhận bị đăng xuất về `/welcome` và file âm thanh của tài khoản phụ đó đã biến mất khỏi R2.
5. **Trang `/admin` chi phí AI**:
   - Mở `/admin` bằng email nằm trong `ADMIN_EMAILS` → kiểm tab **Chi phí AI** hiển thị 3 thẻ tổng quan (ngưỡng mặc định `$0.50/ngày`, `$3.50/30 ngày`, `10 lỗi/ngày`) và bảng theo ngày không bị vỡ bố cục trên màn 390px.

---

## Phase 1.1 — Geo-Voice Note (đóng dấu vị trí tùy chọn khi ghi âm)

- **Nhánh**: `p1/01-geo-voice`
- **PR nháp**: [#108](https://github.com/lehoang81-hub/Noteim/pull/108)
- **Trạng thái**: Hoàn thành đủ 4 bước commit + toàn bộ cổng kiểm thử, **chưa merge, chưa áp migration lên prod** — dừng chờ duyệt.

### 1. Làm được gì (đủ 7 hạng mục yêu cầu)

1. **Schema & migration `0009_yellow_wallow.sql` (`drizzle-kit`)**:
   - Thêm 5 cột nullable vào `noteim.sessions`: `geo_lat` (`double precision`), `geo_lng` (`double precision`), `geo_accuracy_m` (`real`), `geo_captured_at` (`timestamptz`), `geo_label` (`text`).
   - Thêm cột `geo_tagging_enabled` (`boolean NOT NULL DEFAULT false`) vào `noteim.users`.
   - Kèm `GRANT SELECT, INSERT, UPDATE, DELETE` cho `"noteim_app"` (bọc `DO $$ IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'noteim_app')` như migration `0008`), kiểm qua `pnpm db:test` mục `5h`.
2. **Cài đặt "Đóng dấu vị trí khi ghi âm" (mặc định TẮT)**:
   - Thêm công tắc `Switch` mặc định TẮT trong [`components/settings/recording-section.tsx`](file:///home/antigravity/lehoang81-hub/Noteim/components/settings/recording-section.tsx) kèm mô tả ngắn: vị trí chỉ lấy một lần lúc bắt đầu ghi, không theo dõi liên tục, không chia sẻ công khai và không gửi AI.
   - Bật/tắt qua `PATCH /api/data/me` lưu vào `users.geo_tagging_enabled` và ghi `audit_log` (`geo_setting_changed`, `meta: { enabled }`).
3. **Lấy tọa độ một lần khi bắt đầu ghi (không chặn ghi, tương thích hàng chờ offline)**:
   - Tạo [`lib/geo/capture.ts`](file:///home/antigravity/lehoang81-hub/Noteim/lib/geo/capture.ts): `captureGeoOnce(8000)` gọi `navigator.geolocation.getCurrentPosition` duy nhất 1 lần (timeout 8 giây), trả `null` âm thầm khi bị từ chối/hết giờ/không hỗ trợ — không bao giờ chặn ghi hay báo lỗi dọa người dùng.
   - Gắn vào `beginRecording` và `finishRecording` trong [`components/record/record-screen.tsx`](file:///home/antigravity/lehoang81-hub/Noteim/components/record/record-screen.tsx) (chỉ gọi khi `geo_tagging_enabled === true`). Khi tắt công tắc, tuyệt đối không gọi `navigator.geolocation`.
   - Tương thích hàng chờ offline: lưu tạm dấu vị trí gắn với `sessionId` (`savePendingGeo`) và tự động đồng bộ `PATCH /api/data/sessions/[id]/geo` trong [`lib/audio/upload-manager.ts`](file:///home/antigravity/lehoang81-hub/Noteim/lib/audio/upload-manager.ts) khi bản ghi chờ gửi tải xong lúc có mạng lại.
4. **Validation máy chủ & quyền chủ buổi**:
   - Tạo [`lib/data/server/geo-schema.ts`](file:///home/antigravity/lehoang81-hub/Noteim/lib/data/server/geo-schema.ts) validate Zod (`geo_lat` `-90..90`, `geo_lng` `-180..180`, `geo_accuracy_m >= 0`, `geo_captured_at` hợp lệ, `geo_label` tối đa 120 ký tự), áp dụng cho `POST /api/data/sessions`, `PATCH /api/data/sessions/[id]`, và route mới [`app/api/data/sessions/[id]/geo/route.ts`](file:///home/antigravity/lehoang81-hub/Noteim/app/api/data/sessions/[id]/geo/route.ts) (`PATCH` cập nhật, `DELETE` xóa sạch cả 5 cột).
   - Chỉ chủ buổi mới đọc/ghi/xóa được (401 chưa đăng nhập, 403 chưa đồng ý điều khoản hoặc người khác, 404 không thấy buổi).
5. **Hiển thị ở chi tiết buổi**:
   - [`components/session/detail/session-detail.tsx`](file:///home/antigravity/lehoang81-hub/Noteim/components/session/detail/session-detail.tsx) hiện dòng vị trí (`data-testid="session-geo-row"`) hiển thị `geo_label` hoặc tọa độ làm tròn 5 chữ số thập phân + liên kết **"Mở bản đồ"** bên ngoài (`target="_blank" rel="noopener noreferrer"`, không nhúng bản đồ bên thứ ba, không thêm thư viện bản đồ) + nút **"Xóa vị trí"** xóa sạch cả 5 cột.
6. **Quyền riêng tư (bắt buộc)**:
   - DTO chia sẻ công khai (`lib/data/server/share.ts`) không chứa bất kỳ trường `geo_*` nào (đã kiểm test).
   - Luồng Gemini (`summarize.ts`, `gemini.ts`) và Soniox (`asr-pipeline.ts`) không nhận hay gửi bất kỳ trường `geo_*` nào.
   - Xóa buổi hoặc xóa tài khoản tự động xóa sạch vị trí (cùng dòng `sessions`); `GET /api/data/export` của chính chủ có đủ 5 trường `geo_*` của họ.
   - Ghi `audit_log` (`geo_setting_changed`) khi bật/tắt công tắc.
   - Cập nhật trang `/privacy` bản nháp 3 ngôn ngữ (`vi`/`en`/`ko`) bổ sung mục **5. Dữ liệu vị trí (tùy chọn, mặc định tắt)**.
7. **Test E2E (`tests/e2e/p1-01.spec.ts`, `phone` + `desktop`)**:
   - Mock geolocation của Playwright: tắt công tắc → 0 lần gọi; bật + cho phép → 1 lần gọi lấy đúng tọa độ; bật + từ chối → vẫn ghi bình thường, không lỗi; 401/403/404, validate Zod 400, trang chia sẻ không lộ tọa độ, export chính chủ có tọa độ, xóa vị trí trên UI, và kiểm mục `/privacy`.

### 2. Quyết định khác kế hoạch hoặc bổ sung nhỏ

- Lưu công tắc cài đặt trực tiếp bằng cột `users.geo_tagging_enabled boolean NOT NULL DEFAULT false` (thay vì nhét vào JSONB `listening_prefs`) để rõ ràng ngữ nghĩa, có mặc định cứng ở tầng DB và dễ kiểm bằng `db:test`.
- Bổ sung thêm route chuyên biệt `PATCH / DELETE /api/data/sessions/[id]/geo` song song với `PATCH /api/data/sessions/[id]` để thao tác xóa sạch 5 cột vị trí tường minh, an toàn và tách biệt trong hàng chờ đồng bộ offline.

### 3. Kết quả cổng kiểm thử (số liệu thật)

| Cổng | Kết quả | Chi tiết |
| --- | --- | --- |
| `pnpm lint` | **Đạt** | 0 lỗi, 0 cảnh báo; `check-rules.mjs` (4 điều cấm) sạch |
| `pnpm typecheck` | **Đạt** | `tsc --noEmit` 0 lỗi |
| `pnpm i18n:check` | **Đạt** | 1741 khóa khớp 100% `vi` / `en` / `ko` |
| `pnpm db:test` | **Đạt** | 10/10 migration dưới role `noteim_app`, 30/30 bảng đủ quyền `SELECT/INSERT/UPDATE/DELETE`, mục `5h` kiểm 6 cột P1.1 + CRUD xóa sạch 5 cột `geo_*` |
| `pnpm build` | **Đạt** | Next.js 16.4.6 production build sạch (gồm route mới `/api/data/sessions/[id]/geo`) |
| Playwright E2E (`phone` + `desktop`) | **Đạt** | Bộ `p1-01` + `p1-00` + `p0-03a` + `p0-03b` + `smoke`: **32 đạt / 2 bỏ qua đúng thiết kế (cử chỉ chạm chỉ chạy ở `phone`) / 0 lỗi** (riêng `p1-01.spec.ts`: **6/6 đạt**) |

### 4. Migration DB (CHƯA áp lên prod)

- **File**: `drizzle/0009_yellow_wallow.sql` (sinh bởi `drizzle-kit`, đã kèm `GRANT SELECT, INSERT, UPDATE, DELETE` cho `"noteim_app"`).
- **Tóm tắt**: Thêm 5 cột nullable `geo_lat`, `geo_lng`, `geo_accuracy_m`, `geo_captured_at`, `geo_label` vào `noteim.sessions`; thêm `geo_tagging_enabled boolean DEFAULT false NOT NULL` vào `noteim.users`.
- **Rủi ro**: Thấp — hoàn toàn cộng thêm (additive), không đổi hay xóa cột cũ; mọi người dùng cũ tự nhận `geo_tagging_enabled = false`.
- **SQL hoàn tác (Rollback)**:
  ```sql
  ALTER TABLE "noteim"."sessions" DROP COLUMN IF EXISTS "geo_label";
  ALTER TABLE "noteim"."sessions" DROP COLUMN IF EXISTS "geo_captured_at";
  ALTER TABLE "noteim"."sessions" DROP COLUMN IF EXISTS "geo_accuracy_m";
  ALTER TABLE "noteim"."sessions" DROP COLUMN IF EXISTS "geo_lng";
  ALTER TABLE "noteim"."sessions" DROP COLUMN IF EXISTS "geo_lat";
  ALTER TABLE "noteim"."users" DROP COLUMN IF EXISTS "geo_tagging_enabled";
  ```

### 5. CHƯA kiểm

- **GPS thật trên điện thoại thật (iPhone Safari / Android Chrome)**: Chưa thử hộp thoại xin quyền vị trí thật của hệ điều hành iOS/Android, độ chính xác GPS trong nhà/ngoài trời, và hành vi timeout 8 giây khi mất tín hiệu GPS thật.
- **Mở ứng dụng bản đồ gốc từ nút "Mở bản đồ"**: Chưa bấm thử liên kết `maps.google.com` trên Safari iOS / Chrome Android thật.
- **Vercel & Supabase prod thật**: Chưa áp migration `0009_yellow_wallow.sql` lên Supabase prod.

### 6. Danh sách việc Hoang cần tự thử trên điện thoại (sau khi merge & áp migration)

1. Vào **Cài đặt → Ghi âm**: xác nhận công tắc **"Đóng dấu vị trí khi ghi âm"** đang ở trạng thái **TẮT** mặc định.
2. Ghi thử 1 buổi khi công tắc đang **TẮT** → xác nhận trình duyệt KHÔNG hiện hộp thoại xin quyền vị trí; buổi tạo ra không có dòng vị trí.
3. Bật công tắc **"Đóng dấu vị trí khi ghi âm"**, thử ghi 1 buổi và bấm **Từ chối** quyền vị trí → xác nhận vẫn ghi và lưu bình thường, không có thông báo lỗi dọa người dùng.
4. Cấp quyền vị trí cho trình duyệt, ghi 1 buổi mới → mở chi tiết buổi xác nhận hiện tọa độ làm tròn 5 chữ số; bấm **"Mở bản đồ"** mở đúng điểm trên ứng dụng bản đồ; tạo link chia sẻ công khai và mở ẩn danh xác nhận **không lộ tọa độ**; quay lại chi tiết buổi bấm **"Xóa vị trí"** → dòng vị trí biến mất.
5. Mở `/privacy` kiểm mục **5. Dữ liệu vị trí** trong cả 3 ngôn ngữ (vi/en/ko).


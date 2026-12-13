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


---

## Phase 1.2 — Vá nợ review P1.1 & Khung đầu ra có cấu trúc (`session_outputs` + `action_items`)

- **Nhánh**: `p1/02-session-outputs`
- **PR nháp**: #109 (`https://github.com/lehoang81-hub/Noteim/pull/109`)
- **Ngày hoàn tất kiểm thử cục bộ**: 2026-12-09

### 1. Làm được gì

#### Phần A — Vá nợ từ review P1.1
1. **A1 — Validate đủ cặp tọa độ (`geo_lat` & `geo_lng`)**: Thêm kiểm tra `.refine` (`hasValidGeoPair`) trong `lib/data/server/geo-schema.ts` và áp dụng cho cả `POST /api/data/sessions`, `PATCH /api/data/sessions/[id]`, và `PATCH /api/data/sessions/[id]/geo`: nếu gửi một trong hai giá trị mà thiếu giá trị còn lại thì trả `400`.
2. **A2 — Xóa vị trí chờ gửi khi đăng xuất**: Thêm `clearAllPendingGeo()` trong `lib/geo/capture.ts` và gọi khi đăng xuất (`components/auth/sign-out-button.tsx`), xóa khóa `localStorage` `"noteim-geo-pending"`.
3. **A3 — Xóa sạch 5 cột `geo_*` khi xóa mềm buổi**: Cập nhật `removeSession` (`lib/data/server/sessions.ts`) để đặt `geoLat/geoLng/geoAccuracyM/geoCapturedAt/geoLabel = null` ngay lúc xóa mềm buổi. Đã rà soát toàn bộ `app/api/cron/` và xác nhận hiện chưa có job xóa hẳn buổi đã xóa mềm (không tự ý thêm retention mới, ghi rõ ở mục **Quyết định cần Hoang** bên dưới).
4. **A4 — Test hồi quy A1–A3**: Bổ sung kịch bản kiểm tra A1–A3 vào `tests/e2e/p1-01.spec.ts`.

#### Phần B — Khung đầu ra có cấu trúc (`session_outputs`)
1. **B1 — Bảng `noteim.session_outputs` & migration `0010_burly_the_order.sql`**:
   - Cột: `id` (`uuid`, PK), `session_id` (FK `noteim.sessions.id` `ON DELETE CASCADE`), `user_id` (FK `noteim.users.id` `ON DELETE CASCADE`), `kind` (`text`), `data` (`jsonb`), `version` (`integer`), `input_hash` (`text`), `status` (`text`: `pending|ready|failed`), `error_code` (`text`, nullable), `created_at`, `updated_at`.
   - Index `(session_id, kind)`.
   - Có `GRANT SELECT, INSERT, UPDATE, DELETE` cho role `noteim_app` (bọc kiểm tra tồn tại role tương thích PGlite & Supabase). Kiểm tra CRUD + cascade xóa buổi trong `scripts/db-test.mjs` mục `5i` (31/31 bảng đủ quyền).
2. **B2 — API chỉ dành cho chủ buổi (`401`/`403`/`404` có test)**:
   - `GET /api/data/sessions/[id]/outputs`: liệt kê đầu ra của buổi kèm `used_count` và `limit` theo gói.
   - `POST /api/data/sessions/[id]/outputs` (body `{ kind }`): tạo theo yêu cầu, cache theo `input_hash = sha256(bản chữ hiện tại + kind + version)`: nếu đã có bản `ready` cùng hash thì trả lại ngay (`cached: true`), không gọi Gemini và không trừ lượt. Hạn mức đọc từ `PLAN_LIMITS.outputsPerSession` trong `lib/data/server/monthly-quota.ts` (Free: `3` lượt/buổi, Pro: không giới hạn); vượt hạn mức trả `429 OUTPUT_QUOTA_EXCEEDED`.
   - `DELETE /api/data/sessions/[id]/outputs/[outputId]`: xóa đầu ra thuộc chính chủ, kiểm tra UUID hợp lệ (`404` khi không tồn tại).
3. **B3 — Kind đầu tiên `"action_items"` & registry mở rộng**:
   - Schema Zod trong `lib/outputs/types.ts`: `{ items: [{ task, owner|null, due_date|null (YYYY-MM-DD), source_segment_ids[], needs_confirmation[] }] }`.
   - Registry `OUTPUT_REGISTRY` trong `lib/data/server/outputs-ai.ts` ánh xạ `kind -> { version, schema, responseSchema, systemPrompt, generate }` giúp thêm kind mới ở các phase sau dễ dàng.
4. **B4 — AI Gemini JSON mode + Validator xác định**:
   - Dùng lại `geminiJsonCall` trong `lib/data/server/gemini.ts` (`temperature: 0.1`, JSON mode, tự ghi `ai_usage_events`).
   - Chỉ gửi các đoạn bản chữ (`[id] speaker_id: text`) — KHÔNG gửi vị trí, tiêu đề buổi hay thông tin cá nhân khác cho Gemini.
   - Thử lại tối đa 1 lần khi Gemini lỗi hoặc JSON/Zod hỏng; nếu vẫn lỗi thì lưu `status = "failed"` kèm `error_code`, không làm hỏng buổi và không trừ lượt thành công.
   - Validator xác định (`validateActionItemsOutput`): kiểm tra `owner` và số liệu có xuất hiện trong bản chữ gốc hay không, kiểm tra `due_date` đúng `YYYY-MM-DD`, lọc `source_segment_ids` chỉ giữ ID có thật; mọi trường thiếu hoặc không có căn cứ đều đặt `null` và đưa vào `needs_confirmation`.
5. **B5 — Giao diện tab "Đầu ra" (`vi`/`en`/`ko`)**:
   - Thêm tab **"Đầu ra"** (`components/session/detail/outputs-tab.tsx`) vào `session-detail.tsx`.
   - Có nút **"Tạo danh sách việc cần làm"**, hiển thị số lượt đã dùng theo gói, trạng thái đang tạo / rỗng / lỗi / thử lại, nút **Sao chép** và **Xóa**, hiển thị nhãn **"Cần xác nhận"** cho trường `null` và cảnh báo khi số liệu cần xác nhận. Ẩn hoàn toàn các kind chưa làm (không có nút chết). Đủ chuỗi `vi`/`en`/`ko` (có ICU plural tiếng Anh).
6. **B6 — Quyền riêng tư & audit**:
   - Trang chia sẻ công khai (`/api/public/share/[shareId]`) KHÔNG trả `outputs` (DTO danh sách trắng giữ nguyên).
   - Export JSON chính chủ (`GET /api/data/export`) CÓ danh sách `outputs` của từng buổi.
   - Xóa buổi hoặc xóa tài khoản tự động xóa `session_outputs` theo `ON DELETE CASCADE`.
   - Ghi `audit_log` cho `output_created` và `output_deleted`.

### 2. Quyết định khác kế hoạch

- Không có sai lệch về phạm vi hay dữ liệu. Riêng hạn mức gói Free đặt tại `PLAN_LIMITS.outputsPerSession = 3` lượt tạo mới mỗi buổi (Pro = không giới hạn), tương đồng với `mindmapPerSession = 3` từ P0.2, tập trung tại một chỗ trong `lib/data/server/monthly-quota.ts` để dễ điều chỉnh sau này.

### 3. Kết quả cổng kiểm thử (số liệu thật)

| Cổng | Kết quả | Chi tiết |
|---|---|---|
| `pnpm lint` | **Đạt** | `eslint` 0 lỗi 0 cảnh báo; `scripts/check-rules.mjs` ("Bốn điều cấm: sạch") |
| `pnpm typecheck` | **Đạt** | `tsc --noEmit` 0 lỗi |
| `pnpm i18n:check` | **Đạt** | Đủ 3 ngôn ngữ `vi`/`en`/`ko`, khớp khóa 100% |
| `pnpm db:test` | **Đạt** | 11/11 migration sạch dưới role `noteim_app` (kể cả `0010_burly_the_order.sql`), 31/31 bảng đủ quyền CRUD, mục `5i` (`session_outputs` CRUD + cascade xóa buổi) đạt |
| `pnpm build` | **Đạt** | `NEXT_PUBLIC_AUTH_FAKE=1 NEXT_PUBLIC_DATA_SOURCE=remote next build` thành công, có đủ route `/api/data/sessions/[id]/outputs` và `/api/data/sessions/[id]/outputs/[outputId]` |
| Playwright E2E (`phone` 390px + `desktop` 1280px, `GEMINI_FAKE=1`) | **32 đạt / 2 bỏ qua / 0 lỗi** | Chạy `p1-02.spec.ts` (**4/4 đạt**), `p1-01.spec.ts` (**8/8 đạt**, gồm vá nợ A1–A3), `p1-00.spec.ts` (**8/8 đạt**), `p0-03a.spec.ts` (**4/4 đạt**), `smoke.spec.ts` (**8 đạt / 2 bỏ qua cử chỉ điện thoại trên desktop**) |

### 4. Migration (CHƯA áp lên prod)

- **File**: `drizzle/0010_burly_the_order.sql` (sinh bằng `drizzle-kit generate`, có `GRANT SELECT, INSERT, UPDATE, DELETE` cho `"noteim_app"`).
- **Tóm tắt**: Tạo bảng `noteim.session_outputs` (`id`, `session_id`, `user_id`, `kind`, `data`, `version`, `input_hash`, `status`, `error_code`, `created_at`, `updated_at`), 2 khóa ngoại `ON DELETE CASCADE` tới `noteim.sessions` và `noteim.users`, index `session_outputs_session_kind_idx` trên `(session_id, kind)`, và cấp quyền CRUD cho `noteim_app`.
- **Rủi ro**: Thấp — hoàn toàn cộng thêm (additive), không chạm bảng/cột cũ.
- **SQL hoàn tác (Rollback)**:
  ```sql
  DROP INDEX IF EXISTS "noteim"."session_outputs_session_kind_idx";
  DROP TABLE IF EXISTS "noteim"."session_outputs";
  ```

### 5. CHƯA kiểm

- **Gemini API thật**: Toàn bộ kiểm thử E2E chạy với `GEMINI_FAKE=1`; chưa gọi Gemini API thật trên môi trường thật.
- **Chất lượng trích việc trên bản chữ tiếng Việt/Anh/Hàn thật**: Chưa đo độ chính xác thực tế của prompt `action_items` trên bản ghi hội thoại dài, nhiều người nói, nói lấp lửng ngày hẹn hoặc nhiều con số.
- **Vercel & Supabase prod thật**: Chưa áp migration `0010_burly_the_order.sql` lên Supabase prod.

### 6. Quyết định cần Hoang

- **Thời hạn dọn hẳn buổi đã xóa mềm (`deleted_at IS NOT NULL`)**: Qua rà soát `app/api/cron/` ở phần A3, hiện tại **chưa có cron job nào xóa hẳn** các buổi đã xóa mềm. Khi người dùng xóa buổi, hệ thống đã xóa file âm thanh trên R2 và (từ P1.2) xóa sạch 5 cột `geo_*`, nhưng **tiêu đề, bản chữ (`transcript_segments`), tóm tắt (`session_details`) và đầu ra (`session_outputs`) vẫn được giữ vô thời hạn** trong DB với `deleted_at IS NOT NULL`.
  - **Đề xuất**: Chốt thời hạn lưu giữ thùng rác (ví dụ **30 ngày** sau `deleted_at`) rồi bổ sung cron dọn hẳn (`DELETE FROM noteim.sessions WHERE deleted_at < now() - interval '30 days'`, cascade dọn toàn bộ dữ liệu con) ở phase tiếp theo sau khi Hoang xác nhận thời hạn mong muốn (7 / 30 / 90 ngày).

### 7. Danh sách việc Hoang cần tự thử trên điện thoại (sau khi merge & áp migration)

1. Mở một buổi ghi âm thật của bạn có bản chữ, chuyển sang tab **"Đầu ra"**.
2. Bấm **"Tạo danh sách việc cần làm"** → kiểm tra danh sách việc trích ra bằng Gemini thật:
   - Việc nào không nói rõ người phụ trách hoặc ngày cụ thể có hiện đúng nhãn **"Cần xác nhận"** thay vì tự đoán hay không.
   - Kiểm tra bố cục trên màn hình điện thoại (không bị tràn ngang, dễ đọc).
3. Bấm **"Tạo danh sách việc cần làm"** thêm một lần nữa ngay lập tức (không sửa bản chữ) → xác nhận trả lại kết quả cũ ngay (toast báo dùng lại kết quả đã lưu) và **không tăng** số lượt đã dùng.
4. Bấm **"Sao chép"** và dán thử vào Zalo/Notes xem định dạng gọn gàng chưa.
5. Tạo link chia sẻ công khai của buổi đó và mở ở trình duyệt ẩn danh → xác nhận **không lộ** tab/nội dung Đầu ra.
6. Quay lại chi tiết buổi, bấm biểu tượng thùng rác để xóa đầu ra → xác nhận xóa sạch và hiện lại trạng thái rỗng.

---

## Phase 1.3 — Dọn thùng rác 30 ngày & Intent Router (`expense`, `poi`, `incident`)

- **Nhánh**: `p1/03-intent-router`
- **PR nháp**: #110 (`https://github.com/lehoang81-hub/Noteim/pull/110`)
- **Ngày hoàn tất kiểm thử cục bộ**: 2026-12-09

### 1. Làm được gì

#### Phần A — Dọn thùng rác 30 ngày & vá nợ
1. **A1 — Cron dọn thùng rác tự động**: Bổ sung [`purgeExpiredTrashSessions`](lib/data/server/trash-purge.ts) vào cron hằng ngày sẵn có `/api/cron/audio-expiry` (không thêm lịch cron mới trong `vercel.json`, giữ tương thích Vercel Hobby). Thời hạn đọc qua biến môi trường `TRASH_RETENTION_DAYS` (mặc định `30` ngày), xử lý theo lô 200 buổi/lần. Xóa tệp âm thanh R2 trước bằng `deleteObjectStrict`; nếu R2 lỗi thì bỏ qua dòng đó (không xóa dòng DB khi âm thanh còn). Xóa hẳn dòng `noteim.sessions` để cascade dọn `transcript_segments`, `session_details`, `action_items`, `session_outputs`, `intents`, `share_links`. Ghi `audit_log` (`trash_purged`).
2. **A2 — Cập nhật `/privacy` 3 ngôn ngữ**: Hiện ứng dụng chưa có màn thùng rác riêng (chỉ xóa mềm kèm thanh Hoàn tác), đã cập nhật mục **3. Lưu trữ và thời hạn** trong `messages/vi.json`, `messages/en.json`, `messages/ko.json` nêu rõ buổi đã xóa giữ 30 ngày trong thùng rác rồi tự động xóa vĩnh viễn.
3. **A3 — Chặn thao tác trên buổi trong thùng rác (404)**: Cập nhật `getOwnedSessionRow(ctx, id, { allowDeleted })` (mặc định `false`) để trả `404` khi buổi có `deleted_at IS NOT NULL`, chặn tạo đầu ra, phân tích ý định, tạo link chia sẻ... trên buổi đã xóa mềm; chỉ `restoreSession` và `applySessionAction("restore")` bật `allowDeleted: true` để Hoàn tác hoạt động bình thường.
4. **A4 — Test hồi quy**: Mục `5j` trong `scripts/db-test.mjs` kiểm buổi xóa 31 ngày bị dọn sạch (kể cả cascade `session_outputs` và `share_links`), buổi xóa 29 ngày giữ lại, buổi chưa xóa không bị đụng tới, buổi R2 lỗi không bị xóa dòng DB; `tests/e2e/p1-03-trash.spec.ts` kiểm `CRON_SECRET` (`401`/`200`), `404` buổi trong thùng rác, và `/privacy`.

#### Phần B — Intent Router (`P1-03`)
1. **B1 & B5 — Bảng `noteim.intents` & API chủ buổi (`401`/`403`/`404`)**:
   - Tạo bảng riêng `noteim.intents` (`id`, `session_id` FK cascade, `user_id` FK cascade, `type`, `data` jsonb, `needs_confirmation` jsonb, `status`: `draft|confirmed|discarded`, `source_segment_ids`, `input_hash`, `created_at`, `updated_at`) + 3 index + `GRANT SELECT, INSERT, UPDATE, DELETE` cho `noteim_app` trong migration `drizzle/0011_petite_eternity.sql`.
   - API `GET/POST /api/data/sessions/[id]/intents` (`maxDuration = 60`, nhận `{ text?: string, segment_ids?: string[] }`, mặc định toàn buổi) và `PATCH/DELETE /api/data/sessions/[id]/intents/[intentId]`.
2. **B2 & B3 — 3 schema đầu (`expense`, `poi`, `incident`) + Gemini JSON mode + Validator xác định**:
   - Registry `INTENT_REGISTRY` trong `lib/data/server/intents-ai.ts` ánh xạ `type -> { version, schema, promptHint }`.
   - Một lời gọi Gemini JSON mode qua `geminiJsonCall` (`temperature: 0.1`, ghi `ai_usage_events`, retry 1 lần khi lỗi/JSON hỏng), chỉ gửi đoạn bản chữ — KHÔNG gửi vị trí, tiêu đề buổi hay thông tin cá nhân khác.
   - Validator xác định (`validateDetectedIntents` + `extractMentionedAmountsVnd`): chuẩn hóa số tiền tiếng Việt ("200 nghìn", "2 trăm k", "1,5 triệu" → số nguyên VND), xác minh số tiền, tên người (`payer`, `participants`), tên địa điểm (`poi.name`, `incident.location_text`), ngày ISO và `source_segment_ids` đều có căn cứ trong đoạn bản chữ gốc; thiếu hoặc sai đặt `null` và đưa vào `needs_confirmation`. `poi.use_session_geo` chỉ bật khi buổi có tọa độ, không tự đoán tọa độ.
3. **B4 — Hạn mức nguyên tử & cache theo hash**:
   - Dùng lại bộ đếm nguyên tử `share_rate_limits` của P1.2: trần gói Free `PLAN_LIMITS.intentsPerSession = 3` lượt gọi AI/buổi (Pro = không giới hạn), đếm mọi lần gọi AI (kể cả lỗi), xóa/bỏ ý định không trả lượt, request song song không vượt trần; thêm trần 40 lần/giờ mỗi người dùng cho mọi gói. Cache hit theo `input_hash` trả ngay, không gọi AI và không trừ lượt.
4. **B6 & B7 — Giao diện xác nhận & Quyền riêng tư**:
   - Thành phần `IntentsSection` (`components/session/detail/intents-section.tsx`) đặt trong tab **"Đầu ra"** của chi tiết buổi: nút **"Tìm việc cần chuyển đi"**, thẻ sửa từng trường theo từng loại, nhãn **"Cần xác nhận"** cho trường `null`, nút **"Xác nhận"** và **"Bỏ"**. Ẩn hoàn toàn mọi nút gửi sang ChiaMoney / Duongrung360 (không có nút chết). Đủ `vi`/`en`/`ko`.
   - Ý định không xuất hiện trong DTO chia sẻ công khai (`/api/public/share/[shareId]`), có trong export JSON chính chủ (`GET /api/data/export`), xóa cascade khi xóa buổi/tài khoản, ghi `audit_log` (`intent_created`, `intent_confirmed`, `intent_discarded`).

### 2. Quyết định khác kế hoạch (và lý do chọn bảng `noteim.intents`)

- **Chọn bảng riêng `noteim.intents` thay vì gộp vào `session_outputs`**: Mỗi ý định (`expense`, `poi`, `incident`) là một đối tượng độc lập có vòng đời riêng (`draft` → `confirmed` / `discarded`), người dùng sửa từng trường trực tiếp qua `PATCH /intents/[intentId]`, ghi `audit_log` riêng theo từng `intent_id`, và sẵn sàng làm khóa tham chiếu cho bảng `webhook_deliveries` / deep link `/r?intent=` ở Phase 1.4–1.5 mà không phải viết lại cấu trúc JSON lồng nhau.
- **Đặt khu vực "Tìm việc cần chuyển đi" trong tab "Đầu ra"**: Tránh tăng lên 7 tab gây chật chội trên màn hình điện thoại 390px, đồng thời giữ chung một nơi cho các đầu ra có cấu trúc của buổi ghi.

### 3. Kết quả cổng kiểm thử (số liệu thật)

| Cổng | Kết quả | Chi tiết |
|---|---|---|
| `pnpm lint` | **Đạt** | `eslint` 0 lỗi 0 cảnh báo; `scripts/check-rules.mjs` ("Bốn điều cấm: sạch") |
| `pnpm typecheck` | **Đạt** | `tsc --noEmit` 0 lỗi |
| `pnpm i18n:check` | **Đạt** | Đủ 3 ngôn ngữ `vi`/`en`/`ko`, khớp khóa 100% |
| `pnpm db:test` | **Đạt** | 12/12 migration sạch dưới role `noteim_app` (kể cả `0011_petite_eternity.sql`), 32/32 bảng đủ quyền CRUD, mục `5j` (dọn thùng rác 30 ngày) và `5k` (`intents` CRUD + cascade) đạt |
| `pnpm build` | **Đạt** | `NEXT_PUBLIC_AUTH_FAKE=1 NEXT_PUBLIC_DATA_SOURCE=remote next build` thành công, đủ route `/api/data/sessions/[id]/intents` và `/api/data/sessions/[id]/intents/[intentId]` |
| Playwright E2E (`phone` 390px + `desktop` 1280px, `GEMINI_FAKE=1`) | **44 đạt / 2 bỏ qua / 0 lỗi** | `p1-03.spec.ts` (**6/6 đạt**), `p1-03-trash.spec.ts` (**4/4 đạt**), `p1-02.spec.ts` (**6/6 đạt**), `p1-01.spec.ts` (**8/8 đạt**), `p1-00.spec.ts` (**8/8 đạt**), `p0-03a.spec.ts` (**4/4 đạt**), `smoke.spec.ts` (**8 đạt / 2 bỏ qua cử chỉ mobile trên desktop**) |

### 4. Migration (CHƯA áp lên prod)

- **File**: `drizzle/0011_petite_eternity.sql` (sinh bằng `drizzle-kit generate`, có `GRANT SELECT, INSERT, UPDATE, DELETE` cho `"noteim_app"`).
- **Tóm tắt**: Tạo bảng `noteim.intents` (`id`, `session_id`, `user_id`, `type`, `data`, `needs_confirmation`, `status`, `source_segment_ids`, `input_hash`, `created_at`, `updated_at`), 2 khóa ngoại `ON DELETE CASCADE` tới `noteim.sessions` và `noteim.users`, 3 index (`intents_session_idx`, `intents_session_hash_idx`, `intents_user_idx`), và cấp quyền CRUD cho `noteim_app`.
- **Rủi ro**: Thấp — hoàn toàn cộng thêm (additive), không chạm bảng/cột cũ.
- **SQL hoàn tác (Rollback)**:
  ```sql
  DROP INDEX IF EXISTS "noteim"."intents_user_idx";
  DROP INDEX IF EXISTS "noteim"."intents_session_hash_idx";
  DROP INDEX IF EXISTS "noteim"."intents_session_idx";
  DROP TABLE IF EXISTS "noteim"."intents";
  ```

### 5. CHƯA kiểm

- **Gemini API thật**: Toàn bộ kiểm thử E2E chạy với `GEMINI_FAKE=1`; chưa gọi Gemini API thật.
- **Chất lượng hiểu tiếng Việt nói thật**: Chưa kiểm độ chính xác thực tế của prompt Intent Router trên hội thoại nói lóng, chia tiền phức tạp nhiều người, hoặc địa danh ngắn/viết tắt.
- **Cron chạy thật trên Vercel**: Chưa chạy lịch cron hằng ngày `/api/cron/audio-expiry` trên môi trường Vercel prod thật và chưa áp migration `0011_petite_eternity.sql` lên Supabase prod.

### 6. Quyết định cần Hoang

- **Màn hình thùng rác riêng (tùy chọn)**: Hiện Noteim chỉ có xóa mềm + nút "Hoàn tác" ngay lúc xóa (và cron tự xóa vĩnh viễn sau `TRASH_RETENTION_DAYS = 30`). Nếu Hoang muốn người dùng xem lại và khôi phục buổi đã xóa trong vòng 30 ngày, có thể bổ sung trang `/trash` (hiển thị "Sẽ xóa vĩnh viễn sau N ngày") ở một phase sau.
- **Đặc tả endpoint bên ChiaMoney và Duongrung360**: Trước khi bước sang Phase 1.5, cần chốt cấu trúc payload/endpoint bên hai app đích (Phase 1.4 sẽ dựng nền webhook HMAC + chống SSRF trước).

### 7. Danh sách việc Hoang cần tự thử trên điện thoại (sau khi merge & áp migration)

1. Ghi âm một đoạn nói tự nhiên có cả chi tiêu, địa điểm và sự cố (ví dụ: *"Hôm nay Minh trả 2 trăm nghìn tiền cà phê ở Quán Cà Phê Sáng, chiều qua có sự cố ngập nước ở Ngã tư Hàng Xanh"*).
2. Mở chi tiết buổi → tab **"Đầu ra"** → kéo xuống mục **"Việc cần chuyển đi"** → bấm **"Tìm việc cần chuyển đi"**.
3. Kiểm tra các thẻ hiện ra bằng Gemini thật:
   - Trường nào không nói rõ (ví dụ ngày, mức độ sự cố) có hiện đúng nhãn **"Cần xác nhận"** thay vì tự đoán hay không.
   - Sửa một trường (ví dụ số tiền hoặc người trả) rồi bấm **"Xác nhận"** → trạng thái đổi sang **"Đã xác nhận"**; bấm **"Bỏ"** ở một thẻ khác → thẻ biến mất.
   - Kiểm tra bố cục trên màn hình điện thoại (không tràn ngang, không có nút ChiaMoney/Duongrung360).
4. Mở `/privacy` kiểm mục **3. Lưu trữ và thời hạn** có ghi rõ 30 ngày trong thùng rác rồi xóa vĩnh viễn.

---

## Phase 1.4 — Màn Thùng rác & Tích hợp Webhook ký HMAC, chống SSRF, Deep link `/r` (PR #111, nhánh `p1/04-integrations`)

### 1. Làm được gì

#### Phần A — Màn Thùng rác (`/settings/thung-rac`)
- **API chủ buổi (`401`/`403`/`404`)**:
  - `GET /api/data/trash`: liệt kê buổi đã xóa mềm của chính người dùng kèm số ngày còn lại (`days_left`, tính từ `TRASH_RETENTION_DAYS`, mặc định 30 ngày).
  - `DELETE /api/data/trash/[id]`: xóa vĩnh viễn ngay, dùng lại trực tiếp `hardDeleteSessionRow` từ `lib/data/server/trash-purge.ts` (xóa file âm thanh trên R2 trước bằng `deleteObjectStrict`, nếu R2 lỗi thì báo lỗi và giữ nguyên dòng DB; xóa DB cascade bản chữ, tóm tắt, đầu ra, ý định, link chia sẻ; ghi `audit_log`).
- **UI**: Mục **"Thùng rác"** trong Cài đặt (`components/settings/trash-section.tsx`, `/settings/thung-rac`), hiển thị *"Sẽ xóa vĩnh viễn sau N ngày"*, nút **"Khôi phục"** (gọi `restoreSession`) và **"Xóa vĩnh viễn ngay"** (có `ConfirmDialog`). Đủ 3 ngôn ngữ `vi`/`en`/`ko`.

#### Phần B — Tích hợp Webhook, chống SSRF, thử lại qua cron & Deep link `/r`
- **Schema & Migration (`drizzle/0012_soft_dagger.sql`, CHƯA áp prod)**:
  - Bảng `noteim.integrations` (`id`, `user_id` FK cascade, `name`, `kind`, `target_url`, `secret_encrypted`, `secret_hash`, `secret_hint`, `enabled`, `created_at`, `last_used_at`).
  - Bảng `noteim.webhook_deliveries` (`id`, `integration_id` FK cascade, `intent_id` FK cascade, `status`, `attempts`, `last_status_code`, `last_error_code`, `next_attempt_at`, `created_at`, `delivered_at`).
  - Đủ `GRANT SELECT, INSERT, UPDATE, DELETE` cho `"noteim_app"` trong chính file migration.
- **Mã hóa bí mật ký (`lib/data/server/integration-crypto.ts`)**:
  - Sinh bí mật ngẫu nhiên 32 byte (`whsec_<64 hex>`), **chỉ hiện đúng một lần** lúc tạo.
  - DB lưu bản mã hóa bằng **AES-256-GCM** (`v1.<iv>.<tag>.<ciphertext>`) dùng khóa máy chủ `INTEGRATION_ENC_KEY` (32 byte hex/base64), kèm `secret_hash` (SHA-256) và `secret_hint` (4 ký tự cuối). Không lưu bản rõ, không bao giờ trả lại bí mật qua API hay export.
  - **Thiếu `INTEGRATION_ENC_KEY`**: tính năng tắt hoàn toàn — API trả `503 integrations_not_configured` và UI ẩn mục "Tích hợp" trong menu Cài đặt (tuyệt đối không chạy với khóa mặc định).
- **Chữ ký & Tài liệu bên nhận (`docs/WEBHOOK.md`)**:
  - Header gửi đi: `X-Noteim-Timestamp` (epoch giây), `X-Noteim-Signature = hex(HMAC-SHA256(secret, "${timestamp}.${rawBody}"))`, `X-Noteim-Delivery-Id`.
  - `docs/WEBHOOK.md` hướng dẫn bên nhận xác minh chữ ký bằng `timingSafeEqual`, từ chối timestamp lệch quá 5 phút (300 giây), chống nhận trùng theo `X-Noteim-Delivery-Id`, kèm đoạn mã mẫu Node.js hoàn chỉnh.
- **Chống SSRF (`lib/data/server/ssrf.ts`)**:
  - Chỉ cho phép `https:`, cổng mặc định `443`, cấm `user:pass`, cấm IP literal (IPv4 & IPv6), hostname tối đa 253 ký tự.
  - Phân giải DNS và từ chối mọi dải IP nội bộ / dành riêng: `127/8`, `10/8`, `172.16/12`, `192.168/16`, `169.254/16`, `100.64/10`, `0/8`, `224/4` (224..255), `::`, `::1`, `fc00::/7`, `fe80::/10`, `ff00::/8` và IPv4-mapped IPv6 (`::ffff:...`) của các dải trên.
  - Kiểm **lúc lưu** và kiểm **lần nữa lúc gửi** (chống DNS rebinding).
  - Gửi bằng `fetch(..., { redirect: "manual" })` (coi mọi 3xx là lỗi `webhook_redirect_blocked`), timeout 10 giây, chỉ đọc tối đa 4 KB phản hồi. Giới hạn tối đa **5 tích hợp** mỗi người dùng.
  - Nới chặn `localhost`/`127.0.0.1` cho máy nhận giả kiểm thử **chỉ khi đồng thời** đặt `WEBHOOK_ALLOW_LOCAL_FOR_TESTS=1` VÀ `AUTH_FAKE=1` (và `VERCEL_ENV !== "production"`).
- **Gửi ý định & thử lại qua cron hằng ngày (`lib/data/server/webhook-delivery.ts`)**:
  - Chỉ gửi ý định đã xác nhận (`status = "confirmed"`); ý định `draft` trả `400 intent_not_confirmed`.
  - Payload tối thiểu: `{ delivery_id, intent_id, type, data, created_at }` — **không bao giờ** gửi bản chữ, tiêu đề buổi, tên người nói hay vị trí (trừ `poi` khi chủ buổi đã bật `use_session_geo` và tự xác nhận).
  - Trần **30 lần gửi/giờ** mỗi người dùng qua `hitRateLimit`.
  - Khi gửi thất bại: đặt `next_attempt_at` theo backoff và móc bước `retryDueWebhookDeliveries()` (bọc `try/catch` riêng, không ảnh hưởng các bước khác) vào cron hằng ngày sẵn có `/api/cron/audio-expiry` (không thêm lịch cron mới), tối đa 5 lần thử rồi chuyển `failed`. UI ghi rõ *"thử lại có thể chậm tới 24 giờ"*.
  - Ghi `audit_log` cho `integration_created`, `integration_deleted`, `webhook_delivered`, `webhook_failed`. Export JSON chính chủ (`GET /api/data/export`) có danh sách tích hợp nhưng **không có bí mật**.
- **Deep link `/r?intent=<id>` (`app/(app)/r/page.tsx`, `components/intents/deep-link-screen.tsx`, `GET /api/data/intents/[intentId]`)**:
  - Chỉ mở cho chủ ý định (chưa đăng nhập chuyển cứng về `/login`, không đọc bất kỳ tham số đích chuyển hướng nào từ URL để chống open redirect; người khác trả `403`).
  - Hiển thị thẻ ý định đã xác nhận kèm nút **Sao chép JSON**.
- **UI Cài đặt > Tích hợp (`/settings/tich-hop`) & nút "Gửi tới…" trên thẻ ý định**:
  - `components/settings/integrations-section.tsx`: thêm/sửa/bật-tắt/xóa webhook, hiển thị khóa bí mật một lần + sao chép, nút **"Gửi thử"** (payload mẫu, không chứa dữ liệu thật), bảng 20 lần gửi gần nhất (trạng thái + mã lỗi cố định).
  - `components/session/detail/intents-section.tsx`: trên thẻ ý định đã xác nhận hiện liên kết **"Mở thẻ riêng"** (`/r?intent=<id>`) và nút **"Gửi tới…"** khi có ít nhất 1 tích hợp đang bật.

### 2. Quyết định khác kế hoạch

- **Cột `secret_encrypted` đi cùng `secret_hash` và `secret_hint`**: Để vừa ký HMAC-SHA256 khi gửi (cần giải mã khóa gốc trên máy chủ bằng AES-256-GCM với `INTEGRATION_ENC_KEY`) vừa đáp ứng schema có `secret_hash` và `secret_hint`, bảng `noteim.integrations` lưu cả `secret_encrypted` (ciphertext AES-256-GCM) và `secret_hash` (SHA-256). Không lưu bản rõ và không trả bất kỳ cột bí mật nào qua API/export.
- **Nút "Gửi thử" không tạo dòng `webhook_deliveries`**: Vì `webhook_deliveries.intent_id` có khóa ngoại `NOT NULL` tới `noteim.intents`, `POST /api/data/integrations/[id]/test` gửi ngay payload mẫu đã ký HMAC và trả kết quả trực tiếp (cập nhật `last_used_at` + ghi `audit_log`), giữ bảng `webhook_deliveries` sạch chỉ chứa các lần gửi ý định thật.

### 3. Kết quả cổng kiểm thử (số liệu thật)

| Cổng | Kết quả | Chi tiết |
|---|---|---|
| `pnpm lint` | **Đạt** | `eslint` 0 lỗi 0 cảnh báo; `scripts/check-rules.mjs` ("Bốn điều cấm: sạch") |
| `pnpm typecheck` | **Đạt** | `tsc --noEmit` 0 lỗi |
| `pnpm i18n:check` | **Đạt** | Đủ 3 ngôn ngữ `vi`/`en`/`ko`, khớp khóa 100% |
| `pnpm db:test` | **Đạt** | 13/13 migration sạch dưới role `noteim_app` (kể cả `0012_soft_dagger.sql`), **34/34 bảng** đủ quyền CRUD, mục `5l` (`integrations` & `webhook_deliveries` CRUD + cascade) đạt |
| `pnpm build` | **Đạt** | `NEXT_PUBLIC_AUTH_FAKE=1 NEXT_PUBLIC_DATA_SOURCE=remote next build` thành công, đủ route `/api/data/trash`, `/api/data/integrations/*`, `/api/data/intents/[intentId]`, `/api/data/sessions/[id]/intents/[intentId]/send`, `/r` |
| Playwright E2E (`phone` 390px + `desktop` 1280px, `GEMINI_FAKE=1`) | **44 đạt / 2 bỏ qua / 0 lỗi** | `p1-04.spec.ts` (**6/6 đạt**), `p1-04-trash.spec.ts` (**2/2 đạt**), `p1-03.spec.ts` (**6/6 đạt**), `p1-02.spec.ts` (**6/6 đạt**), `p1-01.spec.ts` (**8/8 đạt**), `p1-00.spec.ts` (**8/8 đạt**), `smoke.spec.ts` (**8 đạt / 2 bỏ qua cử chỉ mobile trên desktop**) |
| Kiểm chứng thiếu `INTEGRATION_ENC_KEY` | **Đạt** | Khởi chạy Next không đặt `INTEGRATION_ENC_KEY`: `GET /api/data/integrations` → `HTTP 503 integrations_not_configured`, `POST /api/data/integrations` → `HTTP 503 integrations_not_configured` |

### 4. Migration (CHƯA áp lên prod)

- **File**: `drizzle/0012_soft_dagger.sql` (sinh bằng `drizzle-kit generate`, có `GRANT SELECT, INSERT, UPDATE, DELETE` cho `"noteim_app"`).
- **Tóm tắt**: Tạo 2 bảng mới `noteim.integrations` và `noteim.webhook_deliveries`, 3 khóa ngoại `ON DELETE CASCADE` (`users`, `integrations`, `intents`), 4 index (`integrations_user_idx`, `webhook_deliveries_integration_idx`, `webhook_deliveries_intent_idx`, `webhook_deliveries_retry_idx`), và cấp quyền CRUD cho `noteim_app`.
- **Rủi ro**: Thấp — hoàn toàn cộng thêm (additive), không sửa bảng/cột hiện có.
- **SQL hoàn tác (Rollback)**:
  ```sql
  DROP INDEX IF EXISTS "noteim"."webhook_deliveries_retry_idx";
  DROP INDEX IF EXISTS "noteim"."webhook_deliveries_intent_idx";
  DROP INDEX IF EXISTS "noteim"."webhook_deliveries_integration_idx";
  DROP INDEX IF EXISTS "noteim"."integrations_user_idx";
  DROP TABLE IF EXISTS "noteim"."webhook_deliveries";
  DROP TABLE IF EXISTS "noteim"."integrations";
  ```

### 5. Biến môi trường mới Hoang phải đặt trên Vercel

- **`INTEGRATION_ENC_KEY`** (bắt buộc để bật tính năng Tích hợp Webhook trên production):
  - Khóa đối xứng 32 byte dùng cho AES-256-GCM để mã hóa bí mật webhook trong DB.
  - Cách sinh an toàn trên máy: `openssl rand -hex 32` (chuỗi 64 ký tự hex) hoặc `openssl rand -base64 32`.
  - Nếu chưa đặt biến này trên Vercel, app vẫn chạy bình thường, chỉ tắt hẳn tính năng Tích hợp (ẩn mục trong Cài đặt, API trả `503`).
  - **Không bao giờ** đặt `WEBHOOK_ALLOW_LOCAL_FOR_TESTS` hay `WEBHOOK_FAST_RETRY_FOR_TESTS` trên Vercel production.

### 6. CHƯA kiểm

- **Gửi webhook tới máy chủ thật ngoài Internet**: Toàn bộ kiểm thử E2E chạy với máy nhận giả `http://127.0.0.1` cục bộ (nhờ cờ kép `WEBHOOK_ALLOW_LOCAL_FOR_TESTS=1` + `AUTH_FAKE=1`); chưa gửi thật tới HTTPS endpoint ngoài Internet (như webhook.site, ChiaMoney hay Duongrung360).
- **Cron thử lại chạy thật trên Vercel**: Chưa kiểm lịch cron hằng ngày `/api/cron/audio-expiry` chạy tự động trên Vercel production sau 24 giờ.
- **Phân giải DNS thật trên Internet**: Chưa kiểm phân giải DNS thật với tên miền thật trỏ ra IP công cộng/nội bộ ngoài mạng cục bộ (mới kiểm bằng `validateWebhookUrl` kèm stub DNS cho toàn bộ các dải IP nội bộ/IPv4-mapped IPv6).
- **Áp migration `0012_soft_dagger.sql` lên Supabase prod**: Chưa áp lên prod.

### 7. Quyết định cần Hoang

- **Đặc tả tích hợp cụ thể cho Phase 1.5 (ChiaMoney / Duongrung360)**: Trước khi làm Phase 1.5, Hoang chốt giúp định dạng payload hoặc ánh xạ trường đích mà ChiaMoney và Duongrung360 mong đợi (hiện payload webhook chuẩn là `{ delivery_id, intent_id, type, data, created_at }` mô tả trong `docs/WEBHOOK.md`).

### 8. Danh sách việc Hoang cần tự thử (sau khi merge, áp migration 0012 & đặt `INTEGRATION_ENC_KEY` trên Vercel)

1. **Thử màn Thùng rác (`/settings/thung-rac`)**:
   - Xóa một buổi thử → vào Cài đặt → **Thùng rác** → thấy buổi kèm *"Sẽ xóa vĩnh viễn sau 30 ngày"*.
   - Bấm **Khôi phục** → kiểm buổi quay lại danh sách.
   - Xóa lại → vào Thùng rác → bấm **Xóa vĩnh viễn ngay** → xác nhận → buổi biến mất hoàn toàn.
2. **Thử Tích hợp Webhook (`/settings/tich-hop`)**:
   - Khi chưa đặt `INTEGRATION_ENC_KEY`: kiểm mục "Tích hợp" không hiện trong Cài đặt.
   - Sau khi đặt `INTEGRATION_ENC_KEY` (`openssl rand -hex 32`) và redeploy: vào Cài đặt → **Tích hợp** → thử nhập URL `http://...` hoặc `https://192.168.1.1/test` → phải báo lỗi từ chối.
   - Tạo một webhook trỏ tới endpoint HTTPS thật (ví dụ `webhook.site` hoặc máy chủ nhận thử) → sao chép khóa bí mật hiện 1 lần → bấm **Gửi thử** → kiểm bên nhận nhận đủ 3 header `X-Noteim-Timestamp`, `X-Noteim-Signature`, `X-Noteim-Delivery-Id` và chữ ký hợp lệ theo `docs/WEBHOOK.md`.
   - Mở một buổi đã có ý định → xác nhận ý định → bấm **"Gửi tới…"** → kiểm payload chỉ chứa `{ delivery_id, intent_id, type, data, created_at }`, không lộ bản chữ hay tiêu đề buổi.
   - Bấm **"Mở thẻ riêng"** (`/r?intent=<id>`) trên điện thoại → kiểm không tràn ngang, bấm **Sao chép JSON** hoạt động.

---

## Phase 1.5 — Nối ChiaMoney (Web Share + sao chép) & Sao chép văn bản POI/Incident (PR #113, nhánh `p1/05-noi-app`)

### 1. Làm được gì (đúng mục 2 của `docs/P1-5-dac-ta-noi-app.md`)

- **2.1 Nút "Gửi sang ChiaMoney" (đơn & nhiều) + `audit_log`**:
  - Chỉ hiện khi đặt `NEXT_PUBLIC_CHIAMONEY_URL` (ví dụ `https://chiamoney.vercel.app`), thiếu biến thì ẩn hoàn toàn (không có nút chết).
  - Chỉ áp cho thẻ ý định `type = "expense"` ở trạng thái `status = "confirmed"` (thẻ `draft` không có nút).
  - Khi `amount_vnd = null`: nút bị vô hiệu và hiển thị dòng giải thích *"Cần xác nhận số tiền trước khi gửi sang ChiaMoney."*
  - Luồng gửi: kiểm tra `navigator.share` + `navigator.canShare({ text }) === true` → gọi `navigator.share({ text })`; nếu không có hoặc người dùng hủy → dự phòng sao chép vào bộ nhớ tạm, hiện hướng dẫn ngắn (*"Đã sao chép. Mở ChiaMoney, chọn chuyến, rồi dán vào ô Dán ghi chú."*) kèm nút **"Mở ChiaMoney"** trỏ tới `${origin}/share-target` (`target="_blank" rel="noopener noreferrer"`, **không** gắn query hay hash, **không** đưa nội dung ý định lên URL).
  - **Gửi nhiều**: khi buổi có từ 2 khoản `expense` đã xác nhận đủ số tiền trở lên, hiện thanh chọn nhiều + nút **"Gửi nhiều (N)"**, mỗi khoản một dòng, giới hạn tối đa **40 dòng và 4000 ký tự** (vượt giới hạn báo lỗi rõ, không cắt ngầm).
  - **Audit log**: route `POST /api/data/sessions/[id]/intents/handoff` (`401`/`403`/`404`, schema `.strict()` chặn mọi trường nội dung thừa) ghi `audit_log` hành động `intent_handoff` với `meta = { target, count, method }`, **không** ghi nội dung dòng.
- **2.2 Hàm thuần `formatChiaMoneyLine` & kiểm thử đơn vị**:
  - `lib/intents/handoff.ts`: `formatChiaMoneyLine`, `formatChiaMoneyBatch`, `canSendToChiaMoney`, `maskSensitiveNumbers`, `getChiaMoneyShareUrl`, `formatPoiPlainText`, `formatIncidentPlainText`.
  - Đúng thứ tự ghép: ngày `dd/mm` theo giờ Việt Nam (`Asia/Ho_Chi_Minh`) → nội dung (`note`, fallback `category`, tối đa 60 ký tự, bỏ `\r\n\t|`, che số ≥ 9 chữ số) → số tiền (`850.000` cho VND, `<số> <MÃ>` + cảnh báo tỷ giá cho ngoại tệ) → `<payer> trả`; **không** ghép `cho X` cho `participants` (thêm cảnh báo chọn người cùng chia trong ChiaMoney).
  - `tests/fixtures/chiamoney-lines.txt` (10 ca đối chiếu, ghi nguồn `chiamoney/tests/fixtures/paste-notes.vi.txt`) + `tests/unit/chiamoney-handoff.test.mjs` (**18 test đơn vị**).
- **2.3 Thẻ `poi` và `incident`**:
  - Giữ nguyên sao chép JSON, `/r?intent=` và gửi webhook P1.4; bổ sung nút **"Sao chép dạng văn bản"** (tọa độ chỉ đính kèm với `poi` khi chủ buổi đã xác nhận `use_session_geo = true` và buổi có tọa độ).
  - **Không** có nút hay tích hợp nào cho Duongrung360, **không** sửa repo ngoài, **không** thêm bảng/migration mới.
- Đủ bản dịch 3 ngôn ngữ `vi`/`en`/`ko` (`1928` khóa khớp 100%).

### 2. Quyết định khác kế hoạch

- **Không thêm bảng hay migration**: `audit_log` đã hỗ trợ sẵn `action` dạng text tự do và `meta` jsonb nên chỉ bổ sung `"intent_handoff"` vào `AuditAction` (`lib/data/server/audit.ts`).
- **Tách `warnings` (chuỗi tiếng Việt đúng đặc tả) và `warningCodes` (mã cố định)** trong `formatChiaMoneyLine`: giúp test đơn vị đối chiếu đúng chuỗi tiếng Việt trong đặc tả đồng thời UI vẫn hiển thị đúng 3 ngôn ngữ `vi`/`en`/`ko`.

### 3. Kết quả cổng kiểm thử (số liệu thật)

| Cổng | Kết quả | Chi tiết |
|---|---|---|
| Unit test (`node --test --experimental-strip-types tests/unit/chiamoney-handoff.test.mjs`) | **18/18 đạt** | Gồm tiếng Việt có dấu, tên 2 chữ, ngoại tệ, che SĐT/STK ≥ 9 chữ số, lọc `\|`/`\n`/`\t`, rút gọn 60 ký tự, vượt 40 dòng / 4000 ký tự, đối chiếu 10 ca `tests/fixtures/chiamoney-lines.txt`, POI/Incident & URL |
| `pnpm lint` | **Đạt** | `eslint` 0 lỗi 0 cảnh báo; `scripts/check-rules.mjs` ("Bốn điều cấm: sạch") |
| `pnpm typecheck` | **Đạt** | `tsc --noEmit` 0 lỗi |
| `pnpm i18n:check` | **Đạt** | Đủ 3 ngôn ngữ `vi`/`en`/`ko`, khớp **1928 khóa** |
| `pnpm db:test` | **Đạt** | 13/13 migration sạch dưới `noteim_app`, 34/34 bảng đủ quyền CRUD (không thêm migration mới) |
| `pnpm build` | **Đạt** | Thành công cả với `NEXT_PUBLIC_CHIAMONEY_URL=https://chiamoney.vercel.app` lẫn không đặt biến này |
| Playwright E2E (`phone` 390px + `desktop` 1280px, toàn bộ `p0-*`, `p1-*`, `smoke`) | **90 đạt / 4 bỏ qua / 0 lỗi** | `p1-05.spec.ts` (**2/2 đạt** có biến + **2/2 đạt** thiếu biến ẩn nút), `p1-04` (**6/6**), `p1-04-trash` (**2/2**), `p1-03` (**6/6**), `p1-03-trash` (**4/4**), `p1-02` (**6/6**), `p1-01` (**8/8**), `p1-00` (**8/8**), `p0-01`..`p0-04-fix` + `smoke` đạt toàn bộ |

### 4. Migration & Biến môi trường

- **Migration**: Không có (0 migration mới).
- **Biến môi trường mới trên Vercel**:
  - `NEXT_PUBLIC_CHIAMONEY_URL=https://chiamoney.vercel.app` (nếu bỏ trống, toàn bộ nút ChiaMoney tự ẩn hoàn toàn).

### 5. CHƯA kiểm

- **Bảng chia sẻ thật (`navigator.share`) trên Android** có cài PWA ChiaMoney (mới giả lập `navigator.share` và `navigator.canShare` trong Playwright).
- **Dán thật trên iPhone** từ bộ nhớ tạm sang PWA ChiaMoney.
- **ChiaMoney thật đọc đúng dòng**: chưa thử dán dòng thực tế vào ứng dụng ChiaMoney production để xác nhận parser bên ChiaMoney khớp 100% mọi trường hợp thực tế.

### 6. Danh sách việc Hoang cần tự thử (sau khi merge & đặt `NEXT_PUBLIC_CHIAMONEY_URL` trên Vercel)

1. **Android đã cài PWA ChiaMoney**: ghi câu *"Tối qua ăn lẩu 850 nghìn, anh Nam trả"*, tìm ý định, xác nhận, bấm **"Gửi sang ChiaMoney"** → chọn ChiaMoney trong bảng chia sẻ → chọn chuyến → kiểm khoản nháp `850.000`, `Nam trả`.
2. **iPhone**: làm lại như trên → thấy hướng dẫn đã sao chép + bấm **"Mở ChiaMoney"** → chọn chuyến → dán vào ô Dán ghi chú → kiểm kết quả.
3. **Gửi nhiều**: xác nhận 2–3 khoản chi trong cùng một buổi → chọn tất cả → bấm **"Gửi nhiều"** → kiểm ChiaMoney nhận đủ số khoản nháp.
4. **Thẻ `poi` / `incident`**: xác nhận rồi bấm **"Sao chép dạng văn bản"** → dán thử vào Zalo kiểm định dạng dễ đọc (và tọa độ chỉ có khi bật `use_session_geo`).

---

## Phase 1.6 — Tiện ích: Gửi qua Zalo, Thêm việc vào lịch (.ics / Google Calendar), Mẫu nghề tùy chỉnh & Nhãn người nói chưa chắc (PR #114, nhánh `p1/06-tien-ich`)

### 1. Đã làm được gì

- **A. Gửi qua Zalo (P1-10)**:
  - Nút **"Gửi qua Zalo"** (`data-testid="session-zalo-btn"`) trên thanh hành động chi tiết buổi (`components/session/detail/session-detail.tsx`). Bấm vào mở đúng bảng chia sẻ liên kết của P0.3a (`components/session/detail/share-sheet.tsx`), **không** tự tạo link công khai khi người dùng chưa qua bảng chọn mật khẩu/hạn/hiện tiêu đề.
  - Khi đã có link: nút **"Gửi qua Zalo"** (`data-testid="zalo-send-btn"`) gọi `navigator.share({ url, text })` với chuỗi ngắn trung tính (chỉ ghép tiêu đề buổi khi link đã bật `show_title = true`); khi thiết bị không hỗ trợ Web Share hoặc người dùng hủy → dự phòng sao chép link vào bộ nhớ tạm và hiển thị hướng dẫn *"Đã sao chép, dán vào Zalo"* (`data-testid="zalo-copy-guide"`).
  - Không dùng API Zalo OA, không SDK bên thứ ba, không tải script ngoài. Thẻ OG trên `/p/[shareId]` giữ nguyên trung tính (kiểm bằng E2E).
- **B. Thêm việc vào lịch (P1-11 — `.ics` RFC 5545 + Google Calendar URL)**:
  - Hàm thuần `lib/outputs/calendar.ts` (`buildIcs`, `buildGoogleCalendarUrl`, `isActionItemDueDateConfirmed`, `foldIcsLine`, `escapeIcsText`): tạo file `.ics` phía trình duyệt (`Blob`), sự kiện cả ngày đúng `due_date` (`DTSTART;VALUE=DATE:YYYYMMDD`, `DTEND;VALUE=DATE:YYYYMMDD+1`), `SUMMARY` ≤ 120 ký tự, `DESCRIPTION` chỉ gồm `"Từ Noteim"` + người phụ trách nếu có (**không** kèm bản chữ, tiêu đề buổi hay link nội bộ), `UID` ngẫu nhiên, `DTSTAMP` UTC chuẩn RFC 5545, escape `; , \ \n`, gập dòng UTF-8 đúng ≤ 75 byte.
  - Liên kết mẫu Google Calendar (`https://calendar.google.com/calendar/render?action=TEMPLATE&...`, `target="_blank" rel="noopener noreferrer"`) dùng đúng cùng nội dung tối thiểu, kèm dòng lưu ý quyền riêng tư *"Nội dung việc sẽ được gửi tới Google khi mở"*.
  - Chỉ hiện trên các việc trong `action_items` có `due_date` đã xác nhận (không `null`, không nằm trong `needs_confirmation`); việc thiếu ngày hoặc còn cần xác nhận ẩn hoàn toàn nút (không có nút chết).
  - Bổ sung `break-words` cho văn bản việc trong `components/session/detail/outputs-tab.tsx` tránh tràn ngang ở màn 390px với chuỗi dài không dấu cách.
  - Route `POST /api/data/sessions/[id]/outputs/calendar-export` (`401`/`403`/`404`, schema `.strict()` chặn trường nội dung thừa) ghi `audit_log` hành động `calendar_export` chỉ lưu `{ method: "ics" | "google", count }`.
  - Unit test `tests/unit/calendar.test.mjs`: **12/12 đạt** (dấu tiếng Việt, ký tự đặc biệt `; , \ \n`, gập dòng > 75 byte không cắt đôi ký tự UTF-8, cuối tháng, cuối năm, năm nhuận 29/02, không nhuận 28/02, xác nhận `due_date`).
- **C. Mẫu nghề tùy chỉnh (P1-12 — `user_templates`)**:
  - Bảng `noteim.user_templates` trong `lib/db/schema.ts` + migration `drizzle/0013_confused_titania.sql` (có `GRANT SELECT, INSERT, UPDATE, DELETE` cho `noteim_app`, **CHƯA áp lên prod**).
  - API CRUD chính chủ (`401`/`403`/`404`): `GET/POST /api/data/user-templates`, `GET/PATCH/DELETE /api/data/user-templates/[id]` (`lib/data/server/user-templates.ts`, `lib/templates/user-templates.ts`). Giới hạn tối đa **10 mẫu/người** (`template_limit_reached`), tên ≤ 60 ký tự, tối đa **5 mục tự đặt** (tiêu đề ≤ 60, gợi ý ≤ 200), phải còn ít nhất 1 mục đang bật.
  - **Chống prompt injection**: tiêu đề & gợi ý mục tự đặt của người dùng chỉ được đặt trong khối dữ liệu có ranh giới `<user_template_sections>...</user_template_sections>` của `userPrompt` kèm chỉ thị bỏ qua mọi mệnh lệnh bên trong, **không** nối vào `systemPrompt` (`lib/data/server/summarize.ts`).
  - Buổi lưu `template_id` dạng `"user:<uuid>"`; pipeline tóm tắt (`lib/data/server/asr-pipeline.ts`) đọc mẫu tùy chỉnh và tự động quay về `base_template_id` / mẫu mặc định khi mẫu tùy chỉnh đã bị xóa — buổi cũ vẫn mở và đọc bình thường.
  - UI Cài đặt > Mẫu tóm tắt (`components/settings/templates-section.tsx`): nhân bản mẫu có sẵn, đổi tên, sắp xếp/ẩn mục, thêm/xóa tối đa 5 mục tự đặt, đặt làm mẫu mặc định, xóa có `ConfirmDialog`; tích hợp vào `account.templates()` (`lib/data/remote/index.ts`) để chọn khi ghi âm.
  - `GET /api/data/export` chính chủ bao gồm `user_templates`; xóa tài khoản xóa theo (`ON DELETE CASCADE`).
- **D. Nhãn người nói chưa chắc (P1-12)**:
  - Hàm thuần xác định (không gọi AI) `lib/transcript/speaker-confidence.ts` (`analyzeSpeakerConfidence`, ngưỡng gom một chỗ `SPEAKER_CONFIDENCE_THRESHOLDS`): (a) người nói có tổng thời gian nói `< 5%` buổi **và** `< 20 giây` (khi có ≥ 2 người nói), (b) có `≥ 3` lần đổi người nói trong cửa sổ `10 giây`, (c) số người nói `> 6`.
  - Unit test `tests/unit/speaker-confidence.test.mjs`: **8/8 đạt**.
  - UI chi tiết buổi (`SpeakerUncertaintyNotice` trong `components/session/detail/session-detail.tsx`): hiện nhãn nhỏ *"Nhận dạng người nói chưa chắc"* (`data-testid="speaker-uncertain-badge"`) kèm lý do ngắn và gợi ý *"Có thể gộp A với B"* (mở bảng người nói có sẵn) hoặc *"Đoạn này có thể có 2 người"* (chuyển tới tab Lời). **Không** tự gộp/tách, **không** sửa dữ liệu gốc, **không** hiện ở trang chia sẻ công khai `/p/[shareId]`.
- Đủ bản dịch 3 ngôn ngữ `vi`/`en`/`ko` (**1967 khóa** khớp 100%).

### 2. Quyết định khác kế hoạch

- **Bỏ OAuth Google Calendar, dùng `.ics` + liên kết mẫu Google Calendar** (theo quyết định đã chốt của Hoang): tránh scope nhạy cảm `calendar.events` cần Google xét duyệt và giới hạn 100 người thử nghiệm; đã cập nhật `docs/P1-ke-hoach.md` (mục P1-11 & Phase 1.6) cho khớp.
- **Nhãn người nói chưa chắc tính phía client từ `transcript` đã nạp**: không thêm cột DB hay endpoint mới vì quy tắc là hàm thuần xác định trên `TranscriptSegment[]`, đảm bảo trang chia sẻ công khai `/p/[shareId]` (vốn không có `SpeakerUncertaintyNotice`) không bao giờ hiển thị nhãn này.

### 3. Kết quả cổng kiểm thử (số liệu thật)

| Cổng | Kết quả | Chi tiết |
|---|---|---|
| Unit test (`node --test --experimental-strip-types tests/unit/chiamoney-handoff.test.mjs tests/unit/calendar.test.mjs tests/unit/speaker-confidence.test.mjs`) | **39/39 đạt** | ChiaMoney **19/19**, Calendar `.ics`/Google **12/12**, Speaker confidence **8/8** |
| `pnpm lint` | **Đạt** | `eslint` 0 lỗi 0 cảnh báo; `scripts/check-rules.mjs` ("Bốn điều cấm: sạch") |
| `pnpm typecheck` | **Đạt** | `tsc --noEmit` 0 lỗi |
| `pnpm i18n:check` | **Đạt** | Đủ 3 ngôn ngữ `vi`/`en`/`ko`, khớp **1967 khóa** |
| `pnpm db:test` | **Đạt** | **14/14 migration** sạch dưới `noteim_app`, **35/35 bảng** đủ quyền CRUD, mục `5m` (`user_templates` CRUD + cascade) đạt |
| `pnpm build` | **Đạt** | Build Next.js 16.4.6 thành công với `NEXT_PUBLIC_AUTH_FAKE=1 NEXT_PUBLIC_DATA_SOURCE=remote NEXT_PUBLIC_CHIAMONEY_URL=https://chiamoney.vercel.app` |
| Playwright E2E (`phone` 390px + `desktop` 1280px, toàn bộ `p0-*`, `p1-*`, `smoke`) | **96 đạt / 4 bỏ qua / 0 lỗi** | `p1-06.spec.ts` (**6/6 đạt**: Zalo A, Lịch B, Mẫu tùy chỉnh C, Nhãn người nói D trên cả phone + desktop), cùng toàn bộ `p0-01`..`p0-04-fix`, `p1-00`..`p1-05` và `smoke` đều xanh (4 bỏ qua là 2 bài `BETA_INVITE_ONLY` khi cờ tắt + 2 bài cử chỉ chạm phone-only trên desktop) |

### 4. Migration (KHÔNG áp lên prod)

- **File**: `drizzle/0013_confused_titania.sql` (sinh bằng `drizzle-kit generate`, bổ sung khối `DO $$ ... GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "noteim"."user_templates" TO "noteim_app" ... END $$;`).
- **Tóm tắt**: Tạo bảng mới `noteim.user_templates` (`id uuid PK`, `user_id uuid FK -> noteim.users(id) ON DELETE CASCADE`, `base_template_id text`, `name text`, `sections jsonb`, `created_at`, `updated_at`) và index `user_templates_user_idx`.
- **Rủi ro**: Thấp — chỉ thêm bảng mới độc lập, không sửa hay khóa bảng hiện có; buổi cũ tiếp tục chạy bình thường.
- **SQL hoàn tác (rollback)**:
  ```sql
  DROP TABLE IF EXISTS "noteim"."user_templates";
  ```
- **Biến môi trường mới**: Không có.

### 5. CHƯA kiểm

- **Gửi qua Zalo thật** trên điện thoại (Web Share / dán link vào app Zalo thật và xem trước thẻ OG trên Zalo thật).
- **Mở file `.ics` trên iPhone (Apple Calendar) và Android (Google Calendar)** thật sau khi tải xuống từ trình duyệt di động.
- **Mở liên kết Google Calendar thật** trong trình duyệt đã đăng nhập Google trên điện thoại và máy tính.
- **Chất lượng tóm tắt với mẫu nghề tùy chỉnh trên Gemini API thật** (E2E chỉ kiểm cấu trúc JSON và phòng chống prompt injection với `GEMINI_FAKE=1`).
- **Áp migration `0013_confused_titania.sql` lên Supabase production** (chỉ áp sau khi Hoang duyệt PR).

### 6. Quyết định cần Hoang

- Chưa có quyết định mới cần chặn; lưu ý nếu sau này muốn cho người dùng sửa ngưỡng đánh dấu "người nói chưa chắc" (hiện cố định `< 5% & < 20s`, `≥ 3` lần đổi trong `10s`, `> 6` người nói trong `SPEAKER_CONFIDENCE_THRESHOLDS`) thì có thể điều chỉnh một chỗ ở `lib/transcript/speaker-confidence.ts`.

### 7. Danh sách việc Hoang cần tự thử (sau khi merge & áp migration `0013`)

1. **Gửi qua Zalo trên điện thoại**: mở một buổi đã tóm tắt → bấm **"Gửi qua Zalo"** → xác nhận mở bảng chia sẻ (chưa tự tạo link) → tạo link (giữ tắt hiện tiêu đề) → bấm **"Gửi qua Zalo"** → gửi sang một nhóm thử trên Zalo và kiểm thẻ xem trước không lộ tiêu đề buổi.
2. **Thêm việc vào lịch (`.ics` & Google Calendar)**: mở tab **Đầu ra** của buổi có việc kèm hạn cụ thể (`YYYY-MM-DD`) → bấm **"Thêm vào lịch"** → thử **"Tải file lịch (.ics)"** và mở trên Apple Calendar (iPhone) / Google Calendar (Android), kiểm sự kiện cả ngày đúng ngày, không lộ bản chữ; thử **"Mở Google Calendar"** kiểm biểu mẫu điền sẵn đúng việc và ngày.
3. **Mẫu nghề tùy chỉnh**: vào **Cài đặt > Mẫu tóm tắt** → nhân bản một mẫu có sẵn → đổi tên, ẩn 1 mục, thêm 1 mục tự đặt kèm gợi ý → đặt làm mặc định → ghi một buổi mới → kiểm bản tóm tắt theo mẫu mới → xóa mẫu tùy chỉnh đó và mở lại buổi cũ xác nhận không lỗi.
4. **Nhãn người nói chưa chắc**: mở một buổi có nhiều người nói hoặc có đoạn cắt lời nhanh → kiểm nhãn *"Nhận dạng người nói chưa chắc"* hiện lý do và bấm gợi ý mở đúng bảng đặt tên/gộp người nói; mở link chia sẻ công khai của buổi đó xác nhận nhãn không xuất hiện.

---

## Phase 1.8 — Sẵn sàng mời beta: Vá nợ A1/A2, Sao lưu hằng ngày (M8), Web Share Target (M9) & Hướng dẫn lần đầu (M10) (PR #115, nhánh `p1/08-san-sang-beta`)

### 1. Đã làm được gì

- **A. Vá nợ (A1 & A2)**:
  - **A1 (`chatAsk` nguyên tử)**: đổi hạn mức Hỏi AI trong buổi ([sessions.ts](file:///home/antigravity/lehoang81-hub/Noteim/lib/data/server/sessions.ts)) từ đếm lịch sử thành công sang đếm **mọi lần gọi AI** (thành công lẫn lỗi) bằng bộ đếm nguyên tử `share_rate_limits` (`hitRateLimit`) **trước** khi gọi Gemini: trần gói Free `10 câu/buổi` (`chat:s:<userId>:<sessionId>`) + trần theo giờ cho **mọi gói** `40 câu/giờ` (`chat:u:<userId>`). Chặn buổi đã xóa mềm (`404`), mã lỗi trả client chỉ dùng mã cố định (`quota_exceeded`, `rate_limited`, `ai_unavailable`). Bổ sung trigger `[chat-fail]` khi `GEMINI_FAKE=1` (ngoài prod) để kiểm hồi quy deterministic.
  - **A2 (Giới hạn 5 tích hợp nguyên tử)**: bọc bước kiểm đếm và tạo tích hợp trong `db.transaction` kèm khóa hàng `SELECT id FROM noteim.users WHERE id = ...::uuid FOR UPDATE` ([integrations.ts](file:///home/antigravity/lehoang81-hub/Noteim/lib/data/server/integrations.ts)); kiểm SSRF/DNS thực hiện **trước** khi mở transaction để không giữ khóa hàng lúc chờ mạng.
- **B. Sao lưu logic hằng ngày mã hóa AES-256-GCM (M8)**:
  - Tạo [lib/backup/crypto.ts](file:///home/antigravity/lehoang81-hub/Noteim/lib/backup/crypto.ts) và [lib/data/server/backup.ts](file:///home/antigravity/lehoang81-hub/Noteim/lib/data/server/backup.ts), gắn vào cron hằng ngày sẵn có `/api/cron/audio-expiry` (`maxDuration = 60`, bọc `try/catch` riêng, không thêm lịch cron mới).
  - Đọc mọi bảng trong schema `noteim` theo lô `1000` dòng (khóa chính tăng dần), bỏ qua `share_rate_limits`, `__drizzle_migrations` và `app_errors` cũ hơn 30 ngày; **không** sao lưu file âm thanh. Nén `gzip` JSON Lines, mã hóa AES-256-GCM bằng khóa riêng `BACKUP_ENC_KEY` (không dùng lại `INTEGRATION_ENC_KEY`), tải lên bucket R2 riêng `BACKUP_R2_BUCKET` tại `backups/YYYY-MM-DD/` kèm `manifest.json.enc` (tên bảng, số dòng, `sha256`, `ciphertext_sha256`, số migration). Tự giữ **14 bản gần nhất**; sắp hết thời gian chạy thì dừng sạch và ghi `status: "partial"`; ghi `audit_log` `backup_completed` / `backup_partial` (chỉ số bảng/số dòng, không nội dung). Thiếu khóa/bucket thì bỏ qua, ghi `app_errors` `backup_not_configured`, không chặn các bước khác của cron.
  - Tạo kịch bản khôi phục [scripts/backup-restore.mjs](file:///home/antigravity/lehoang81-hub/Noteim/scripts/backup-restore.mjs) (chặn `--target-url` trùng `DATABASE_URL` production, chặn DB đích đã có dữ liệu trừ khi có `--i-know-target-is-empty`, kiểm SHA-256, sắp xếp thứ tự khóa ngoại và khôi phục trong 1 transaction).
  - Bổ sung mục `5n` trong [scripts/db-test.mjs](file:///home/antigravity/lehoang81-hub/Noteim/scripts/db-test.mjs): sao lưu (`R2_FAKE`) → kiểm file mã hóa không giải nén/đọc được khi thiếu hoặc sai khóa → khôi phục vào PGlite mới → khớp **100% số dòng (445) và SHA-256 trên toàn bộ 34 bảng** + kiểm chặn ghi đè DB đã có dữ liệu.
  - Trang `/admin` ([admin-screen.tsx](file:///home/antigravity/lehoang81-hub/Noteim/components/admin/admin-screen.tsx) + `/api/admin/metrics`): hiển thị dòng **"Sao lưu gần nhất: `<ngày>`, `<trạng thái>`, `<số bảng>`"**.
  - Viết tài liệu vận hành [docs/BACKUP.md](file:///home/antigravity/lehoang81-hub/Noteim/docs/BACKUP.md).
- **C. Nhận voice/file từ Zalo và app khác — Web Share Target (M9)**:
  - Khai báo `share_target` (`POST`, `multipart/form-data`, `audio/*`, `video/mp4`, `.m4a/.aac/.ogg/.opus/.mp3/.wav` + `text`) trong [app/manifest.ts](file:///home/antigravity/lehoang81-hub/Noteim/app/manifest.ts) (cập nhật bài kiểm manifest ở `tests/e2e/p0-03b.spec.ts` cho khớp).
  - Service worker [app/sw.js/route.ts](file:///home/antigravity/lehoang81-hub/Noteim/app/sw.js/route.ts) bắt `POST /share-target`, kiểm tối đa 3 file, định dạng và dung lượng, **chỉ lưu vào IndexedDB trên máy** (`noteim-share-inbox`, không gửi lên máy chủ ở bước này), chuyển hướng `303` sang `/import?shared=1` (file lạ/quá lớn/quá 3 file chuyển hướng kèm `share_error=...` và **không** lưu).
  - Màn nhập [import-screen.tsx](file:///home/antigravity/lehoang81-hub/Noteim/components/import/import-screen.tsx) + [lib/import/shared-inbox.ts](file:///home/antigravity/lehoang81-hub/Noteim/lib/import/shared-inbox.ts): hiển thị file đã nhận với nút **"Tải lên"** (đi qua luồng nhập hiện có) và **"Bỏ"**; dọn sạch IndexedDB khi tải lên xong, khi bấm Bỏ và khi đăng xuất ([sign-out-button.tsx](file:///home/antigravity/lehoang81-hub/Noteim/components/auth/sign-out-button.tsx)). Hiện hướng dẫn **"Lưu vào Tệp"** trên iOS (`isIosDevice()`).
- **D. Hướng dẫn lần đầu 3 bước (M10)**:
  - Thêm cột `users.intro_completed_at` (nullable) trong [lib/db/schema.ts](file:///home/antigravity/lehoang81-hub/Noteim/lib/db/schema.ts) + migration [drizzle/0014_bright_devos.sql](file:///home/antigravity/lehoang81-hub/Noteim/drizzle/0014_bright_devos.sql) (có `GRANT` cho `noteim_app`, **CHƯA áp prod**) + mục `5o` trong `scripts/db-test.mjs`.
  - API `GET/POST /api/data/me/intro` ([route.ts](file:///home/antigravity/lehoang81-hub/Noteim/app/api/data/me/intro/route.ts), `401`/`400`/`200`): chỉ trả `should_show = true` khi `intro_completed_at === null` **và** người dùng có `0` buổi (người dùng cũ ≥ 1 buổi không bị làm phiền).
  - Component [first-run-guide.tsx](file:///home/antigravity/lehoang81-hub/Noteim/components/shell/first-run-guide.tsx) gắn cạnh `<TermsGate />` trong [app-shell.tsx](file:///home/antigravity/lehoang81-hub/Noteim/components/shell/app-shell.tsx): 3 bước ngắn kèm SVG nội bộ (không tải ảnh ngoài), nút **Bỏ qua** / **Tiếp theo** / **Bắt đầu**, mở lại được từ **Cài đặt > Xem lại hướng dẫn lần đầu** ([settings-screen.tsx](file:///home/antigravity/lehoang81-hub/Noteim/components/settings/settings-screen.tsx)).
- Đủ bản dịch 3 ngôn ngữ `vi`/`en`/`ko` (**1991 khóa** khớp 100%).

### 2. Quyết định khác kế hoạch

- **Cập nhật bài kiểm `share_target` trong `tests/e2e/p0-03b.spec.ts`**: P0.3b trước đây kiểm `manifest.share_target === undefined`; Phase 1.8 (M9) bổ sung `share_target` theo yêu cầu nên đã cập nhật bài kiểm đó sang kiểm đúng cấu hình `POST` / `multipart/form-data` / `/share-target`.
- **`scripts/backup-restore.mjs` dùng driver `postgres` sẵn có của repo** thay vì thêm gói `pg` (tuân thủ luật không thêm thư viện mới).

### 3. Kết quả cổng kiểm thử (số liệu thật)

| Cổng | Kết quả | Chi tiết |
|---|---|---|
| Unit tests (`chiamoney-handoff` + `calendar` + `speaker-confidence`) | **39/39 đạt** | ChiaMoney 19 + Calendar 12 + Speaker confidence 8 |
| `pnpm lint` | **Đạt** | `eslint` 0 lỗi 0 cảnh báo; `scripts/check-rules.mjs` ("Bốn điều cấm: sạch") |
| `pnpm typecheck` | **Đạt** | `tsc --noEmit` 0 lỗi |
| `pnpm i18n:check` | **Đạt** | Đủ 3 ngôn ngữ `vi`/`en`/`ko`, khớp **1991 khóa** |
| `pnpm db:test` | **Đạt** | **15/15 migration** sạch dưới `noteim_app`, **35/35 bảng** đủ quyền CRUD; mục `5n` (sao lưu mã hóa → khôi phục PGlite mới khớp **445 dòng & SHA-256 trên 34 bảng** + chặn ghi đè DB non-empty) và `5o` (`users.intro_completed_at`) đều đạt |
| `pnpm build` | **Đạt** | Next.js 16.4.6 build sạch với `NEXT_PUBLIC_AUTH_FAKE=1 NEXT_PUBLIC_DATA_SOURCE=remote NEXT_PUBLIC_CHIAMONEY_URL=https://chiamoney.vercel.app` |
| Playwright E2E (`phone` 390px + `desktop` 1280px, toàn bộ `p0-*`, `p1-*`, `smoke`) | **102 đạt / 4 bỏ qua / 0 lỗi** | `p1-08.spec.ts` (**6/6 đạt**: A1/A2 song song, cron backup + `/admin`, Web Share Target + IndexedDB + đăng xuất + iOS guide, Hướng dẫn lần đầu M10), cùng toàn bộ `p0-01`..`p0-04-fix`, `p1-00`..`p1-06` và `smoke` đều xanh |

### 4. Migration (KHÔNG áp lên prod) & Biến môi trường mới

- **File migration**: `drizzle/0014_bright_devos.sql` (sinh bằng `drizzle-kit generate`, bổ sung khối `DO $$ ... GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "noteim"."users" TO "noteim_app" ... END $$;`).
- **Tóm tắt**: Thêm cột nullable `intro_completed_at timestamptz` vào `noteim.users`.
- **Rủi ro**: Rất thấp — thêm cột nullable không khóa bảng lâu, không ảnh hưởng người dùng hiện có (người cũ đã có ≥ 1 buổi không bị hiện hướng dẫn).
- **SQL hoàn tác (rollback)**:
  ```sql
  ALTER TABLE "noteim"."users" DROP COLUMN IF EXISTS "intro_completed_at";
  ```
- **Biến môi trường mới Hoang cần đặt trên Vercel (Production)** để bật sao lưu hằng ngày (M8):
  - `BACKUP_ENC_KEY`: khóa 32 byte riêng (`openssl rand -hex 32`), **tuyệt đối KHÔNG dùng lại `INTEGRATION_ENC_KEY`** và phải lưu bản sao ở trình quản lý mật khẩu an toàn ngoài Vercel (mất khóa = mất toàn bộ bản sao lưu).
  - `BACKUP_R2_BUCKET`: tên bucket Cloudflare R2 riêng dành cho sao lưu (tách khỏi `R2_BUCKET` chứa âm thanh).

### 5. CHƯA kiểm

- **Sao lưu hằng ngày chạy thật trên Vercel** với dữ liệu Supabase thật và bucket Cloudflare R2 thật.
- **Khôi phục thật bằng `scripts/backup-restore.mjs`** từ R2 thật sang một project Supabase mới.
- **Chia sẻ voice/file thật từ Zalo trên điện thoại Android** vào PWA Noteim qua Web Share Target (E2E mới giả lập `POST /share-target` multipart qua Service Worker trong Chromium).
- **iOS không hỗ trợ Web Share Target** (hạn chế nền tảng của Safari/iOS; đã thêm dòng hướng dẫn *"Lưu vào Tệp"* trên `/import`, chưa kiểm trên iPhone thật).
- **Áp migration `0014_bright_devos.sql`** lên Supabase production.

### 6. Quyết định cần Hoang

- **Tạo bucket R2 riêng và lưu khóa `BACKUP_ENC_KEY`** trước khi mời beta đông (xem hướng dẫn chi tiết trong [docs/BACKUP.md](file:///home/antigravity/lehoang81-hub/Noteim/docs/BACKUP.md)). Thiếu 2 biến này app vẫn chạy bình thường, chỉ bỏ qua bước sao lưu và ghi thông báo vào `app_errors`.

### 7. Danh sách việc Hoang cần tự thử (sau khi merge, áp migration `0014` & đặt biến môi trường)

1. **Sao lưu hằng ngày (M8)**: đặt `BACKUP_ENC_KEY` + `BACKUP_R2_BUCKET` trên Vercel, đợi cron ngày chạy (hoặc gọi thử `/api/cron/audio-expiry` với `CRON_SECRET`), vào `/admin` kiểm dòng **"Sao lưu gần nhất"** hiện đúng ngày, trạng thái *"hoàn tất"* và số bảng; kiểm trên Cloudflare R2 thấy thư mục `backups/YYYY-MM-DD/` gồm các file `.enc`.
2. **Chia sẻ voice từ Zalo (M9)**:
   - Trên **Android** đã cài PWA Noteim: mở Zalo → giữ một tin nhắn voice / file `.m4a` → Chia sẻ → chọn **Noteim** → kiểm màn `/import?shared=1` hiện tên file và nút **Tải lên** / **Bỏ**.
   - Trên **iPhone**: mở `/import` kiểm dòng hướng dẫn *"Lưu vào Tệp"*.
3. **Hướng dẫn lần đầu (M10)**:
   - Đăng nhập bằng tài khoản mới hoàn toàn (0 buổi) → đồng ý Điều khoản → kiểm hộp thoại hướng dẫn 3 bước tự hiện, bấm **Bỏ qua** hoặc đi hết 3 bước → tải lại trang xác nhận không hiện lại.
   - Vào **Cài đặt > Xem lại hướng dẫn lần đầu** → xác nhận mở lại được.
   - Đăng nhập bằng tài khoản cũ đã có buổi → xác nhận **không** tự hiện làm phiền.


---

## Phase 1.9 — Hỏi AI thư mục nguyên tử, Tăng tốc tìm kiếm gom & Báo khi xử lý xong (M5, Web Push)

- **Nhánh**: `p1/09-thong-bao-tim-kiem`
- **PR nháp**: #116 (`https://github.com/lehoang81-hub/Noteim/pull/116`)
- **Migration mới**: `drizzle/0015_thin_jimmy_woo.sql` (**CHƯA áp lên prod**)

### 1. Đã làm được gì

- **A. Vá nợ Hỏi AI theo thư mục (`lib/data/server/folders.ts`, `monthly-quota.ts`, `chat-ai.ts`)**:
  - Bổ sung giới hạn tập trung trong `PLAN_LIMITS` (`folderChatPerDay`: Free 0 / Pro 30; `folderChatPerHourPerUser`: Free 0 / Pro 20).
  - Đếm nguyên tử **mọi lần gọi AI** (kể cả lỗi) trước khi gọi Gemini qua `share_rate_limits` (`fchat:u:<uid>` theo giờ + `fchat:f:<uid>:<fid>` theo ngày); trả mã lỗi cố định (`quota_exceeded`, `rate_limited`, `ai_unavailable`).
  - Loại toàn bộ buổi đang ở thùng rác (`deleted_at IS NOT NULL`) khỏi danh sách buổi của thư mục và ngữ cảnh gửi AI; gom truy vấn `transcript_segments` bằng `inArray`.
  - Chèn câu trả lời AI vào `folder_chat_messages` với `.onConflictDoNothing().returning()` (khắc phục lỗi 502 khi gửi song song câu hỏi có câu trả lời trùng).
- **B. Tăng tốc tìm kiếm (`searchAll` trong `lib/data/server/sessions.ts`, `components/search/search-screen.tsx`)**:
  - Câu tìm dưới 2 ký tự (sau `foldVi`) trả rỗng ngay (0 truy vấn DB).
  - Bỏ vòng lặp N+1: lấy tối đa 300 buổi mới nhất chưa xóa mềm, sau đó chạy song song 4 truy vấn gom `inArray` cho `session_details`, `action_items`, `transcript_segments`, `summary_versions` (tổng cố định **5 truy vấn SELECT**, không tăng theo số buổi).
  - Cắt kết quả theo trần (50 buổi, 200 đoạn, 100 việc) kèm cờ `has_more` và thông báo trên UI (`vi`/`en`/`ko`); áp trần tần suất 60 lần/phút/người qua `hitRateLimit`.
- **C. Báo khi xử lý xong (M5, Web Push)**:
  - Bảng `noteim.push_subscriptions` + migration `drizzle/0015_thin_jimmy_woo.sql` (có `GRANT SELECT, INSERT, UPDATE, DELETE` cho `noteim_app`, tối đa 5 thiết bị/người khóa bằng `SELECT ... FOR UPDATE` trên `noteim.users`).
  - Dùng `web-push` với 3 biến `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`mailto:`). Thiếu bất kỳ biến nào → tắt hẳn (ẩn mục **Thông báo** trong Cài đặt, API trả `503 push_not_configured`), không dùng khóa mặc định.
  - Chống SSRF bắt buộc ở `lib/push/endpoint.ts` (kiểm **lúc lưu** và **lần nữa lúc gửi**): chỉ `https` cổng 443, không `user:pass`, host thuộc danh sách trắng `fcm.googleapis.com`, `*.push.apple.com`, `updates.push.services.mozilla.com`, `*.notify.windows.com`. Khóa kép test cục bộ chỉ nới `127.0.0.1`/`localhost` khi đủ cả `PUSH_ALLOW_LOCAL_FOR_TESTS=1` VÀ `AUTH_FAKE=1` ngoài production.
  - Gắn `notifySessionPush` trong `lib/data/server/asr-pipeline.ts` khi buổi chuyển `done` hoặc `failed` (bọc `try/catch` hai lớp, lỗi gửi không làm hỏng xử lý buổi). Nội dung thông báo **trung tính tuyệt đối** (*"Buổi ghi âm đã xử lý xong"* / *"Buổi ghi âm xử lý lỗi, mở app để thử lại"* + `/s/<id>`), không đưa tiêu đề, tên người nói hay nội dung buổi. Phản hồi `404`/`410` tự xóa đăng ký.
  - Service Worker (`app/sw.js/route.ts`): xử lý sự kiện `push` và `notificationclick` (chỉ mở đường dẫn nội bộ cùng origin).
  - UI **Cài đặt > Thông báo** (`components/settings/notifications-section.tsx`, đủ `vi`/`en`/`ko`): mặc định tắt, chỉ xin quyền `Notification.requestPermission()` khi người dùng bấm bật, ghi rõ lưu ý iPhone (chỉ nhận khi đã cài ra Màn hình chính, iOS 16.4+), danh sách thiết bị đang bật và nút gỡ.
  - Đăng xuất (`components/auth/sign-out-button.tsx`, `lib/push/client.ts`): hủy đăng ký trên trình duyệt và xóa dòng trên máy chủ.

### 2. Quyết định khác kế hoạch (nếu có)

- Trong môi trường test cục bộ (`PUSH_ALLOW_LOCAL_FOR_TESTS=1` & `AUTH_FAKE=1` ngoài production), do `web-push@4.0.0` luôn mở TLS ngay cả với URL `http://`, nhánh gửi cục bộ dùng `webpush.generateRequestDetails` + `fetch` (vẫn ký VAPID JWT và mã hóa RFC 8291 `aes128gcm` thật), trong khi production luôn chạy `webpush.sendNotification` qua HTTPS.
- Đặt cài đặt Web Push thành mục riêng **Cài đặt > Thông báo** (`/settings/thong-bao`) và tự ẩn khi `/api/data/push-subscriptions` trả `503` (giống mẫu **Cài đặt > Tích hợp** ở P1.4).

### 3. Kết quả cổng (số liệu thật)

| Cổng | Kết quả | Chi tiết |
| --- | --- | --- |
| Unit tests (`tests/unit/*.test.mjs`) | **47/47 đạt** | Gồm 4 bộ mới `tests/unit/push-endpoint.test.mjs` (whitelist, SSRF, khóa kép) |
| `pnpm lint` (`eslint` + `check-rules`) | **Đạt (0 lỗi)** | `Bốn điều cấm: sạch` |
| `pnpm typecheck` | **Đạt (0 lỗi)** | `tsc --noEmit` sạch |
| `pnpm i18n:check` | **Đạt** | `vi`/`en`/`ko` khớp đúng **2015 khóa** |
| `pnpm db:test` | **Đạt** | 16/16 migration (`0000`–`0015`), **36/36 bảng** đủ quyền `noteim_app`; mục `5p` khớp 100% mẫu + 150 buổi cố định **5 SELECT** trong **11ms** (cắt 50/200/100 + `has_more=true`); mục `5q` CRUD + unique endpoint + cascade user |
| `pnpm build` | **Đạt** | Next.js 16.4.6 Turbopack + TypeScript sạch |
| Playwright E2E `p1-09.spec.ts` (**3 lần liên tiếp**) | **6/6 đạt × 3 lần** | Lần 1: 24.5s, Lần 2: 23.4s, Lần 3: 22.7s (**0 chập chờn**); kiểm thiếu VAPID trả `503 push_not_configured` |
| Playwright E2E hồi quy (`p0-*`, `p1-*`, `smoke`, `phone` + `desktop`) | **108/108 đạt** | 4 bỏ qua (`BETA_INVITE_ONLY=0` mặc định), **0 lỗi** |

### 4. Migration & SQL hoàn tác (**CHƯA áp lên prod**)

- **File**: `drizzle/0015_thin_jimmy_woo.sql`
- **Tóm tắt**: Tạo bảng `noteim.push_subscriptions` (`id`, `user_id` FK `ON DELETE CASCADE`, `endpoint` UNIQUE, `p256dh`, `auth`, `user_agent`, `created_at`, `last_success_at`, `failure_count`), chỉ mục `push_subscriptions_endpoint_key` & `push_subscriptions_user_idx`, và cấp quyền `GRANT SELECT, INSERT, UPDATE, DELETE` cho `noteim_app`.
- **Rủi ro**: Rất thấp — chỉ thêm bảng mới, không sửa bảng hiện có.
- **SQL hoàn tác**:
  ```sql
  DROP TABLE IF EXISTS "noteim"."push_subscriptions";
  ```

### 5. Biến môi trường mới Hoang cần đặt trên Vercel (để bật Web Push)

- `VAPID_PUBLIC_KEY`: khóa công khai VAPID (sinh bằng `npx web-push generate-vapid-keys`).
- `VAPID_PRIVATE_KEY`: khóa bí mật VAPID (giữ bí mật, chỉ đặt phía server).
- `VAPID_SUBJECT`: địa chỉ liên hệ dạng `mailto:admin@<ten-mien>`.
- Lưu ý: Thiếu bất kỳ biến nào trong 3 biến trên thì tính năng Web Push tự tắt hoàn toàn (ẩn UI, API trả `503`), không ảnh hưởng các phần khác của app.

### 6. CHƯA kiểm

- Thông báo đẩy Web Push thật trên điện thoại **Android** (FCM) và **iPhone** (APNs sau khi cài ra Màn hình chính, iOS 16.4+).
- Tốc độ tìm kiếm gom trên dữ liệu thật và kết nối mạng thật tới **Supabase** production.
- Áp migration `0015_thin_jimmy_woo.sql` lên Supabase production.

### 7. Quyết định cần Hoang

- Sinh cặp khóa VAPID (`npx web-push generate-vapid-keys`) và đặt `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` trên Vercel nếu muốn bật Web Push cho đợt beta; nếu chưa đặt ngay thì app vẫn hoạt động bình thường với mục Thông báo được ẩn.

### 8. Danh sách việc Hoang cần tự thử (sau khi merge, áp migration `0015` & đặt biến VAPID)

1. **Web Push trên Android / máy tính**: vào **Cài đặt > Thông báo**, bật công tắc → trình duyệt hiện hộp xin quyền → bấm Cho phép → quay ra ghi âm hoặc nhập một file nhỏ → khóa màn hình hoặc chuyển sang tab khác → xác nhận nhận được thông báo *"Buổi ghi âm đã xử lý xong"* (không hiện tiêu đề buổi), chạm vào mở đúng `/s/<id>`.
2. **Web Push trên iPhone (iOS 16.4+)**: cài Noteim ra Màn hình chính (Chia sẻ → Thêm vào Màn hình chính), mở app từ biểu tượng ngoài màn hình chính → bật công tắc trong **Cài đặt > Thông báo** → thử tương tự.
3. **Đăng xuất**: sau khi bật thông báo, vào **Cài đặt > Tài khoản > Đăng xuất**, đăng nhập lại vào **Cài đặt > Thông báo** xác nhận thiết bị cũ đã được gỡ sạch.
4. **Tìm kiếm nhanh**: mở `/search`, gõ 1 ký tự (không chạy tìm), gõ từ khóa ≥ 2 ký tự kiểm tốc độ phản hồi mượt trên điện thoại.


---

## Phase 1.10 — Biên bản họp mẫu Việt Nam (3 mẫu) + Xuất Word (`.docx`)

- **Nhánh**: `p1-10-bien-ban-viet-nam`
- **PR nháp**: #117 (`https://github.com/lehoang81-hub/Noteim/pull/117`)
- **Migration mới**: **Không có** (lưu nội dung biên bản trong bảng `noteim.session_outputs` sẵn có với `kind = "meeting_minutes"`).
- **Biến môi trường mới**: **Không có**.

### 1. Danh sách file đã thêm / sửa

- **Thêm mới**:
  - `lib/export/docx/filename.ts`: làm sạch tên file tiếng Việt có dấu (bỏ `/ \ : * ? " < > | & #` và ký tự điều khiển), dựng header `Content-Disposition` có cả `filename` (ASCII dự phòng) và `filename*` (RFC 5987 UTF-8).
  - `lib/export/docx/minutes.ts`: bộ dựng Word `.docx` thuần JS (thư viện `docx`, khổ A4, lề trái 3 cm / phải-trên-dưới 2 cm, phông Times New Roman 13pt, bảng đầu trang quốc hiệu – tiêu ngữ, 3 mẫu `agency` / `neighborhood` / `parents`, bảng công việc 3 cột, 2 khối chữ ký đối xứng **THƯ KÝ** – **CHỦ TRÌ**, trường `null` hiển thị dòng chấm `……………`).
  - `lib/export/docx/session-docs.ts`: bộ dựng Word `.docx` chung cho bản tóm tắt (`summary`) và bản chép lời (`transcript`, kèm lưu ý nhận dạng người nói chưa chắc và chặn phiên quá dài `export_too_large`).
  - `lib/export/docx/download-client.ts`: trợ giúp tải `.docx` phía trình duyệt.
  - `lib/outputs/minutes-prompt.ts`: prompt hệ thống theo từng mẫu (văn phong hành chính ngôi thứ ba, cấm bịa), khối `<transcript_data>` thoát `<` → `\u003c` và `>` → `\u003e`, và bộ chuẩn hóa/cắt mảng Zod (`noi_dung` ≤ 12, `ket_luan` ≤ 12, `viec_can_lam` ≤ 20).
  - `app/api/data/sessions/[id]/export/docx/route.ts`: route `GET /api/data/sessions/[id]/export/docx?kind=summary|transcript|minutes&outputId=...` (401/403 điều khoản/404 người khác hoặc phiên đã xóa mềm, giới hạn mềm 30 lượt/giờ/người, `Cache-Control: private, no-store`, ghi `audit_log` `export_docx`).
  - `components/session/detail/meeting-minutes-section.tsx`: giao diện chọn 3 mẫu, form hành chính tự nhập lưu `localStorage` (`try/catch`), nút **Tạo biên bản**, xem trước cuộn được kèm dòng nhắc đọc lại trước khi ký, và nút **Tải Word (.docx)**.
  - `tests/unit/docx-minutes.test.mjs`: 7 bài kiểm thử đơn vị (giải nén ZIP + kiểm XML hợp lệ, dữ liệu `null`/rỗng, ký tự `& < > "` & emoji, tên file RFC 5987, cắt mảng Zod, thoát `<`/`>` chống injection, xuất tóm tắt/bản chép lời & `export_too_large`).
  - `tests/e2e/p1-10.spec.ts`: kiểm thử E2E (`phone` + `desktop`) đủ 5 kịch bản bắt buộc.
- **Chỉnh sửa**:
  - `lib/outputs/types.ts`, `lib/data/server/outputs-ai.ts`, `lib/data/server/outputs.ts`, `app/api/data/sessions/[id]/outputs/route.ts` (tái dùng hoàn toàn `hitRateLimit` `out:s:` / `out:u:` từ `PLAN_LIMITS`, `maxDuration = 60`, `safeErrorCode`, `onConflictDoNothing().returning()`).
  - `lib/data/repository.ts`, `lib/data/remote/index.ts`, `lib/data/mock/index.ts`, `lib/data/server/audit.ts` (thêm action `"export_docx"`).
  - `components/session/detail/outputs-tab.tsx`, `components/session/detail/summary-tab.tsx`, `components/session/detail/transcript-tab.tsx`.
  - `messages/vi.json`, `messages/en.json`, `messages/ko.json`, `package.json`, `pnpm-lock.yaml` (thêm `docx`).

### 2. Kết quả từng cổng chất lượng (số liệu thật)

| Cổng | Kết quả | Chi tiết |
| --- | --- | --- |
| Unit tests (`tests/unit/*.test.mjs`) | **58/58 đạt** | Gồm **7/7** bài mới trong `tests/unit/docx-minutes.test.mjs` |
| `pnpm lint` (`eslint` + `check-rules`) | **0 lỗi** | `Bốn điều cấm: sạch` |
| `pnpm typecheck` | **0 lỗi** | `tsc --noEmit` sạch |
| `pnpm i18n:check` | **Đạt** | `vi`/`en`/`ko` khớp **2056 khóa** |
| `pnpm db:test` | **Đạt** | Không thêm migration; 16/16 migration, **36/36 bảng** đủ quyền `noteim_app` |
| `pnpm build` | **Đạt** | `NEXT_PUBLIC_AUTH_FAKE=1 NEXT_PUBLIC_DATA_SOURCE=remote NEXT_PUBLIC_CHIAMONEY_URL=https://chiamoney.vercel.app` |
| Playwright E2E (`p1-10`, `p1-02`, `smoke`, `phone` + `desktop`) | **18/18 đạt** | 2 bỏ qua (vuốt/nhấn giữ chỉ trên phone); gồm `p1-10.spec.ts` **4/4 đạt** và `p1-02.spec.ts` **6/6 đạt** |
| Chuyển `.docx` → PDF bằng LibreOffice (`soffice`) | **Chưa có `soffice`** | Sandbox không cài LibreOffice nên chưa chụp ảnh bố cục PDF |

### 3. CHƯA kiểm

- Chất lượng văn phong hành chính và độ chính xác trích xuất biên bản trên **Gemini API thật** với ghi âm cuộc họp tiếng Việt thực tế.
- Mở và sửa file `.docx` xuất ra trên **Microsoft Word thật** (Windows/macOS/mobile).
- Mở file `.docx` trên **Google Docs**.
- Tải và mở file `.docx` tiếng Việt có dấu trên **iPhone (Safari)** và **Android (Chrome)**.
- Bố cục in thật khổ A4 (căn lề 3-2-2-2 cm, ngắt trang bảng công việc và khối chữ ký; sandbox không có `soffice` để dựng PDF kiểm mắt).
- Kích thước file và thời gian dựng `.docx` với phiên ghi âm thực tế rất dài (2–3 giờ).

### 4. Quyết định tự đưa ra và lý do

- **Không thêm migration DB**: lưu `meeting_minutes` vào `noteim.session_outputs` (`data = { template, meta, content }`) để giữ kiến trúc gọn, tự động hưởng cascade xóa buổi/tài khoản, export chính chủ, và cách ly khỏi trang chia sẻ công khai `/p/[shareId]`.
- **Cache theo `(bản chữ, kind, template, version)` và cho phép cập nhật `meta` trên bản cache**: nếu người dùng đã tạo biên bản mẫu `agency` rồi chỉ sửa lại tên cơ quan/số văn bản trong form tay, bấm tạo lại sẽ cập nhật `meta` trên bản cache mà không gọi lại Gemini và không trừ thêm lượt.
- **Đặt ngưỡng `export_too_large` cho bản chép lời ở 5.000 đoạn / 1,5 triệu ký tự**: dư sức cho phiên 3 giờ nhưng chặn được request bất thường gây hết RAM serverless trên Vercel.

### 5. Việc còn nợ / rủi ro

- Khi tải `.docx` bản biên bản trên trình duyệt di động có đường truyền chậm, nút tải đang dùng `fetch` + `Blob` (để hiển thị đúng thông báo lỗi `429`/`413` thay vì trang JSON thô); cần thử thực tế trên iOS Safari xem tên file UTF-8 có dấu có giữ đúng không.
- Nếu cuộc họp có rất nhiều mục công việc (15–20 dòng) khiến khối chữ ký bị tách sang trang sau một mình, có thể tinh chỉnh thêm `cantSplit` / `keepNext` sau khi Hoang mở thử bằng Word thật.

---

## Phase 1.11 — Hiểu tiền và ngày kiểu Việt (PR #118, nhánh `p1-11-tien-ngay-viet-nam`)

### 1. Làm được gì

- **Phần A — Bộ giải mã tiền tiếng Việt thuần (`lib/vi/money.ts`)**:
  - Xây dựng bảng đơn vị data-driven (`VI_MONEY_UNITS`): `nghìn/ngàn/k` (1.000), `chục` (10.000), `trăm` (100.000), `lít` (100.000 — **chỉ nhận khi có ngữ cảnh tiền hoặc cụm ngắn độc lập, KHÔNG nhận `"hai lít nước"`, `"3 lít xăng"`, `"một lít dầu"`, `"2 lít sữa"`**), `triệu/tr/củ` (1.000.000), `tỷ/tỉ` (1.000.000.000).
  - Xử lý số viết bằng chữ tiếng Việt (có và không dấu, `mốt`, `tư`, `lăm`, `linh/lẻ`, `rưỡi` = +0,5 đơn vị đứng trước), dạng viết tắt (`25k`, `1tr2`, `1,5tr`, `1.500.000đ`, `1,500,000`), và cụm mơ hồ (`"một cọc"`, `"vài củ"`, `"khoảng hai ba triệu"`, `"hai ba trăm"`, `"gần chục triệu"`, số trơn không đơn vị) trả `{ amount_vnd: null, ambiguous: true }`.
  - Giới hạn an toàn: chuỗi đầu vào tối đa 200 ký tự, trần số tiền `1.000.000.000.000` đ (1.000 tỷ), không bao giờ ném lỗi.
  - Tích hợp vào `lib/data/server/intents-ai.ts` thay thế hàm `extractMentionedAmountsVnd` cũ, hỗ trợ trường `amount_text` trong validator, và giữ nguyên thứ tự xuất hiện theo vị trí trong bản chữ. Giữ nguyên `stripMoneyLikeTokens` và toàn bộ 18 bài test `chiamoney-handoff.test.mjs`.
- **Phần B — Bộ giải mã ngày tương đối & âm lịch UTC+7 (`lib/vi/lunar.ts`, `lib/vi/date.ts`)**:
  - Tự cài đặt thuật toán chuyển đổi Âm lịch – Dương lịch Việt Nam múi giờ **UTC+7** (theo công thức thiên văn Meeus / Hồ Ngọc Đức, không thêm thư viện ngoài): `solarToLunarVN`, `lunarToSolarVN`, `getTetSolarDateVN`, `getTetEveSolarDateVN`.
  - `toVnDateParts` luôn quy đổi mốc tham chiếu về **ngày Việt Nam (UTC+7)** — đã kiểm mốc 00:30 sáng giờ VN (= 17:30 UTC hôm trước) tính đúng là ngày mới ở Việt Nam.
  - `resolveVietnameseDate(phrase, referenceDateVN)`:
    - Ngày tuyệt đối đủ ngày/tháng (`15/12/2026`, `15/12`) → `needsConfirmation: false`.
    - `"mùng 5"` / `"mồng năm"` không kèm tháng → lấy lần gần nhất sắp tới, gắn `needsConfirmation: true`.
    - Ngày tương đối (`hôm nay`, `ngày mai`, `ngày kia`, `thứ Hai..Chủ nhật` + `tuần này/tuần sau/tuần tới`, `đầu tháng sau`, `cuối tháng` kể cả tháng 2 nhuận 2028) & Âm lịch (`15 âm`, `rằm`, `mùng 1 âm`, `rằm tháng Giêng`, `30 Tết`, `mùng 1 Tết`, `Trung thu`, `ngày D tháng M [nhuận] âm`) → trả ngày dương lịch đúng + `needsConfirmation: true`.
    - Cụm mơ hồ (`"tuần sau"` không thứ, `"cuối tuần"`, `"trước Tết"`, `"sau Tết"`) và ngày không tồn tại (`31/04`, `30/02`, `29/02/2026`) → `{ date: null, ambiguous: true, needsConfirmation: true }`.
- **Tích hợp Đầu ra (`action_items`), Lịch (`.ics` / Google Calendar) & Biên bản họp**:
  - `lib/outputs/types.ts`: thêm trường tùy chọn `due_text` (≤ 80 ký tự) vào `ActionItemOutputEntrySchema` — tương thích ngược 100% với bản ghi cũ trong `jsonb`, **không cần migration DB**.
  - `lib/data/server/outputs-ai.ts` & `lib/data/server/outputs.ts`: AI chỉ trích nguyên văn cụm hạn ngày vào `due_text`; code xác định gọi `resolveVietnameseDate(due_text, sessionRow.createdAt)` theo ngày VN của buổi ghi âm.
  - Thêm API `PATCH /api/data/sessions/[id]/outputs/[outputId]` (`{ item_index, confirm_due_date: true }`, kiểm 401/403/404/400, ghi `audit_log` `"output_due_date_confirmed"` không lưu nội dung).
  - Giao diện `components/session/detail/outputs-tab.tsx` (đủ `vi`/`en`/`ko`): khi `due_date` còn trong `needs_confirmation`, hiện chip `"<cụm gốc> → DD/MM/YYYY"` kèm nút **"Xác nhận ngày"**; nút xuất lịch (`.ics` / Google Calendar) bị **ẩn hoàn toàn** cho tới khi người dùng bấm xác nhận.
  - Biên bản họp (`lib/export/docx/minutes.ts`): giữ nguyên in cột hạn (`viec_can_lam[].han`) đúng nguyên văn cụm người nói nếu chưa xác nhận, không tự đổi sang ngày dương.

### 2. Bảng đối chiếu 16 mốc âm lịch 2025–2027 (nguồn độc lập & lưu ý sai khác)

Thuật toán `lib/vi/lunar.ts` (Meeus / Hồ Ngọc Đức, **múi giờ Việt Nam UTC+7**) đã được đối chiếu vòng ngược (`lunarToSolarVN` ↔ `solarToLunarVN`) và kiểm chéo với lịch âm tích hợp ICU của Node.js (`Intl.DateTimeFormat("en-US-u-ca-chinese", { timeZone: "Asia/Ho_Chi_Minh" })`):

| # | Mốc âm lịch | Ngày âm | Kết quả `lib/vi/lunar.ts` (VN UTC+7) | Đối chiếu ICU `u-ca-chinese` | Ghi chú |
|---|---|---|---|---|---|
| 1 | Tết Nguyên đán 2025 | 01/01/2025 | **29/01/2025** | 1/1/2025 | Khớp 100% |
| 2 | Rằm tháng Giêng 2025 | 15/01/2025 | **12/02/2025** | 1/15/2025 | Khớp 100% |
| 3 | Mùng 1 tháng 6 thường 2025 | 01/06/2025 | **25/06/2025** | 6/1/2025 | Khớp 100% |
| 4 | Mùng 1 tháng 6 nhuận 2025 | 01/06N/2025 | **25/07/2025** | 6bis/1/2025 | Khớp 100% (tháng nhuận) |
| 5 | Trung thu 2025 | 15/08/2025 | **06/10/2025** | 8/15/2025 | Khớp 100% |
| 6 | Tất niên 2025 (29 Tết) | 29/12/2025 | **16/02/2026** | 12/29/2025 | Khớp 100% (năm thiếu) |
| 7 | Tết Nguyên đán 2026 | 01/01/2026 | **17/02/2026** | 1/1/2026 | Khớp 100% |
| 8 | Rằm tháng Giêng 2026 | 15/01/2026 | **03/03/2026** | 1/15/2026 | Khớp 100% |
| 9 | Giỗ Tổ Hùng Vương 2026 | 10/03/2026 | **26/04/2026** | 3/10/2026 | Khớp 100% |
| 10 | Tết Đoan Ngọ 2026 | 05/05/2026 | **19/06/2026** | 5/5/2026 | Khớp 100% |
| 11 | Lễ Vu Lan 2026 | 15/07/2026 | **27/08/2026** | 7/15/2026 | Khớp 100% |
| 12 | Trung thu 2026 | 15/08/2026 | **25/09/2026** | 8/15/2026 | Khớp 100% |
| 13 | Ông Công ông Táo 2026 | 23/12/2026 | **30/01/2027** | 12/23/2026 | Khớp 100% |
| 14 | Tất niên 2026 (29 Tết) | 29/12/2026 | **05/02/2027** | 12/29/2026 | Khớp 100% (năm thiếu, không có 30 Tết) |
| 15 | Tết Nguyên đán 2027 | 01/01/2027 | **06/02/2027** | 12/30/2026 (*) | Khớp mốc lịch VN trong đề bài |
| 16 | Rằm tháng Giêng 2027 | 15/01/2027 | **20/02/2027** | 1/14/2027 (*) | Khớp 14 ngày sau Tết 06/02/2027 |

- **Lưu ý sai khác 1 (ví dụ trong đề bài dòng 75)**: Đề bài ở mục B có viết ví dụ minh họa `"rằm tháng Giêng → 05/02/2027"`, trong khi ở mục 4 nêu mốc chuẩn `"Tết Nguyên đán 2027 = 06/02/2027"`. Thực tế theo lịch âm Việt Nam UTC+7, ngày **05/02/2027 là 29 Tết (Tất niên năm Bính Ngọ)**, còn **Rằm tháng Giêng 2027 (15/01 âm) là ngày 20/02/2027** (sau Mùng 1 Tết `06/02/2027` đúng 14 ngày). Code giữ đúng kết quả thiên văn `20/02/2027` và ghi rõ sai khác này thay vì sửa im lặng.
- **Lưu ý sai khác 2 (`*` trên bảng ICU)**: Điểm Sóc tháng Giêng năm Đinh Mùi 2027 rơi vào khoảng **22:56 ngày 06/02/2027 giờ Việt Nam (UTC+7)** (= 23:56 UTC+8). Do lệch xấp xỉ ở sát ranh giới nửa đêm của lịch Trung Quốc (`u-ca-chinese` tính theo UTC+8), ICU trong Node.js xếp sang `07/02/2027`, còn lịch Việt Nam UTC+7 (`lib/vi/lunar.ts`) tính chính xác là **06/02/2027**.

### 3. Kết quả cổng (số liệu thật)

| Cổng | Kết quả | Chi tiết |
|---|---|---|
| Unit tests (`node --test --experimental-strip-types tests/unit/*.test.mjs`) | **69/69 đạt** | Gồm `vi-money.test.mjs` (**79 ca tiền + trích thoại + 1.000 chuỗi thuộc tính**), `vi-date-lunar.test.mjs` (**47 ca ngày + 16 mốc âm lịch + 10 cụm âm lịch + 1.000 chuỗi thuộc tính**), `chiamoney-handoff.test.mjs` (18/18), `calendar.test.mjs` (15/15), `docx-minutes.test.mjs` (7/7) |
| `pnpm lint` (ESLint + `check-rules.mjs`) | **Đạt (0 lỗi)** | `Bốn điều cấm: sạch` |
| `pnpm typecheck` (`tsc --noEmit`) | **Đạt (0 lỗi)** | Đã bật `allowImportingTsExtensions: true` để chạy test đơn vị trực tiếp trên Node 22 |
| `pnpm i18n:check` | **Đạt** | `vi/en/ko` cùng **2060 khóa** (thêm 4 khóa xác nhận ngày) |
| `pnpm db:test` | **Đạt** | 16/16 migration, 36/36 bảng quyền `noteim_app`, toàn bộ 17 mục kiểm tra DB |
| `pnpm build` | **Đạt** | `NEXT_PUBLIC_AUTH_FAKE=1 NEXT_PUBLIC_DATA_SOURCE=remote NEXT_PUBLIC_CHIAMONEY_URL=https://chiamoney.vercel.app` |
| Playwright E2E (`p1-11`, `p1-02`, `p1-05`, `p1-06`, `p1-10`, `smoke`, `phone` + `desktop`) | **28/28 đạt** | 2 bỏ qua (vuốt/nhấn giữ chỉ trên phone); gồm `p1-11.spec.ts` **2/2 đạt** (phone 8,4s, desktop 6,9s), `p1-10.spec.ts` **4/4 đạt**, `p1-02/05/06/smoke` **22/22 đạt** |

### 4. Quyết định khác kế hoạch / lưu ý kỹ thuật

- **Không thêm migration DB và không thêm biến môi trường mới**: trường `due_text` lưu tùy chọn trong cột `jsonb` của `noteim.session_outputs`, tương thích ngược 100% với bản ghi cũ.
- **Không sửa repo ChiaMoney**: toàn bộ quy đổi tiền Việt diễn ra ở phía Noteim trước khi xuất dòng sang ChiaMoney (`formatChiaMoneyLine`).
- **Sắp xếp kết quả `extractMentionedAmountsVnd` theo vị trí xuất hiện trong bản chữ**: tránh trường hợp một con số ở đoạn cuối (ví dụ `"4,2 tỷ"`) đứng trước khoản chi ở đoạn đầu (`"hai củ rưỡi"`).

### 5. CHƯA kiểm

- Chất lượng nhận dạng tiếng lóng tiền và cụm ngày nói tự nhiên của **Soniox thật** và **Gemini thật** trên giọng nói thực tế 3 miền Bắc – Trung – Nam.
- Trải nghiệm bấm chip **"Xác nhận ngày"** và tải file `.ics` mở trực tiếp vào ứng dụng Lịch trên **iPhone (Safari)** và **Android (Chrome)** thật.
- Độ chính xác thiên văn của lịch âm Việt Nam ở các mốc xa trong tương lai (từ năm 2030 trở đi).

### 6. Việc Hoàng tự thử trên điện thoại

1. Ghi âm hoặc nhập một câu có tiếng lóng tiền và ngày tương đối, ví dụ: *"Anh Minh trả hai củ rưỡi tiền phòng, nhắc gửi báo cáo thứ Sáu tuần sau"* hoặc *"Đóng quỹ lớp ba lít trước rằm tháng Giêng"*.
2. Mở tab **Đầu ra** → bấm **Tìm việc cần chuyển đi**: kiểm tra thẻ chi tiêu nhận đúng `2.500.000` (hoặc `300.000`), xác nhận và bấm **Gửi sang ChiaMoney** xem dòng gửi đi có đúng số tiền không.
3. Thử một câu mơ hồ (*"chi vài củ"*, *"mua hai lít nước"*): kiểm tra Noteim **không** tự bịa số tiền.
4. Bấm **Tạo danh sách việc cần làm**: kiểm tra hạn ngày hiện chip `<cụm gốc> → DD/MM/YYYY` kèm nút **Xác nhận ngày**, và nút **Thêm vào lịch** chưa hiện khi chưa bấm xác nhận.
5. Bấm **Xác nhận ngày** → nút **Thêm vào lịch** hiện ra → tải `.ics` mở vào Lịch trên điện thoại kiểm tra đúng ngày dương lịch.

---

## Phase 1.12 — Noteim MCP (chỉ đọc, OAuth 2.1 + PKCE S256, Streamable HTTP)

Nhánh: `p1-12-mcp` (PR nháp **#119**). **Không merge, CHƯA áp migration `0016` lên production, không sửa repo ChiaMoney/Duongrung360, không thêm biến môi trường mới.**

### 1. Làm được gì (đã tích hợp đủ góp ý giữa chừng A1–A6 & B7–B10)

- **Việc A — Máy chủ MCP Streamable HTTP stateless (`app/api/mcp/route.ts`, `lib/mcp/tools.ts`, `lib/mcp/security.ts`)**:
  - Cài SDK chính thức `@modelcontextprotocol/sdk` (`1.32.2`), chạy chế độ **stateless** (`WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined })`), `runtime = "nodejs"`, `maxDuration = 60`, không lưu phiên trong RAM (tương thích Vercel Hobby).
  - Kiểm tra header `Origin` chống DNS rebinding (chấp nhận không có `Origin`, cùng origin máy chủ, `https://claude.ai`, `https://chatgpt.com`, loopback; ngoài ra trả `403 { error: "invalid_origin" }`).
  - Thiếu / sai / hết hạn / bị thu hồi / thiếu phạm vi token → trả `401` kèm `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource", scope="notes:read", error="..."`.
  - Đúng **6 công cụ chỉ đọc** (`annotations: { readOnlyHint: true, openWorldHint: false }`), tên và mô tả tiếng Anh, nội dung trả về tiếng Việt, đầu vào kiểm bằng Zod, mọi phản hồi giới hạn **≤ 40.000 ký tự** (`capMcpJsonPayload` kèm `truncated: true`) và gắn `content_notice` cố định:
    1. `list_folders()` — danh sách thư mục và số buổi hợp lệ (loại thùng rác + buổi mẫu).
    2. `list_sessions({ folder_id?, since?, until?, limit ≤ 30, cursor? })` — siêu dữ liệu buổi, ngày giờ Việt Nam, đường dẫn mở trong Noteim.
    3. `search_notes({ query, folder_id?, since?, until?, limit ≤ 10 })` — tái sử dụng `searchAll` gom `inArray` (không N+1), trích đoạn ≤ 300 ký tự kèm mốc giây và tên người nói.
    4. `get_session({ session_id })` — siêu dữ liệu, tóm tắt, việc cần làm (đã giải mã tên người phụ trách từ `contacts.name`, không trả mã nội bộ), ý định/biên bản nếu có; **không** trả toàn bộ bản chép, **không** trả `audio_path`/URL âm thanh.
    5. `get_transcript({ session_id, offset?, limit_chars ≤ 12000 })` — phân trang bằng `next_offset`, có `speaker`, `start_sec`, `text`.
    6. `list_action_items({ status?: "open"|"all", due_before? })` — truy vấn `INNER JOIN sessions` (không cắt ngầm 200 buổi), khử trùng giữa `action_items` và `session_outputs` theo `(session_id, văn bản chuẩn hóa)`, giải mã tên người phụ trách từ `contacts`, trả `truncated: true, truncated_reason: "limit_100"` nếu vượt 100 mục, chỉ trả việc có ngày đã xác nhận hoặc không có ngày kèm `needs_confirmation`.
  - **Nhất quán lọc trên cả 6 công cụ**: lọc `user_id = caller.userId`, `deleted_at IS NULL`, và `is_sample = false`. Buổi của người khác và buổi không tồn tại đều trả cùng mã lỗi `not_found`.
  - **Hạn mức MCP (`lib/data/server/monthly-quota.ts` — `PLAN_LIMITS`)**: không gọi Gemini, không dùng hạn mức AI; dùng `hitRateLimit` khóa theo token (đợt **20 lượt/phút**) và theo người dùng (**Free 60 lượt/giờ**, **Pro 300 lượt/giờ**), vượt trả `429 { error: "rate_limited" }` kèm `Retry-After`.
- **Việc B — Máy chủ ủy quyền OAuth 2.1 (`lib/mcp/oauth.ts`, `app/.well-known/*`, `app/api/oauth/*`, `app/authorize/page.tsx`, `components/mcp/authorize-screen.tsx`)**:
  - Metadata RFC 9728 (`/.well-known/oauth-protected-resource`) và RFC 8414 + RFC 9207 (`/.well-known/oauth-authorization-server` có `authorization_response_iss_parameter_supported: true`).
  - Đăng ký client động RFC 7591 (`POST /api/oauth/register`) với danh sách trắng `redirect_uri` chặt và giới hạn 20 client/giờ/IP; ghi `redirect_uris` bằng `sql\`...::jsonb\`` tường minh (giữ lớp đọc phòng thủ thứ hai).
  - Trang đồng ý `GET /authorize` + `POST /api/oauth/authorize`: bắt buộc đăng nhập NextAuth (chưa đăng nhập → `/login?callbackUrl=...`), `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, `Cache-Control: no-store`, kiểm `state`, PKCE `S256` (từ chối `plain`), kiểm `resource` RFC 8707 (`invalid_target` nếu khác `<origin>/api/mcp`). Hiển thị tên client gắn nhãn **"Tên do ứng dụng tự khai"**, **tên miền đích sẽ nhận mã** (`claude.ai`, `chatgpt.com`, hoặc ứng dụng trên máy bạn `localhost`), và **cảnh báo chống lừa đảo gửi link** trước nút Cho phép.
  - Đổi mã & xoay vòng `POST /api/oauth/token`: giới hạn **60 lượt/10 phút/IP** (`rate_limited`), chỉ lưu **SHA-256** của `code`/access/refresh token (token ≥ 256 bit), `code` dùng một lần nguyên tử (`used_at IS NULL`, hết hạn 10 phút), access token 1 giờ, refresh token 60 ngày **xoay vòng trong một `db.transaction`**, phát hiện dùng lại refresh token cũ → thu hồi toàn bộ chuỗi `family_id`.
  - Cập nhật `last_used_at` bằng `await` có điều tiết (chỉ ghi khi chưa có hoặc cũ hơn 5 phút, bọc `try/catch` không làm hỏng lượt đọc).
  - Quản lý kết nối (`GET /api/data/mcp/connections`, `DELETE /api/data/mcp/connections/[familyId]`): thu hồi ngay cả access + refresh token theo `family_id`, ghi `audit_log` (`mcp_authorized`, `mcp_revoked`).
  - Dọn dẹp định kỳ gắn vào cron hằng ngày `/api/cron/audio-expiry` (bọc `try/catch` riêng, **không thêm lịch cron mới**): xóa `mcp_auth_codes` hết hạn quá 1 ngày và `mcp_clients` quá 7 ngày chưa từng có token/code.
  - Xóa tài khoản (`lib/data/server/account.ts`): `ON DELETE CASCADE` xóa sạch `mcp_auth_codes` + `mcp_tokens` và bước dọn bổ sung xóa luôn `mcp_clients` mồ côi gắn với người dùng bị xóa (sạch cả 3 bảng MCP).
  - `app/sw.js/route.ts`: không bao giờ cache `/authorize`, `/.well-known/*`, `/api/*`.
  - `lib/data/server/backup.ts`: bỏ qua 3 bảng MCP (`mcp_clients`, `mcp_auth_codes`, `mcp_tokens`) khỏi bản sao lưu hằng ngày để không đưa băm token/client tạm vào R2.
- **Việc C — Giao diện (`components/settings/mcp-section.tsx`, `components/settings/settings-screen.tsx`, `components/session/detail/ai-tab.tsx`, `components/library/folder-detail.tsx`)**:
  - Mục **Cài đặt → "Kết nối AI (MCP)"** (`/settings/ket-noi-ai`): hiện địa chỉ máy chủ tự lấy từ origin hiện tại + nút sao chép, 3 bước ngắn cho Claude + ghi chú thận trọng cho ChatGPT ("tùy gói của OpenAI, xem hướng dẫn của họ"), danh sách kết nối đang hoạt động (tên client, ngày kết nối, lần dùng gần nhất, nút **Thu hồi**), 4 câu hỏi mẫu tiếng Việt bấm sao chép (ôn thi/nghiên cứu + đi làm), và dòng nhắc quyền riêng tư.
  - Nút phụ **"Hỏi tiếp bằng Claude/ChatGPT của bạn"** dẫn tới `/settings/ket-noi-ai` tại vị trí báo hết/khóa lượt Hỏi AI ở chi tiết buổi (`ai-tab.tsx`) và thư mục (`folder-detail.tsx`).
  - Đủ chuỗi `vi`/`en`/`ko`, không dùng `text-danger` (dùng `text-tag-risk`), không tràn ngang trên 390px và 1280px.

### 2. Nguyên nhân gốc lỗi `/authorize` trong E2E (trả lời góp ý A1)

- **Kiểm chứng `jsonb`**: đã kiểm tra trực tiếp Drizzle + `postgres.js` + PGlite — cột `redirect_uris` **không** bị mã hóa chuỗi hai lần (`jsonb_typeof(redirect_uris)` là `'array'`). Tuy vậy vẫn bổ sung cast tường minh `sql\`${JSON.stringify(redirectUris)}::jsonb\`` ở phía ghi (lớp 1), giữ đoạn đọc phòng thủ (lớp 2), và thêm kiểm tra SQL thô `SELECT jsonb_typeof(redirect_uris)` = `'array'` trong `scripts/db-test.mjs` mục `5r`.
- **Nguyên nhân gốc thực sự**:
  1. `lib/db/index.ts` trước đây giữ biến singleton `let cached` ở phạm vi module. Trong bản build **Next.js 16 + Turbopack** (`next start`), Server Component trang `/authorize/page.tsx` (trang RSC đầu tiên của Noteim gọi trực tiếp `getDb()`) và các API Route (`/api/oauth/register`, `/api/oauth/authorize`) bị đóng gói vào **hai server chunk khác nhau**, nên mỗi chunk khởi tạo một pool `postgres.js` riêng.
  2. `scripts/pglite-server.mjs` dùng `PGLiteSocketServer` với mặc định **`maxConnections = 1`**. Khi API chunk mở kết nối #1 và giữ nhàn rỗi (`idle_timeout: 20`), trang `/authorize` (RSC chunk) mở kết nối #2 và bị PGlite từ chối (`"Too many connections"`), khiến `validateAuthorizeRequest` ném lỗi DB bị bắt thành `invalid_request` / `500`.
- **Khác biệt giữa PGlite và Postgres thật (Supabase)**:
  - Postgres thật cho phép nhiều kết nối song song nên không lập tức lỗi ở kết nối thứ 2 như PGlite (`maxConnections = 1`).
  - Tuy nhiên, chuyển singleton sang `globalThis.__noteimDb` trong `lib/db/index.ts` là **cải tiến thật cho cả production trên Vercel + Supabase**, vì tránh rò rỉ mở nhiều pool `postgres.js` song song trong cùng một tiến trình Node giữa các chunk RSC và API.
  - Bằng chứng: sau khi đưa `cached` lên `globalThis.__noteimDb` và **giữ nguyên `scripts/pglite-server.mjs` ở mặc định `maxConnections = 1`**, toàn bộ E2E `p1-12.spec.ts` đạt 2/2 (`phone` + `desktop`).

### 3. Danh sách `redirect_uri` đã cho phép & nguồn tài liệu xác minh

| `redirect_uri` / Mẫu | Trạng thái | Nguồn tài liệu chính thức đã xác minh |
|---|---|---|
| `https://claude.ai/api/mcp/auth_callback` | **Cho phép** | Tài liệu Anthropic Custom Connectors (*Get started with custom connectors using remote MCP*, `support.claude.com/en/articles/11175166`) và yêu cầu Phase 1.12 |
| `https://chatgpt.com/connector_platform_oauth_redirect` | **Cho phép** | Tài liệu OpenAI Developers (`developers.openai.com/plugins/build/auth`, đã đối chiếu trực tiếp) |
| `https://chatgpt.com/connector/oauth/<callback_id>` | **Cho phép** (đúng 1 phân đoạn ký tự `[A-Za-z0-9._-]`) | Tài liệu OpenAI Developers (`developers.openai.com/plugins/build/auth`) |
| `http://127.0.0.1:<port>/...` và `http://localhost:<port>/...` | **Cho phép** (bắt buộc có cổng, cấm `..`, `#`, `user:pass`) | RFC 8252 §7.3 (loopback redirect cho client MCP trên máy như Claude Code, Cursor cục bộ, `mcp-remote`) |
| `https://claude.com/api/mcp/auth_callback` | **ĐÃ BỎ (từ chối 400)** | Chỉ thấy trên bài viết bên thứ ba, chưa xác minh được trên tài liệu chính thức của Anthropic (xử lý theo góp ý B9) |
| Client web khác (Cursor web, v.v.) | **Chưa cho phép** | Chưa xác minh được callback chính thức; ghi nhận ở mục CHƯA kiểm để Hoàng bổ sung sau khi cần |

### 4. Danh sách file đổi, Migration & Biến môi trường

- **Thêm mới (15 file)**:
  - `drizzle/0016_wild_wolverine.sql`, `drizzle/meta/0016_snapshot.json`
  - `lib/mcp/security.ts`, `lib/mcp/oauth.ts`, `lib/mcp/tools.ts`
  - `app/.well-known/oauth-protected-resource/route.ts`, `app/.well-known/oauth-authorization-server/route.ts`
  - `app/api/oauth/register/route.ts`, `app/api/oauth/authorize/route.ts`, `app/api/oauth/token/route.ts`
  - `app/authorize/page.tsx`, `components/mcp/authorize-screen.tsx`
  - `app/api/mcp/route.ts`, `app/api/data/mcp/connections/route.ts`, `app/api/data/mcp/connections/[familyId]/route.ts`
  - `components/settings/mcp-section.tsx`
  - `tests/unit/mcp-security.test.mjs`, `tests/e2e/p1-12.spec.ts`
- **Cập nhật (16 file)**:
  - `package.json`, `pnpm-lock.yaml` (thêm `@modelcontextprotocol/sdk`)
  - `lib/db/schema.ts`, `lib/db/index.ts`, `drizzle/meta/_journal.json`
  - `lib/data/server/monthly-quota.ts`, `lib/data/server/audit.ts`, `lib/data/server/backup.ts`, `lib/data/server/account.ts`
  - `app/api/cron/audio-expiry/route.ts`, `proxy.ts`, `app/sw.js/route.ts`
  - `components/settings/settings-screen.tsx`, `components/session/detail/ai-tab.tsx`, `components/library/folder-detail.tsx`
  - `messages/vi.json`, `messages/en.json`, `messages/ko.json`
  - `scripts/db-test.mjs`, `docs/P1_COMPLETION_REPORT.md`, `docs/LOG.md`
- **Migration**: `drizzle/0016_wild_wolverine.sql` (**CHƯA áp lên prod**):
  - Tạo 3 bảng mới `noteim.mcp_clients`, `noteim.mcp_auth_codes`, `noteim.mcp_tokens` với khóa ngoại `ON DELETE CASCADE` theo `users(id)` và `mcp_clients(client_id)`, các chỉ mục duy nhất theo `access_token_hash` / `refresh_token_hash`, và khối `GRANT SELECT, INSERT, UPDATE, DELETE ... TO "noteim_app"` cho cả 3 bảng.
  - **Rủi ro**: rất thấp (chỉ thêm bảng mới, không sửa bảng hiện có).
  - **SQL hoàn tác (rollback)**:
    ```sql
    DROP TABLE IF EXISTS "noteim"."mcp_tokens";
    DROP TABLE IF EXISTS "noteim"."mcp_auth_codes";
    DROP TABLE IF EXISTS "noteim"."mcp_clients";
    DELETE FROM "noteim"."__drizzle_migrations" WHERE hash = (SELECT hash FROM "noteim"."__drizzle_migrations" ORDER BY id DESC LIMIT 1);
    ```
- **Biến môi trường mới**: **KHÔNG có** (dùng lại `DATABASE_URL`, `NEXTAUTH_SECRET`, `NEXTAUTH_URL` sẵn có).

### 5. Kết quả cổng (số liệu thật, mỗi file E2E chạy trên DB PGlite sạch riêng)

| Cổng | Kết quả | Chi tiết |
|---|---|---|
| Unit tests (`node --test --experimental-strip-types tests/unit/*.test.mjs`) | **78/78 đạt** | Gồm **8 bài mới** trong `tests/unit/mcp-security.test.mjs`: token 256-bit + SHA-256 + timing-safe; PKCE S256 (đúng, sai verifier, từ chối `plain`); allowlist `redirect_uri` (Claude, ChatGPT, loopback, từ chối `claude.com` & biến thể lạ); kiểm `resource` RFC 8707 & tên miền đích; kiểm `Origin`; cắt trần 40.000 ký tự + `truncated` + `content_notice`; scope/mã lỗi/`WWW-Authenticate`; hằng số TTL OAuth |
| `pnpm lint` (ESLint + `check-rules.mjs`) | **Đạt (0 lỗi)** | `Bốn điều cấm: sạch` |
| `pnpm typecheck` (`tsc --noEmit`) | **Đạt (0 lỗi)** | Không lỗi kiểu |
| `pnpm i18n:check` | **Đạt** | `vi/en/ko` cùng **2107 khóa** |
| `pnpm db:test` | **Đạt** | 17/17 migration, **39/39 bảng** đủ `GRANT SELECT, INSERT, UPDATE, DELETE` cho `noteim_app`; mục `5r`: `jsonb_typeof(redirect_uris)='array'`, loại token hết hạn (`expires_at < now()`), dọn code > 1 ngày & client mồ côi > 7 ngày, xóa tài khoản sạch cả 3 bảng MCP; mục `5n`: sao lưu/khôi phục 38 bảng (445 dòng) khớp 100% |
| `pnpm build` | **Đạt** | Build với `NEXT_PUBLIC_AUTH_FAKE=1 NEXT_PUBLIC_DATA_SOURCE=remote NEXT_PUBLIC_CHIAMONEY_URL=https://chiamoney.vercel.app` |
| `tests/e2e/p1-12.spec.ts` (DB sạch, `phone` + `desktop`) | **2/2 đạt** | `phone` 13,7s + `desktop` 12,5s (32,1s); chạy qua SDK chính thức `@modelcontextprotocol/sdk` (`Client` + `StreamableHTTPClientTransport`): đủ 11 kịch bản + `resource` RFC 8707 hợp lệ & `invalid_target` + cảnh báo chống lừa đảo & tên miền đích ở `/authorize` + từ chối `claude.com` + chấp nhận `chatgpt.com` + cô lập user B trên **cả 6 công cụ** (`get_session`/`get_transcript` trả đúng cùng lỗi `not_found` như id không tồn tại) + buổi thùng rác biến mất ở mọi công cụ + xoay vòng refresh & dùng lại thu hồi cả chuỗi + chèn lệnh đi kèm `content_notice` + phân trang `get_transcript` + `Origin` lạ 403 + 24 lượt song song vượt trần 20/phút trả 429 `rate_limited` + UI Cài đặt & Thu hồi → 401 + nút phụ Hỏi AI → `/settings/ket-noi-ai` + xóa tài khoản → 401 |
| `tests/e2e/p1-02.spec.ts` (DB sạch, `phone` + `desktop`) | **6/6 đạt** | 28,0s |
| `tests/e2e/p1-10.spec.ts` (DB sạch, `phone` + `desktop`) | **4/4 đạt** | 22,1s |
| `tests/e2e/p1-11.spec.ts` (DB sạch, `phone` + `desktop`) | **2/2 đạt** | 18,7s |
| `tests/e2e/smoke.spec.ts` (DB sạch, `phone` + `desktop`) | **8/8 đạt** | 2 bỏ qua (cử chỉ chỉ-phone trên desktop); 39,5s |
| **Tổng E2E hồi quy + mới (5 file trên 5 DB sạch)** | **22/22 đạt** | 2 bỏ qua đúng thiết kế, **0 lỗi** |

### 6. Quyết định tự đưa ra (ngoài phần prompt chốt cứng) và lý do

1. **Dùng SDK `@modelcontextprotocol/sdk` trực tiếp thay vì `mcp-handler`**: ít lớp trung gian hơn, kiểm soát chặt `Origin`, `WWW-Authenticate` chuẩn RFC 9728, `hitRateLimit` và mã lỗi cố định ngay trong `app/api/mcp/route.ts`.
2. **Nhóm kết nối trên UI theo `family_id`**: vì refresh token xoay vòng tạo dòng mới cùng `family_id`, gom theo `family_id` giúp mỗi ứng dụng kết nối hiện đúng 1 dòng và bấm **Thu hồi** vô hiệu ngay toàn bộ dòng thuộc chuỗi đó.
3. **Dọn luôn `mcp_clients` mồ côi khi người dùng xóa tài khoản**: bảng `mcp_clients` không chứa `user_id` (vì tạo ở bước DCR trước khi đăng nhập), nên ngoài `ON DELETE CASCADE` ở `mcp_auth_codes`/`mcp_tokens`, `deleteAccount` chủ động xóa thêm các `client_id` thuộc người dùng đó nếu không còn user nào khác tham chiếu — đảm bảo xóa tài khoản dọn sạch cả 3 bảng MCP.
4. **Hợp nhất nguồn việc cần làm trong `list_action_items`**: đọc cả bảng `action_items` lẫn `session_outputs(kind='action_items')` bằng `INNER JOIN sessions`, khử trùng theo `(session_id, văn bản chuẩn hóa)` và giải mã tên liên hệ từ `contacts.name` để AI đọc được tên thật thay vì UUID nội bộ.

### 7. Rủi ro và việc nợ cho giai đoạn sau

- **Chưa có công cụ ghi / `resources` / `prompts`**: v1 cố ý giữ chỉ đọc để giới hạn thiệt hại nếu prompt injection xảy ra; có thể bổ sung "bản đồ thư mục tóm tắt sẵn" hoặc MCP `prompts` mẫu ở phase sau.
- **Tài khoản có hàng nghìn buổi**: `search_notes` tái dùng `searchAll` đang quét tối đa 300 buổi mới nhất; với người dùng lâu năm có > 300 buổi, cần cân nhắc chỉ mục full-text (`tsvector` + GIN) ở Postgres trong giai đoạn mở rộng.
- **Dọn token cũ đã thu hồi/hết hạn**: cron hằng ngày hiện dọn `mcp_auth_codes` (> 1 ngày) và `mcp_clients` mồ côi (> 7 ngày); dòng `mcp_tokens` đã `revoked_at` hoặc `refresh_expires_at` quá 90 ngày cũng nên thêm quy tắc dọn ở đợt bảo trì sau để bảng gọn.
- **Thêm `redirect_uri` của client mới**: nếu sau này muốn hỗ trợ thêm client web khác (ví dụ Cursor web hoặc Gemini web khi họ hỗ trợ MCP OAuth), chỉ cần xác minh URL chính thức rồi bổ sung 1 dòng vào `lib/mcp/security.ts`.

### 8. CHƯA kiểm

- Kết nối thật từ **claude.ai** (web và app điện thoại iOS/Android) sau khi áp migration `0016` lên production.
- Kết nối thật từ **ChatGPT** (tùy gói của OpenAI) và xác nhận thực tế ChatGPT chấp nhận luồng `resource` + DCR của Noteim.
- Xác nhận thực tế **Claude chấp nhận định dạng metadata RFC 9728 / RFC 8414** và luồng PKCE S256 của Noteim ngoài Internet.
- Độ trễ thực tế của endpoint `POST /api/mcp` và `GET /authorize` trên **Vercel Hobby** (cold start + nối Supabase Singapore).
- Chất lượng câu trả lời thực tế của Claude/ChatGPT khi gọi chuỗi công cụ `search_notes` → `get_session` → `get_transcript` trên ghi chú tiếng Việt thật.
- Chi phí truy vấn DB với tài khoản thực tế có hàng nghìn buổi ghi âm.
- Chưa áp migration `drizzle/0016_wild_wolverine.sql` lên Supabase production.

### 9. Việc Hoàng tự thử sau khi duyệt PR và áp migration `0016`

1. Áp `drizzle/0016_wild_wolverine.sql` lên Supabase production (không cần thêm biến môi trường mới trên Vercel).
2. Mở Noteim trên điện thoại → **Cài đặt → Kết nối AI (MCP)**: kiểm tra địa chỉ máy chủ hiển thị đúng tên miền prod (không tràn ngang), sao chép địa chỉ.
3. Mở **Claude** (web hoặc app) → **Customize → Connectors → Add custom connector** → dán địa chỉ máy chủ → đăng nhập Noteim trên trang `/authorize` (kiểm tra có dòng tên miền đích `claude.ai`, nhãn "tên do ứng dụng tự khai" và cảnh báo chống gửi link lạ) → bấm **Cho phép**.
4. Hỏi Claude thử 1 câu mẫu tiếng Việt (ví dụ: *"Tìm các ghi chú gần đây của tôi và liệt kê việc còn mở"*), xác nhận Claude gọi được công cụ chỉ đọc và trả lời đúng dữ liệu.
5. Quay lại **Cài đặt → Kết nối AI (MCP)** trên Noteim: thấy kết nối vừa tạo có mốc "lần dùng gần nhất" → bấm **Thu hồi** → hỏi lại trên Claude xác nhận bị từ chối truy cập ngay lập tức.

---

## Phase 1.13 — Lời hứa đúng người, đúng chỗ (xử lý nhiều người nói chồng nhau)

Nhánh: `p1-13-loi-hua-nguoi-noi` (PR nháp **#122**, tách từ `main` commit `d7efb3b`). **Không tự merge, KHÔNG có migration DB, KHÔNG có biến môi trường mới, không đụng repo ChiaMoney/Duongrung360.**

### 1. Tóm tắt 4 việc đã làm

- **Việc 1 — Giữ đúng người nhận khi trích việc cần làm (`lib/outputs/recipient-validator.ts`, `lib/data/server/summarize.ts`, `lib/data/server/outputs-ai.ts`, `lib/outputs/types.ts`, `components/session/detail/outputs-tab.tsx`)**:
  - Cập nhật system prompt trong `summarize.ts` (mục `action_items`) và `ACTION_ITEMS_SYSTEM_PROMPT` trong `outputs-ai.ts`: bắt buộc giữ nguyên người nhận/đối tượng đúng như lời nói (`"cho em"`, `"cho anh Nam"`, `"cho chị"`, `"cho khách"`), cấm thay bằng từ khái quát (`"mọi người"`, `"cả nhóm"`, `"các bạn"`, `"tất cả"`, `"team"`, `"khách hàng"`) và không tự thêm người nhận khi lời nói không nêu.
  - Tạo bộ kiểm tra xác định thuần `sanitizeActionRecipient(task, sourceQuote)` (`lib/outputs/recipient-validator.ts`, dùng `normalizeForMatch` bỏ dấu/không phân biệt hoa thường): nếu `task` chứa `"cho <khái quát>"` mà cụm đó không xuất hiện trong `sourceQuote` thì cắt bỏ khỏi `task` (tránh cắt nhầm từ ghép như `"khách sạn"`, `"khách quan"`); thiếu `sourceQuote` thì giữ nguyên, không đoán.
  - Gắn vào `normalizePlan` của `summarize.ts` và `validateActionItemsOutput` của `outputs-ai.ts` (thêm `"recipient"` tùy chọn vào `ConfirmationFieldSchema` và badge *"Người nhận cần xác nhận"* ở tab Đầu ra). Bổ sung ca giả `GEMINI_FAKE=1` để E2E chạm đúng nhánh cắt `"cho mọi người"`.
- **Việc 2 — MCP gộp đoạn vụn, gắn cờ đoạn bất ổn & dặn Claude cách trả lời (`lib/transcript/merge.ts`, `lib/transcript/stability.ts`, `lib/mcp/tools.ts`)**:
  - Module thuần `lib/transcript/merge.ts` (`MERGE_CONFIG = { maxGapSec: 2, maxMergedChars: 600 }`): gộp các đoạn liền nhau, cùng người nói, cách nhau ≤ 2 giây (chỉ áp cho đầu ra MCP và tính độ ổn định, không sửa DB gốc). Nối không nuốt chữ: mảnh trước là 1 chữ cái đơn (`"C"`) + mảnh sau không bắt đầu bằng khoảng trắng và mở đầu bằng chữ cái (`"ó thể"`) → `"Có thể"`, ngược lại nối bằng dấu cách; trần 600 ký tự; cung cấp `paginateMergedTranscript` để phân trang `offset`/`next_offset`/`total_segments` nhất quán trên danh sách đã gộp.
  - Module thuần `lib/transcript/stability.ts` (`STABILITY_CONFIG = { windowSec: 10, minSpeakerSwitches: 4, maxShortSegmentWords: 3, minAlternatingShortSegments: 3, lowReliabilityRatio: 0.25, actionWindowSec: 10 }`): chạy `O(n)` **sau khi gộp**, đánh dấu mọi đoạn trong cửa sổ trượt 10 giây có ≥ 4 lần đổi người nói hoặc ≥ 3 đoạn ≤ 3 từ xen kẽ giữa các người nói khác nhau; không ném lỗi với đầu vào rỗng/1 đoạn/`start_sec` âm, NaN, lộn xộn/10.000 đoạn.
  - Tích hợp vào 4 công cụ MCP (`lib/mcp/tools.ts`):
    - `get_transcript`: trả danh sách đã gộp, chỉ gắn `speaker_unstable: true` trên đoạn bất ổn (không thêm trường cho đoạn ổn), chỉ trả `speaker_notice` (chuỗi tĩnh do code sinh, không chứa nội dung người dùng) khi trang hiện tại có ít nhất một đoạn bất ổn.
    - `search_notes`: chỉ truy vấn đoạn cho đúng các buổi có hit transcript trong kết quả (tối đa `limit ≤ 10`), gắn `speaker_unstable: true` khi đúng.
    - `get_session`: thêm `speaker_reliability: "ok" | "low"` (`"low"` khi tỉ lệ đoạn bất ổn > 25%), kèm `source_quote`, `timestamp_sec`, `speaker_unstable` cho `action_items`.
    - `list_action_items`: thêm `source_quote`, `timestamp_sec`, `speaker_unstable: true | false | null` (`null` khi không có `timestamp_sec`), tính theo cửa sổ ±10 giây chỉ cho các buổi nằm trong ≤ 100 mục kết quả (không đọc cả kho).
    - Cập nhật `description` của `get_transcript`, `list_action_items`, `search_notes`: nhắc AI trích nguyên câu nói kèm mốc giây khi nêu ai hứa/làm gì, và ghi `'chưa rõ ai nói'` nếu đoạn có cờ `speaker_unstable`.
- **Việc 3 — App: dấu *"Cần xác nhận người làm"* & banner buổi nhiều người nói chồng (`lib/data/types.ts`, `lib/data/server/sessions.ts`, `lib/data/server/tasks.ts`, `components/session/task-row.tsx`, `components/session/detail/{tasks-tab,task-sheet,session-detail}.tsx`, `messages/{vi,en,ko}.json`)**:
  - Thêm `assignee_uncertain?: boolean | null` vào `ActionItem` và `speaker_reliability?: "ok" | "low" | null` vào `SessionDetail` (tính lúc đọc bằng cùng `merge.ts` + `stability.ts`, **không lưu DB**).
  - Tab Việc trong chi tiết buổi: mục có người phụ trách (kể cả `c-me` từ `speaker_index === 0`) và `timestamp_sec` rơi vào đoạn bất ổn hiện nhãn bấm được **"Cần xác nhận người làm"** → bấm vào mở đúng `TaskSheet` sẵn có; sau khi lưu xác nhận/đổi người phụ trách qua `PUT /api/data/tasks`, cờ biến mất ngay và giữ trạng thái sau khi tải lại trang.
  - Đầu chi tiết buổi: khi `speaker_reliability === "low"`, hiện banner một dòng *"Buổi này có nhiều người nói chồng nhau, nhãn người nói có thể chưa đúng. Lần sau đặt máy gần người chính."* kèm nút tắt lưu cục bộ theo riêng từng buổi (`localStorage`).
  - Bổ sung fallback hiển thị/chọn `"c-me"` (*"Bạn"*) trong `TasksTab` và `TaskSheet` khi tài khoản mới chưa có dòng `"c-me"` trong bảng `contacts`.
- **Việc 4 — MCP `owner` của `c-me` không còn rỗng (`lib/mcp/speakers.ts`, `lib/mcp/oauth.ts`, `lib/mcp/tools.ts`)**:
  - Thêm hàm thuần `resolveOwnerLabel` trong `lib/mcp/speakers.ts`: khi `assigneeContactId === "c-me"`, dùng đúng quy tắc `ME_SUFFIX` (`"<Tên> (chủ tài khoản Noteim)"` nếu có tên trên speaker `is_me` hoặc `users.display_name`, ngược lại `"Tôi (chủ tài khoản Noteim)"`); liên hệ khác tra `contactNames`; mã lạ trả `null` (không bịa).
  - Đọc thêm `users.displayName` ngay trong câu `SELECT` của `authenticateMcpBearer` (0 truy vấn DB thêm) và áp dụng cho cả `get_session` lẫn `list_action_items`.

### 2. Migration & Biến môi trường

- **Migration DB**: **KHÔNG có** (không thêm bảng, không thêm cột; `speaker_reliability`, `speaker_unstable`, `assignee_uncertain` đều tính lúc đọc; các trường mới trong `ActionItem`/`SessionDetail` và giá trị `"recipient"` trong `ConfirmationFieldSchema` hoàn toàn tương thích ngược với dữ liệu cũ).
- **Biến môi trường mới**: **KHÔNG có**.

### 3. Kết quả cổng chất lượng (số liệu thật)

| Cổng | Kết quả | Chi tiết |
|---|---|---|
| Unit tests (`node --test --experimental-strip-types tests/unit/*.test.mjs`) | **92/92 đạt** | Gồm **10 bài mới**: `transcript-merge-stability.test.mjs` (5 bài: gộp `"C"+"ó thể"`, giới hạn 2s/600 ký tự, phân trang nhiều trang không mất/không lặp, buổi sạch vs buổi 20 đoạn xen kẽ 3 người trong 10s, đầu vào rỗng/1 đoạn/`start_sec` âm/NaN/lộn xộn & 10.000 đoạn chạy ~113ms), `recipient-validator.test.mjs` (4 bài: cắt `"cho mọi người"` & cụm khái quát khác, giữ khi có trong lời gốc, giữ khi thiếu `source_quote`, không cắt nhầm `"khách sạn"`), `mcp-speakers.test.mjs` (+1 bài `resolveOwnerLabel`: `c-me` có tên, không tên, liên hệ hợp lệ, mã lạ → `null`) |
| `pnpm lint` (ESLint + `check-rules.mjs`) | **Đạt (0 lỗi)** | `Bốn điều cấm: sạch` |
| `pnpm typecheck` (`tsc --noEmit`) | **Đạt (0 lỗi)** | Không lỗi kiểu |
| `pnpm i18n:check` | **Đạt** | `vi/en/ko` cùng **2111 khóa** (thêm 4 khóa mới) |
| `pnpm db:test` | **Đạt** | 17/17 migration, 39/39 bảng đủ quyền `noteim_app`, toàn bộ mục 1–5r đạt |
| `pnpm build` | **Đạt** | `NEXT_PUBLIC_AUTH_FAKE=1 NEXT_PUBLIC_DATA_SOURCE=remote NEXT_PUBLIC_CHIAMONEY_URL=https://chiamoney.vercel.app` |
| `tests/e2e/p1-13.spec.ts` (DB sạch, `phone` + `desktop`) | **2/2 đạt** | `phone` 13,8s + `desktop` 13,5s (31,5s): buổi sạch vs buổi nhiễu `[overlap-noisy]`; validator cắt `"cho mọi người"` cả ở tóm tắt lẫn Đầu ra; MCP SDK gộp `"C"+"ó thể"` → `"Có thể"`, gắn `speaker_unstable` + `speaker_notice`, phân trang nhiều trang, `owner` `"Hoàng (chủ tài khoản Noteim)"`; App hiện/tắt banner & bấm *"Cần xác nhận người làm"* → mở `TaskSheet` → Lưu → cờ biến mất sau reload |
| `tests/e2e/p1-12.spec.ts` (DB sạch, `phone` + `desktop`) | **2/2 đạt** | `phone` 14,0s + `desktop` 11,4s (31,1s), đã bổ sung kiểm `speaker_reliability`, `owner` `c-me`, `speaker_unstable: false` và vắng `speaker_notice` trên buổi sạch |
| `tests/e2e/p1-11.spec.ts` (DB sạch, `phone` + `desktop`) | **2/2 đạt** | 18,6s |
| `tests/e2e/smoke.spec.ts` (DB sạch, `phone` + `desktop`) | **8/8 đạt** | 2 bỏ qua đúng thiết kế (cử chỉ chỉ-phone trên desktop); 37,5s |
| **Tổng E2E (4 spec, mỗi file trên 1 DB sạch)** | **14/14 đạt** | 2 bỏ qua, **0 lỗi** |

### 4. Các quyết định kỹ thuật tự đưa ra & lý do

1. **Hằng số & điều kiện xen kẽ trong `lib/transcript/stability.ts`**:
   - Dùng đúng ngưỡng đề bài (`windowSec = 10`, `minSpeakerSwitches = 4`, `maxShortSegmentWords = 3`, `minAlternatingShortSegments = 3`, `lowReliabilityRatio = 0.25`, `actionWindowSec = 10`) gom trong `STABILITY_CONFIG`.
   - Với điều kiện (b) *"≥ 3 đoạn ≤ 3 từ xen kẽ giữa các người nói khác nhau"*: chỉ đếm các đoạn ngắn có ít nhất một láng giềng ngắn liền kề khác người nói (ví dụ `A-B-A` hoặc `A-B-C` = 3 → bất ổn; còn `A-A-A` = 0 và `A-A-B` = 2 → không báo giả).
   - Cài thuật toán cửa sổ trượt hai con trỏ + mảng hiệu (`O(n)`) nên 10.000 đoạn xử lý dưới 120ms, an toàn trên Vercel Hobby.
2. **Cách xác nhận người làm không cần migration (và đề xuất cho phase sau)**:
   - Khi bấm nhãn *"Cần xác nhận người làm"* → mở `TaskSheet` sẵn có → bấm **Lưu** gọi `PUT /api/data/tasks` như cũ. Nếu người dùng chuyển về *"Chưa giao"*, server tự hết gắn `assignee_uncertain` vì không còn người phụ trách; nếu người dùng đổi sang người khác hoặc xác nhận giữ nguyên, trình duyệt lưu `taskId` vào `localStorage` theo riêng buổi (`noteim-task-assignee-confirmed:<sessionId>`) bằng `useSyncExternalStore` để cờ biến mất ngay và giữ qua reload trên máy đó mà không cần thêm cột DB.
   - **Đề xuất khi muốn đồng bộ trạng thái "đã xác nhận người làm" xuyên thiết bị (phase sau)**: thêm cột nullable `assignee_confirmed_at timestamptz` vào `noteim.action_items` (migration nhỏ, không phá dữ liệu cũ), đặt `now()` mỗi lần người dùng lưu qua `PUT /api/data/tasks`, và bỏ cờ `assignee_uncertain` khi `assignee_confirmed_at IS NOT NULL`.
3. **Validator người nhận (`lib/outputs/recipient-validator.ts`)**:
   - Đặt danh sách `GENERIC_RECIPIENT_PHRASES` sắp từ cụm dài đến ngắn (`"mọi người"`, `"cả nhóm"`, `"các bạn"`, `"tất cả"`, `"khách hàng"`, `"team"`, `"khách"`), so khớp bỏ dấu/không phân biệt hoa thường trên ranh giới từ và có ngoại lệ cho từ ghép không chỉ người nhận (`"khách sạn"`, `"khách quan"`).
   - Giữ nguyên dấu và chữ hoa/thường phần còn lại của `task` nhờ ánh xạ chỉ số ký tự gốc (`foldWithIndexMap`), không viết lại câu bằng AI.
4. **Sửa lỗi phụ phát hiện qua E2E (`fakeCleanLine` trong `lib/data/server/summarize.ts`)**:
   - `fakeCleanLine` trước đây viết hoa ký tự đầu của mọi đoạn ngay cả khi không cắt tiếng đệm nào, khiến mảnh `"ó thể..."` bị đổi thành `"Ó thể..."` → gộp thành `"CÓ thể..."`. Đã trả nguyên `raw` khi không có tiếng đệm nào bị cắt.

### 5. Tự rà bảo mật, CHƯA kiểm & rủi ro còn lại

- **Tự rà bảo mật**:
  - `MCP_SPEAKER_UNSTABLE_NOTICE` là hằng chuỗi tĩnh trong code, không nội suy dữ liệu người dùng; các cờ `speaker_unstable` / `assignee_uncertain` chỉ là boolean/null.
  - Không có `console.log`/`console.error` ghi đoạn thoại ở các file mới/sửa.
  - Ngày hiển thị trong MCP tiếp tục dùng `toVnDateParts` (giờ Việt Nam UTC+7), không lộ sai lệch UTC.
- **CHƯA kiểm**:
  - Kiểm thử trên bản ghi thật nhiều người nói chồng nhau (như buổi 09:26 của Hoàng) qua **Claude / ChatGPT thật** nối vào MCP production để đánh giá độ tuân thủ câu nhắc `'chưa rõ ai nói'` và độ nhạy của ngưỡng `lowReliabilityRatio = 25%`.
  - Chất lượng thực tế của prompt giữ người nhận trên **Gemini thật** với nhiều kiểu câu nói tự nhiên tiếng Việt (ví dụ AI dùng giới từ khác `"cho"` như `"gửi tới mọi người"` hoặc `"báo cả nhóm"` — xem rủi ro bên dưới).
  - Trải nghiệm banner và nút *"Cần xác nhận người làm"* trên màn hình **iPhone/Android thật**.
- **Rủi ro còn lại**:
  - Validator người nhận hiện cắt mẫu `"cho <khái quát>"` đúng theo đề bài; nếu Gemini thật viết `"gửi tới mọi người"` hoặc `"gửi tất cả"` (không có chữ `"cho"`), validator sẽ chưa tự cắt dù system prompt đã cấm — có thể mở rộng danh sách giới từ sau khi quan sát log thực tế.
  - Trạng thái *"đã xác nhận người làm"* khi giữ nguyên/đổi sang người phụ trách khác hiện lưu ở `localStorage` của trình duyệt (do luật không migration), nên mở trên thiết bị khác vẫn thấy nhãn nhắc lại cho tới khi áp đề xuất cột `assignee_confirmed_at`.
  - `get_transcript` nạp tối đa 10.000 đoạn của một buổi để gộp và tính cửa sổ bất ổn; với buổi cực dài (nhiều giờ nói liên tục > 10.000 đoạn thô), phần sau mốc 10.000 sẽ bị chặn theo trần an toàn bộ nhớ.



## Phase 1.7a — Gói bác sĩ (bản nháp bệnh án SOAP + dặn dò bệnh nhân) (PR #124, nhánh `p1-7a-goi-bac-si`)

> **CẢNH BÁO: Gói bác sĩ CHƯA sẵn sàng cho dữ liệu bệnh nhân thật** cho tới khi xong đủ 4 cổng: (a) luật sư duyệt `/terms` và `/privacy` (mục Gói bác sĩ đang gắn `[CẦN LUẬT SƯ DUYỆT]`), (b) bác sĩ thật rà chất lượng bản nháp, (c) chủ sản phẩm xác nhận chi phí, (d) kiểm nơi lưu dữ liệu y tế (data residency). Noteim là người ghi chép, không phải bác sĩ: không chẩn đoán, không kê đơn, không thêm kiến thức y khoa.

### 1. Đã làm

1. **Chế độ khám bệnh** (`sessions.is_health_data`, `users.doctor_prefs`, `beta_allowlist.doctor_beta_enabled`): chỉ tài khoản được bật ở `/admin` (tab "Danh sách mời") mới thấy mục Cài đặt > Gói bác sĩ. Ghi âm ở chế độ khám bệnh buộc tích "đã được bệnh nhân đồng ý" (hộp không tự đóng), tiêu đề mặc định trung tính "Buổi khám lúc HH:MM", lưu âm thanh mặc định 7 ngày.
2. **Từ điển thuật ngữ y khoa Việt Nam** (`lib/vi/medical-terms.ts`, nguồn: danh mục thuốc/thuật ngữ phổ biến tự tổng hợp, chưa có bác sĩ duyệt) đưa vào ngữ cảnh Soniox; thuật ngữ riêng của bác sĩ (tối đa số lượng cố định) không bao giờ được ghi log.
3. **1 lần gọi AI sinh cả hai bản** (`lib/outputs/clinical-prompt.ts`, `generateClinicalBundle`): bản nháp SOAP và bản dặn dò bệnh nhân, trừ đúng 1 lượt hạn mức. Có biến tùy chọn `GEMINI_DOCTOR_MODEL` (không bắt buộc).
4. **Bộ kiểm tra xác định bằng mã, không phải AI** (`lib/outputs/clinical-validator.ts`): số đo y khoa phải có trong bản chữ (nếu không: ô để trống + nhãn "Cần xác nhận"), tên thuốc phải có trong bản chữ (nếu không: loại bỏ và báo), đoạn có từ khóa dị ứng được tự chèn vào mục dị ứng, mỗi mục phải trỏ về đoạn nguồn hợp lệ (nếu không: bỏ), ngày tái khám dùng `lib/vi/date.ts` (mơ hồ: không có ngày và không có `.ics`; tương đối: phải bác sĩ xác nhận trước khi tạo `.ics`). Chống chèn lệnh: `<` và `>` trong bản chữ được thoát thành `\u003c`, `\u003e`.
5. **Giao diện** (`components/session/detail/clinical-outputs-section.tsx`): thẻ SOAP và dặn dò, khối dị ứng nổi bật, danh sách thuốc bị loại, nghe lại đoạn nguồn, sửa tại chỗ, xác nhận ngày tái khám, `.ics`, Gửi qua Zalo (Web Share hoặc sao chép văn bản thuần, không kèm bản chữ), xuất Word. Dòng cảnh báo bắt buộc "Bản nháp do AI soạn từ bản ghi âm. Cần bác sĩ kiểm tra và xác nhận trước khi dùng." không thể ẩn, có trong cả file Word (vi/en/ko).
6. **Xuất Word** (`lib/export/docx/clinical.ts`): `Ban-nhap-SOAP-YYYY-MM-DD.docx` và `Dan-do-benh-nhan-YYYY-MM-DD.docx`, tên file trung tính, không có tên bệnh nhân.
7. **Loại khỏi MCP**: buổi khám bệnh bị loại khỏi cả 6 công cụ MCP (danh sách, tìm kiếm, xem chi tiết, bản chữ, việc, thư mục).
8. **3 buổi khám mô phỏng** (khám tổng quát, bệnh mạn tính, khám nhi) mở từ Cài đặt > Gói bác sĩ, ghi rõ là dữ liệu mô phỏng.
9. **Pháp lý**: mục Gói bác sĩ trong `/terms`, `/privacy`, gắn `[CẦN LUẬT SƯ DUYỆT]`. Không đổi `CURRENT_TERMS_VERSION`/`CURRENT_PRIVACY_VERSION`.

### 2. Ước tính chi phí mỗi buổi khám (ước tính, CHƯA đo bằng hóa đơn thật)

Giả định buổi khám 15 phút (khoảng 2.500 từ, khoảng 7.000 token vào kể cả prompt, khoảng 2.000 token ra):

| Thành phần | Đơn giá | Chi phí mỗi buổi |
|---|---|---|
| Soniox (âm thanh) | khoảng 0,106 USD/giờ | khoảng 0,027 USD |
| Gemini flash-lite (mặc định) | 0,10 USD / 0,40 USD mỗi 1 triệu token vào/ra | khoảng 0,0015 USD |
| Gemini 2.5 flash (nếu đặt `GEMINI_DOCTOR_MODEL`) | 0,30 USD / 2,50 USD mỗi 1 triệu token vào/ra | khoảng 0,007 USD |
| **Tổng** | | **khoảng 0,03 USD** (flash-lite) tới 0,035 USD (2.5 flash) |

Trần ngân sách 5 USD tương ứng khoảng 140 đến 160 buổi 15 phút. Đơn giá lấy từ bảng giá công khai tại thời điểm viết; cần chủ sản phẩm xác nhận lại (cổng c).

### 3. Migration `0017_opposite_oracle.sql` (CHƯA áp lên prod)

Thêm cột `beta_allowlist.doctor_beta_enabled`, `users.doctor_prefs`, `sessions.is_health_data` và chỉ mục `sessions_user_health_idx`. Lệnh GRANT bọc trong `DO $$ ... IF EXISTS (vai trò noteim_app) ... $$` để chạy được cả trên PGlite khi kiểm thử.

Rollback (chạy thủ công nếu cần):

```sql
DROP INDEX IF EXISTS noteim.sessions_user_health_idx;
ALTER TABLE noteim.sessions DROP COLUMN IF EXISTS is_health_data;
ALTER TABLE noteim.users DROP COLUMN IF EXISTS doctor_prefs;
ALTER TABLE noteim.beta_allowlist DROP COLUMN IF EXISTS doctor_beta_enabled;
```

Biến môi trường: chỉ có biến TÙY CHỌN `GEMINI_DOCTOR_MODEL`. Không thêm biến bắt buộc mới.

### 4. Lỗi tìm được khi chạy E2E và đã sửa

- `isDoctorBetaEligible` nhận email nhưng 4 nơi (tạo đầu ra lâm sàng, xuất Word, mở buổi mô phỏng, cập nhật `is_health_data`) truyền `userId`, nên người được bật beta vẫn bị 403. Đã sửa cả bốn thành `ctx.email`.
- Màn Gói bác sĩ lưu cài đặt dựa trên bản cũ chưa tải lại, nên thao tác liên tiếp (đổi tên rồi thêm thuật ngữ) ghi đè lẫn nhau. Đã thêm bản lưu lạc quan gắn với dấu vân tay của bản máy chủ.
- 3 fixture mô phỏng thiếu trường bắt buộc của `Topic` nên bị loại khi nạp (404 `not_found`). Đã bổ sung.

### 5. Kiểm thử

- Unit: 108 bài đạt (gồm `clinical-validator`, `clinical-docx`, `medical-terms`).
- E2E `tests/e2e/p1-7a.spec.ts` (phone + desktop): đạt. Phủ: giới hạn beta, đồng ý bệnh nhân, đúng 1 lượt hạn mức, validator (thuốc bịa, liều sai, dị ứng tự chèn), sửa tại chỗ, ngày tái khám mơ hồ không có `.ics`, Word 200 và hợp lệ, chia sẻ Zalo, cách ly tài khoản, loại khỏi MCP.

### 6. CHƯA kiểm

- Gemini và Soniox THẬT với giọng khám bệnh thật (mọi kiểm thử dùng `GEMINI_FAKE`/`SONIOX_FAKE`).
- Thiết bị iPhone/Android thật (Web Share, mở Zalo, mở file Word, quyền micro).
- Luật sư chưa duyệt; bác sĩ chưa rà chất lượng bản nháp; chi phí chưa đo thật; chưa kiểm nơi lưu dữ liệu.

### 7. Rủi ro còn lại

- AI thật có thể diễn đạt khác bản giả lập; bộ kiểm tra bắt số đo, tên thuốc và dị ứng nhưng không bắt được câu sai về ngữ nghĩa.
- Từ điển thuốc chưa đầy đủ: thuốc ngoài từ điển và ngoài thuật ngữ riêng của bác sĩ có thể bị nhận sai chính tả.
- Từ khóa dị ứng là danh sách cố định; cách nói lạ có thể lọt.
- Cần lưu ý nơi lưu bản ghi và bản nháp (Supabase, R2, Gemini) khi nói tới dữ liệu sức khỏe.

### 8. Hoàng thử trên điện thoại

1. Vào `/admin`, tab "Danh sách mời", bật "Gói bác sĩ" cho email của bạn.
2. Cài đặt > Gói bác sĩ: nhập tên bác sĩ, thêm một thuật ngữ, bấm mở một buổi khám mô phỏng.
3. Ở buổi mô phỏng, tab Đầu ra, bấm tạo bệnh án SOAP và dặn dò. Kiểm: dòng cảnh báo, khối dị ứng, ngày tái khám.
4. Thử Gửi qua Zalo và Xuất Word.
5. Thử ghi âm: bật chế độ khám bệnh, kiểm hộp đồng ý bệnh nhân không tự đóng.

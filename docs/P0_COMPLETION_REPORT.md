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

---

## Phase 0.2 — Bản gọn thật và sơ đồ tư duy theo yêu cầu

- **Nhánh / PR nháp**: `p0/02-ban-gon-so-do` (PR #102)
- **Ngày**: 08/12/2026

### 1. Làm được gì
- **Bản gọn (`text_clean`) thật (P0-04)**: Gộp sinh `cleaned_segments` vào **chính lời gọi tóm tắt** trong `lib/data/server/summarize.ts` (không thêm một lời gọi LLM riêng; map-reduce gom `cleaned_segments` trực tiếp từ các phần map). `asr-pipeline.ts` chỉ áp bản gọn cho các đoạn có `edited = false` (giữ nguyên đoạn người dùng đã sửa tay) sau khi chạy qua bộ kiểm tra xác định `lib/data/server/clean-validator.ts`: mọi con số và tên riêng/viết tắt trong bản gọn phải xuất hiện trong bản gốc của chính đoạn đó; sai một điểm lập tức dùng lại bản gốc.
- **UI Bản gọn**: Tab Lời (`components/session/detail/transcript-tab.tsx`) có nút **Sao chép** toàn bộ bản lời theo chế độ đang xem (Bản gọn hoặc Nguyên văn), công tắc chuyển Gốc/Gọn rõ ràng, và ghi chú minh bạch *"Bản gọn do AI soạn, có thể đối chiếu với bản gốc."* ở chế độ Bản gọn. Buổi cũ không có `text_clean` tự hiển thị bản gốc, không báo lỗi.
- **Sơ đồ tư duy theo yêu cầu (P0-05)**: Gỡ `flow_mermaid` từ fixture khỏi phiên thật (`lib/data/server/sessions.ts`). Tạo API `POST /api/data/sessions/[id]/visuals/mindmap` (`lib/data/server/mindmap.ts`): Gemini chỉ trả **cây JSON** (`MindmapTreeSchema`, kiểm bằng Zod), **code** (`lib/mindmap/tree.ts`) làm sạch nhãn và dựng Mermaid `flowchart LR` (giữ nguyên `securityLevel: "strict"`). Cache theo SHA-256 nội dung (`session_details.mindmap_hash`) nên bấm lại khi nội dung chưa đổi không gọi AI và không trừ lượt; hạn mức gói Free 3 lượt/buổi (Pro không giới hạn) đọc từ `PLAN_LIMITS`.
- **UI Sơ đồ tư duy**: Tab Hình (`components/session/detail/visual-tab.tsx`) hiển thị nút **Tạo sơ đồ tư duy** theo yêu cầu, nút chuyển **Xem dạng dàn ý / Xem dạng sơ đồ**, nút **Cập nhật sơ đồ** khi nội dung đổi (`mindmap_stale`), nút Sao chép dàn ý & Tải ảnh PNG, và tự động hiển thị **dàn ý dự phòng (outline fallback)** khi API hoặc Mermaid gặp lỗi. Bổ sung cờ `?debug=1` `mindmapFail`, đủ 3 ngôn ngữ vi/en/ko.

### 2. Quyết định khác với kế hoạch + lý do
- **Dựng Mermaid bằng `flowchart LR` thay vì cú pháp `mindmap`**: Cả hai đều là sơ đồ nhánh cây, nhưng `flowchart LR` ổn định 100% với Mermaid 12 + `securityLevel: "strict"` + `themeVariables` + xuất PNG, và dễ làm sạch nhãn tuyệt đối bằng dấu ngoặc kép `["..."]` (tránh lỗi thụt lề của `mindmap`).
- **Hạn mức sơ đồ tư duy đặt Free = 3 lần/buổi, Pro = không giới hạn** trong `PLAN_LIMITS` (`lib/data/server/monthly-quota.ts`), và **mở cho gói Free dùng trong hạn mức** (thay vì khóa mờ hoàn toàn như khung mẫu cũ) để người dùng thử beta gói Free bấm tạo được sơ đồ thật.
- **Không cần `GRANT` mới trong migration 0005** vì chỉ bổ sung 3 cột trên bảng `noteim.session_details` đã có sẵn (không tạo bảng mới); tuy vậy đã bổ sung kiểm tra tự động trong `scripts/db-test.mjs` khẳng định `noteim_app` có đủ `SELECT, INSERT, UPDATE, DELETE` trên toàn bộ **25/25 bảng** trong schema `noteim`.

### 3. Kết quả cổng (số liệu thật)
- `pnpm lint`: **Đạt** (0 lỗi, **0 cảnh báo**; Bốn điều cấm sạch).
- `pnpm typecheck`: **Đạt** (0 lỗi).
- `pnpm i18n:check`: **Đạt** (vi/en/ko cùng **1629 khóa**).
- `pnpm db:test`: **Đạt** toàn bộ (6/6 migration dưới `noteim_app`, 25/25 bảng trong `noteim` có đủ quyền `SELECT/INSERT/UPDATE/DELETE` cho `noteim_app`, mục 5d mới kiểm đủ 3 cột `mindmap_json`, `mindmap_hash`, `mindmap_generated_count`).
- `pnpm build`: **Đạt** (biên dịch offline sạch, route mới `/api/data/sessions/[id]/visuals/mindmap`).
- Playwright e2e (trên PGlite wire + `AUTH_FAKE=1` + `R2_FAKE=1` + `SONIOX_FAKE=1` + `GEMINI_FAKE=1`, cả `phone` 390px và `desktop` 1280px):
  - Mới `tests/e2e/p0-02.spec.ts`: **10/10 đạt** (5 phone + 5 desktop — gồm kiểm validator, bộ dựng Mermaid, UI tab Lời/Hình, và luồng remote: bản gọn thật, giữ đoạn đã sửa, cache hit, hạn mức 3 lần gói Free → 429, `[failmap]` → 502).
  - Hồi quy `m8-nghe-sach.spec.ts` + `p0-01.spec.ts`: **29 đạt, 1 bỏ qua đúng thiết kế, 0 lỗi**.

### 4. Migration (CHƯA áp lên prod)
- **File**: `drizzle/0005_free_the_call.sql` (sinh bằng `pnpm db:generate`, không chứa `CREATE SCHEMA`).
- **Nội dung**: Thêm 3 cột vào `noteim.session_details`:
  - `mindmap_json jsonb`
  - `mindmap_hash text`
  - `mindmap_generated_count integer NOT NULL DEFAULT 0`
- **Rủi ro**: Thấp — thuần bổ sung cột trên bảng sẵn có, tương thích ngược, không tạo bảng mới (`noteim_app` đã có đủ quyền trên `session_details`).
- **Hoàn tác (nếu cần)**:
  ```sql
  ALTER TABLE "noteim"."session_details"
    DROP COLUMN IF EXISTS "mindmap_generated_count",
    DROP COLUMN IF EXISTS "mindmap_hash",
    DROP COLUMN IF EXISTS "mindmap_json";
  DELETE FROM "noteim"."__drizzle_migrations" WHERE hash = '<hash của 0005_free_the_call.sql>';
  ```

### 5. CHƯA kiểm
- **Gemini thật**: Máy làm việc không có `GEMINI_API_KEY`; cả hai lời gọi mới (`cleaned_segments` gộp trong `summarizeTranscript` và cây JSON trong `generateSessionMindmap`) đã kiểm qua Zod schema + kho giả `GEMINI_FAKE=1`, chưa đối chiếu chất lượng câu gọn và cây sơ đồ trên phản hồi Gemini thật sau deploy.
- **Thiết bị điện thoại thật** (iOS Safari / Android Chrome): Chưa kiểm tra thao tác Sao chép (Clipboard API), độ rõ khi cuộn ngang sơ đồ Mermaid và dàn ý dự phòng trên màn hình điện thoại thật.

### 6. Việc Hoang cần tự thử trên điện thoại (sau khi áp migration & mở bản preview)
1. **Kiểm tra Bản gọn ở tab Lời**:
   - Ghi một buổi ngắn có vài tiếng đệm ("ờ", "à", tự sửa ngày/số) rồi chờ xử lý xong → mở tab **Lời**.
   - Kiểm tra mặc định đang ở **Bản gọn**, hiện dòng ghi chú *"Bản gọn do AI soạn, có thể đối chiếu với bản gốc."* và tiếng đệm đã được bỏ, trong khi mọi con số & tên riêng giữ nguyên.
   - Bấm chuyển **Nguyên văn** ↔ **Bản gọn** để đối chiếu; bấm nút **Sao chép** và dán thử sang Zalo/Ghi chú.
   - Sửa tay 1 đoạn lời rồi bấm **Tóm tắt lại** → kiểm tra đoạn đã sửa tay không bị bản gọn AI ghi đè.
2. **Kiểm tra Sơ đồ tư duy ở tab Hình**:
   - Mở tab **Hình** của buổi vừa ghi → thấy khối **Sơ đồ tư duy** có nút **Tạo sơ đồ tư duy** (không có sơ đồ mẫu giả).
   - Bấm **Tạo sơ đồ tư duy** → sơ đồ vẽ ra rõ nét, cuộn ngang mượt; bấm **Xem dạng dàn ý** và **Sao chép** để kiểm tra bản dàn ý; bấm biểu tượng tải ảnh PNG.
   - Bật `?debug=1` → bật **Lỗi tạo sơ đồ tư duy (dự phòng dàn ý)** → mở một buổi chưa có sơ đồ và bấm tạo → xác nhận app hiện thông báo lỗi kèm **dàn ý dự phòng** (không trắng trang).

---

## Phase 0.3a — Chia sẻ bằng liên kết thật (P0-06)

- **Nhánh**: `p0/03a-chia-se`
- **PR nháp**: #103
- **Ngày hoàn tất**: 2026-12-08

### 1. Đã làm (đúng phạm vi Phase 0.3a)
- **Lớp máy chủ chia sẻ thật (`lib/data/server/share.ts`)**:
  - Dùng bảng `noteim.share_links` sẵn có; sinh mã chia sẻ ngẫu nhiên bằng `crypto.randomBytes(16).toString("base64url")` (128-bit entropy).
  - Băm mật khẩu bằng `crypto.scryptSync` + salt ngẫu nhiên 16 byte, so khớp bằng `crypto.timingSafeEqual`.
  - **Âm thanh tắt mặc định** (`scope = "summary"`).
  - **Chống bấm đúp 30 giây**: gọi tạo link lặp lại trong vòng 30 giây cho cùng buổi và cùng cấu hình sẽ trả về đúng link vừa tạo; tạo mới khác cấu hình sẽ tự thu hồi link cũ của buổi.
  - **Ghi `audit_log`** cho `share_created` và `share_revoked`.
  - **Chống dò mật khẩu lưu DB (`noteim.share_rate_limits`)**: sai 5 lần trong cửa sổ 15 phút (theo cặp `shareId:sha256(ip)`) → khóa 15 phút, trả HTTP **429** `{ error: "rate_limited" }` (bền qua Vercel serverless, không dùng bộ nhớ RAM).
  - **Thu hồi / Hết hạn → HTTP 410**: trả `410` kèm `{ error: "revoked" }` hoặc `{ error: "expired" }`; không tồn tại → `404`.
  - **DTO công khai danh sách trắng chặt**: chỉ trả đúng 10 trường (`title`, `executive_summary`, `topics`, `duration_sec`, `created_at`, `speakers` với `contact_id: null`, `sharer_name`, `scope`, `lang`, `languages`). Tuyệt đối không lộ `user_id`, `owner_user_id`, `email`, `audio_path`, `audio_url`, `transcript`, `notes`, `photos`, `bookmarks`, `gap_check`, `password_hash`.
- **API routes & proxy**:
  - `GET/POST /api/data/share` và `DELETE /api/data/share/[id]` (kiểm quyền chủ buổi theo phiên đăng nhập).
  - `GET/POST /api/public/share/[shareId]` (`Cache-Control: no-store`) và `POST /api/public/share/[shareId]/view` (miễn kiểm phiên đăng nhập trong `proxy.ts`).
- **Trang công khai `/p/[shareId]` & UI chia sẻ**:
  - `app/p/[shareId]/layout.tsx`: thẻ OG trung tính (`"Ghi chú được chia sẻ | Noteim"`, tuyệt đối không kéo tiêu đề hay nội dung buổi ghi lên preview Zalo/Slack/iMessage) và `robots: noindex, nofollow`.
  - `app/p/[shareId]/page.tsx`: xử lý thêm trạng thái `rate_limited` (429).
  - `lib/data/index.ts` & `lib/data/remote/index.ts`: nối đủ 6 hàm `remoteSource.share`; người lạ chưa đăng nhập mở `/p/[shareId]` trên build `remote` vẫn gọi API máy chủ thật.
  - `components/session/detail/share-sheet.tsx`: bổ sung nút **Chia sẻ qua ứng dụng khác** dùng Web Share API (`navigator.share`) khi trình duyệt hỗ trợ.
  - **Ẩn nút chưa nối cho tài khoản beta đăng nhập** (`useIsRemoteSession()`): ẩn nút Gửi biên bản qua email (`SummaryTab`, `TasksTab`, menu `⋯`), công tắc "Chia sẻ với cả nhóm" (`ShareSheet`), và nút "Tạo không gian Nhóm" (`WorkspaceSwitcher`); chế độ mockup ẩn danh giữ nguyên để không vỡ kiểm thử cũ.
  - Đủ 3 ngôn ngữ vi/en/ko (`share.webShare`, `public.rateLimited`).

### 2. Quyết định khác với kế hoạch + lý do
- **Định tuyến `data.share.getPublic` / `recordView` luôn qua `remoteSource` khi `DATA_SOURCE === "remote"`**: Trong `lib/data/index.ts`, cờ `remoteActive` chỉ bật khi có phiên đăng nhập, nhưng người nhận link `/p/[shareId]` là **người lạ ẩn danh**. Vì vậy 2 hàm đọc công khai phải luôn gọi `/api/public/share/[shareId]` trên build `remote`, bất kể người xem có đăng nhập hay không.
- **Chỉ ẩn nút email / nhóm khi đang ở phiên đăng nhập remote (`useIsRemoteSession()`)**: Giữ nguyên trải nghiệm mockup ẩn danh (và toàn bộ bộ e2e cũ `m7-*`), trong khi người dùng beta đăng nhập thật không gặp nút chết.

### 3. Kết quả cổng (số liệu thật)
- `pnpm lint`: **Đạt** (0 lỗi, **0 cảnh báo**; Bốn điều cấm sạch).
- `pnpm typecheck`: **Đạt** (0 lỗi).
- `pnpm i18n:check`: **Đạt** (vi/en/ko cùng **1631 khóa**).
- `pnpm db:test`: **Đạt** toàn bộ (7/7 migration dưới `noteim_app`, **26/26 bảng** trong `noteim` có đủ quyền `SELECT/INSERT/UPDATE/DELETE` cho `noteim_app`, mục 5e kiểm CRUD thật trên `noteim.share_rate_limits`).
- `pnpm build`: **Đạt** (biên dịch offline sạch với 4 API route chia sẻ mới và `/p/[shareId]`).
- Playwright e2e (trên PGlite wire + `AUTH_FAKE=1` + `R2_FAKE=1` + `SONIOX_FAKE=1` + `GEMINI_FAKE=1`, cả `phone` 390px và `desktop` 1280px):
  - Mới `tests/e2e/p0-03a.spec.ts`: **4/4 đạt** (2 phone + 2 desktop — kiểm robots `noindex, nofollow`, OG trung tính không lộ tiêu đề, tạo link âm thanh tắt mặc định, dedupe 30s, DTO danh sách trắng không lộ trường cấm, người lạ ẩn danh xem được và tăng lượt xem, thu hồi → 410, hết hạn → 410, sai mật khẩu 5 lần → 429 `rate_limited`, ẩn nút Gửi biên bản trên tài khoản remote).
  - Hồi quy `p0-02.spec.ts` + `p0-01.spec.ts` + `smoke.spec.ts`: **30 đạt, 2 bỏ qua đúng thiết kế (cử chỉ chạm trên desktop), 0 lỗi**.

### 4. Migration (CHƯA áp lên prod)
- **File**: `drizzle/0006_silky_red_skull.sql` (sinh bằng `pnpm db:generate`, không chứa `CREATE SCHEMA`).
- **Nội dung**: Tạo bảng `noteim.share_rate_limits` (`key`, `attempts`, `window_start`, `blocked_until`, `updated_at`) + index `share_rate_limits_updated_idx` + khối `GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "noteim"."share_rate_limits" TO "noteim_app"`.
- **Rủi ro**: Thấp — chỉ thêm bảng mới độc lập, không đụng bảng cũ.
- **Hoàn tác (nếu cần)**:
  ```sql
  DROP TABLE IF EXISTS "noteim"."share_rate_limits";
  DELETE FROM "noteim"."__drizzle_migrations" WHERE hash = '<hash của 0006_silky_red_skull.sql>';
  ```

### 5. CHƯA kiểm
- **Môi trường Vercel + Supabase thật**: Chưa kiểm `x-forwarded-for` trên Vercel Edge thật và quyền `noteim_app` trên Supabase prod (chỉ kiểm trên PGlite + `noteim_app` giới hạn ở `pnpm db:test`).
- **Thiết bị điện thoại thật (iOS Safari / Android Chrome)** & **trình xem trước link (Zalo / Slack / iMessage)**: Chưa kiểm bảng chia sẻ hệ thống Web Share API (`navigator.share`) trên máy thật và chưa dán link thật vào Zalo/iMessage để nhìn tận mắt thẻ OG trung tính.

### 6. Việc Hoang cần tự thử trên điện thoại (sau khi áp migration & mở bản preview)
1. **Tạo và chia sẻ link**:
   - Đăng nhập bằng tài khoản thật, mở một buổi ghi đã xử lý xong → kiểm tra **không còn thấy nút "Gửi biên bản"** ở cuối tab Tóm tắt hay menu `⋯`.
   - Bấm nút **Chia sẻ** → **Link xem** → kiểm tra mục **Chỉ tóm tắt** (tắt âm thanh) đang được chọn sẵn.
   - Bấm **Tạo link** → kiểm tra nút **Sao chép link** và nút **Chia sẻ qua ứng dụng khác** (mở được bảng chia sẻ gốc của iOS/Android).
2. **Xem bằng trình duyệt ẩn danh & kiểm OG**:
   - Dán link vừa tạo vào một nhóm thử trên Zalo/iMessage → kiểm tra khung xem trước chỉ hiện *"Ghi chú được chia sẻ | Noteim"*, **không lộ tiêu đề buổi ghi**.
   - Mở link bằng tab ẩn danh (không đăng nhập) → đọc được tóm tắt, không thấy trình phát âm thanh; quay lại máy chính kiểm tra lượt xem đã tăng lên 1.
3. **Thu hồi & mật khẩu**:
   - Bấm **Thu hồi** → tải lại tab ẩn danh → thấy màn báo *"Link này đã bị thu hồi."* (HTTP 410).
   - Tạo link mới có đặt mật khẩu → mở tab ẩn danh nhập sai mật khẩu 5 lần liên tiếp → lần thứ 5 bị chặn hiện thông báo thử lại sau 15 phút (HTTP 429).

---

## Phase 0.3b — PWA (manifest, icon PNG, service worker, chỉ báo offline & cảnh báo đăng xuất)

- **Nhánh**: `p0/03b-pwa`
- **PR nháp**: #104
- **Ngày hoàn tất**: 2026-12-08

### 1. Đã làm (đúng phạm vi Phase 0.3b)
- **Icon PNG & Web App Manifest**:
  - Sinh 4 bộ icon PNG sắc nét từ `app/icon.svg`: `public/icons/icon-192.png` (192×192), `public/icons/icon-512.png` (512×512), `public/icons/icon-maskable-512.png` (512×512 nền Hừng đông phủ kín, vùng an toàn maskable), `public/icons/apple-touch-icon.png` (180×180).
  - `app/manifest.ts`: `display: "standalone"`, `start_url: "/"`, `theme_color: "#E6336E"`, `background_color: "#FAF9F7"`, đủ 3 mục icon (192, 512 any, 512 maskable); **không có `share_target`**.
  - `app/layout.tsx`: thêm `viewport.themeColor` (sáng/tối), `appleWebApp` (`capable: true`, `title: "Noteim"`) và `icons.apple`.
- **Service Worker viết tay có số phiên bản build (`app/sw.js/route.ts`)**:
  - Phục vụ qua `/sw.js` với `Cache-Control: no-cache, no-store, must-revalidate` và `Service-Worker-Allowed: /`.
  - Nhúng `BUILD_VERSION` (`VERCEL_GIT_COMMIT_SHA` / `NEXT_PUBLIC_BUILD_ID`) vào tên cache `noteim-static-<version>` để tự dọn cache cũ ở sự kiện `activate`.
  - **Không bao giờ cache**: `/api/data/*`, `/api/public/*`, mọi `/api/*`, `/p/*`, `/login`, `/join/*`, yêu cầu có header `Authorization`, phản hồi có `Set-Cookie`, hoặc `Cache-Control` chứa `private`/`no-store`.
  - Chỉ cache tài nguyên tĩnh (`/_next/static/*`, `/icons/*`, `/fonts/*`, `/manifest.webmanifest`, `/icon.svg`); điều hướng trang luôn ưu tiên mạng và chỉ trả trang ngoại tuyến gọn khi mất mạng hoàn toàn (không lưu HTML có phiên đăng nhập vào cache).
- **Đăng ký SW, banner cài app, chỉ báo offline, huy hiệu "Chưa gửi" & cảnh báo đăng xuất**:
  - `components/shell/pwa-manager.tsx`: đăng ký `/sw.js`, gọi `reg.update()`, bắt `beforeinstallprompt` để hiện banner gợi ý cài app lên màn hình chính (tự ẩn khi đã cài standalone hoặc người dùng đóng).
  - `lib/audio/upload-manager.ts`: thêm `countPendingUploads()` (gộp hàng đợi `noteim-audio-pending` và băng còn nằm trong IndexedDB) + phát sự kiện `noteim:pending-changed`.
  - `components/shell/app-shell.tsx`: giữ chỉ báo offline (`data-testid="offline-banner"`) khi mất mạng thật hoặc cờ debug; thêm huy hiệu **"Chưa gửi"** (`data-testid="unsent-badge"`) hiện số bản ghi đang chờ tải lên; gắn `<PwaManager />`.
  - `components/auth/sign-out-button.tsx`: dùng chung cho `AccountEntry` (Thư viện & Cài đặt) và `LoginScreen` — trước khi đăng xuất kiểm tra `countPendingUploads()`; nếu còn bản ghi chưa gửi sẽ mở `ConfirmDialog` cảnh báo (cho chọn **Ở lại** hoặc **Vẫn đăng xuất**).
  - Bổ sung cờ `?debug=1` `pendingUpload` trong `lib/debug/flags.ts` & `components/shell/debug-panel.tsx`, và đủ bản dịch vi/en/ko.
- **Không đặt cổng Lighthouse PWA**, **không làm `share_target`**, **không thêm migration DB**.

### 2. Quyết định khác với kế hoạch + lý do
- Không có sai lệch so với kế hoạch. Không cần migration mới trong Phase 0.3b (số bảng trong `noteim` giữ nguyên 26/26).

### 3. Kết quả cổng (số liệu thật)
- `pnpm lint`: **Đạt** (0 lỗi, **0 cảnh báo**; Bốn điều cấm sạch).
- `pnpm typecheck`: **Đạt** (0 lỗi).
- `pnpm i18n:check`: **Đạt** (vi/en/ko cùng **1641 khóa**).
- `pnpm db:test`: **Đạt** toàn bộ (7/7 migration dưới `noteim_app`, 26/26 bảng đủ quyền `SELECT/INSERT/UPDATE/DELETE` cho `noteim_app`).
- `pnpm build`: **Đạt** (`/manifest.webmanifest` và `/sw.js` biên dịch sạch).
- Playwright e2e (trên PGlite wire + `AUTH_FAKE=1` + `R2_FAKE=1` + `SONIOX_FAKE=1` + `GEMINI_FAKE=1`, cả `phone` 390px và `desktop` 1280px):
  - Mới `tests/e2e/p0-03b.spec.ts`: **6/6 đạt** (3 phone + 3 desktop — kiểm `/manifest.webmanifest` + 3 icon PNG 200 + không `share_target`, `/sw.js` có `BUILD_VERSION` + không cache `/api/data/*`, `/api/public/*`, `set-cookie`, `no-store`; giả lập `context.setOffline(true)` kiểm chỉ báo offline & huy hiệu "Chưa gửi"; kiểm cảnh báo trước khi đăng xuất khi còn bản ghi chưa gửi).
  - Hồi quy `p0-03a.spec.ts` + `smoke.spec.ts`: **12 đạt, 2 bỏ qua đúng thiết kế (cử chỉ chạm trên desktop), 0 lỗi**.

### 4. Migration
- Không có migration mới ở Phase 0.3b.

### 5. CHƯA kiểm
- **Thiết bị điện thoại thật (iOS Safari / Android Chrome)**:
  - Chưa kiểm thực tế thao tác **cài app lên màn hình chính** (Add to Home Screen trên iOS Safari và banner `beforeinstallprompt` trên Android Chrome).
  - Chưa kiểm **mở app đã cài khi máy ở chế độ máy bay / mất mạng thật** và đồng bộ lại bản ghi chờ tải lên khi bật mạng trở lại.
  - Chưa kiểm cập nhật Service Worker qua 2 lần deploy liên tiếp trên Vercel thật (`VERCEL_GIT_COMMIT_SHA` đổi).

### 6. Việc Hoang cần tự thử trên điện thoại (sau khi mở bản preview Vercel)
1. **Cài app lên màn hình chính**:
   - **Android Chrome**: mở link preview → kiểm banner *"Cài Noteim lên màn hình chính"* (hoặc menu Chrome → Cài đặt ứng dụng) → xác nhận icon trên màn hình chính hiển thị rõ (không bị cắt viền) và mở ra toàn màn hình (`standalone`, không thanh địa chỉ).
   - **iOS Safari**: bấm nút Chia sẻ → **Thêm vào Màn hình chính** → xác nhận icon `apple-touch-icon` hiển thị đúng và mở ra dạng ứng dụng.
2. **Mở khi mất mạng thật**:
   - Bật chế độ máy bay khi đang mở app → kiểm dải báo *"Đang ngoại tuyến. Thư viện vẫn xem được."* hiện ngay trên cùng.
   - Đóng hẳn app, vẫn bật chế độ máy bay rồi mở lại từ màn hình chính → xác nhận hiện màn hình ngoại tuyến gọn có nút **Thử lại** (không hiện trang lỗi trắng của trình duyệt).
3. **Huy hiệu "Chưa gửi" & cảnh báo đăng xuất**:
   - Vào `?debug=1` → bật cờ **Còn bản ghi chưa gửi lên máy chủ** (hoặc ghi thử khi mất mạng) → xác nhận thấy dải huy hiệu **"Chưa gửi: còn 1 bản ghi chờ tải lên khi có mạng"**.
   - Bấm **Đăng xuất** → xác nhận hộp thoại cảnh báo hiện lên thay vì đăng xuất ngay; bấm **Ở lại** vẫn giữ phiên; bấm **Vẫn đăng xuất** mới thoát tài khoản.

---

## Phase 0.4 — Beta mời riêng và dọn bề mặt

- **Nhánh**: `p0/04-beta-moi`
- **PR nháp**: #105
- **Ngày hoàn tất**: 2026-12-08

### 1. Đã làm (đúng phạm vi Phase 0.4)
- **Cổng Beta mời riêng (`BETA_INVITE_ONLY`, mặc định TẮT) & miễn người cũ (grandfather)**:
  - Bảng mới `noteim.beta_allowlist` (`email`, `note`, `added_by`, `created_at`) kèm `GRANT SELECT, INSERT, UPDATE, DELETE` cho `noteim_app`.
  - `lib/data/server/beta.ts` + callback `signIn` trong `lib/auth/nextauth-options.ts`:
    - `BETA_INVITE_ONLY` mặc định **TẮT** (`!== "1"`) để áp migration không khóa người dùng nào.
    - Khi bật `BETA_INVITE_ONLY=1`: cho phép `ADMIN_EMAILS`, **miễn hoàn toàn người dùng đã có dòng trong `noteim.users` (grandfather)**, và kiểm `noteim.beta_allowlist` cho người dùng mới; chưa được mời sẽ điều hướng về `/login?error=BetaInviteOnly` kèm thông báo rõ ràng.
- **Màn quản trị đơn giản `/admin` (`ADMIN_EMAILS`)**:
  - `app/api/admin/allowlist/route.ts` (`GET`/`POST`/`DELETE`) và `app/api/admin/errors/route.ts` (`GET`), kiểm quyền nghiêm ngặt theo `ADMIN_EMAILS` (người thường nhận HTTP **403**).
  - `app/(app)/admin/page.tsx` + `components/admin/admin-screen.tsx`: 3 tab **Danh sách mời** (thêm/xóa email), **Lỗi ứng dụng**, **Góp ý người dùng**; đủ trạng thái tải/không có quyền/lỗi/rỗng/bình thường. Lối vào `/admin` chỉ hiện trong Cài đặt khi `GET /api/data/me` trả `is_admin: true`.
- **Góp ý người dùng & Nhật ký lỗi ứng dụng**:
  - Bảng mới `noteim.feedback` và `noteim.app_errors` (đều có `GRANT` CRUD cho `noteim_app`), API `POST /api/feedback` và `POST /api/errors` (miễn kiểm phiên trong `proxy.ts`), bảng `FeedbackSheet` gắn vào mục Cài đặt.
  - Tự động dọn `noteim.app_errors` cũ hơn 30 ngày trong cron hằng ngày `app/api/cron/audio-expiry/route.ts`.
- **Bản nháp Điều khoản & Chính sách riêng tư 3 ngôn ngữ (`/terms`, `/privacy`)**:
  - `components/legal/legal-doc.tsx`, `app/terms/page.tsx`, `app/privacy/page.tsx` (vi/en/ko), có dải cảnh báo nổi bật đầu trang: **"Bản nháp chờ duyệt"** (*chờ chủ sản phẩm và luật sư rà soát phê duyệt, chưa phải văn bản pháp lý chính thức*), liên kết trực tiếp từ `TermsGate` và Cài đặt.
- **Hướng dẫn cài app cho iPhone**:
  - `components/shell/pwa-manager.tsx`: phát hiện iOS Safari (khi chưa ở chế độ `standalone`) và hiện banner hướng dẫn thủ công: *"Trên iPhone: bấm nút Chia sẻ ở thanh dưới Safari, rồi chọn Thêm vào Màn hình chính."* (đủ vi/en/ko, đóng được).
- **Ẩn trang giá/nâng cấp & dọn bề mặt cho tài khoản beta remote**:
  - `components/upgrade/upgrade-screen.tsx`: tài khoản đăng nhập remote vào `/upgrade` thấy thông báo beta chưa mở thanh toán (không hiện giá/VietQR/Thẻ).
  - `components/settings/plan-section.tsx`: ẩn nút dẫn sang `/upgrade` với tài khoản beta remote.
- Cập nhật `.env.example`, `README.md`, `DECISIONS.md`.

### 2. Kết quả cổng (số liệu thật)
- `pnpm lint`: **Đạt** (0 lỗi, **0 cảnh báo**; Bốn điều cấm sạch).
- `pnpm typecheck`: **Đạt** (0 lỗi).
- `pnpm i18n:check`: **Đạt** (vi/en/ko cùng **1707 khóa**).
- `pnpm db:test`: **Đạt** toàn bộ (8/8 migration dưới `noteim_app`, **29/29 bảng** trong `noteim` có đủ quyền `SELECT/INSERT/UPDATE/DELETE` cho `noteim_app`, mục 5f kiểm CRUD thật trên `beta_allowlist`, `feedback`, `app_errors` và dọn lỗi >30 ngày).
- `pnpm build`: **Đạt** (`/admin`, `/terms`, `/privacy`, `/api/admin/allowlist`, `/api/admin/errors`, `/api/feedback`, `/api/errors` biên dịch sạch).
- Playwright e2e (PGlite wire + `BETA_INVITE_ONLY=1` + `ADMIN_EMAILS=demo-b@noteim.app` + `AUTH_FAKE=1`, cả `phone` 390px và `desktop` 1280px):
  - Mới `tests/e2e/p0-04.spec.ts`: **6/6 đạt** (3 phone + 3 desktop — kiểm bản nháp `/terms` & `/privacy`, banner hướng dẫn cài iPhone, grandfather miễn người cũ `demo@noteim.app`, chặn người chưa mời `uninvited@noteim.app`, người thường gọi admin nhận 403, admin thêm allowlist → người mới đăng nhập được, feedback/errors lưu DB & hiện ở admin, `/upgrade` ẩn thanh toán).
  - Hồi quy `p0-03b.spec.ts` + `smoke.spec.ts`: **14 đạt, 2 bỏ qua đúng thiết kế (cử chỉ chạm trên desktop), 0 lỗi**.

### 3. Migration (CHƯA áp lên prod)
- **File**: `drizzle/0007_chubby_greymalkin.sql` (sinh bằng `pnpm db:generate`, không chứa `CREATE SCHEMA`).
- **Nội dung**: Tạo 3 bảng `noteim.beta_allowlist`, `noteim.feedback`, `noteim.app_errors` + index + khối `GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ... TO "noteim_app"`.
- **Hoàn tác (nếu cần)**:
  ```sql
  DROP TABLE IF EXISTS "noteim"."app_errors";
  DROP TABLE IF EXISTS "noteim"."feedback";
  DROP TABLE IF EXISTS "noteim"."beta_allowlist";
  DELETE FROM "noteim"."__drizzle_migrations" WHERE hash = '<hash của 0007_chubby_greymalkin.sql>';
  ```

### 4. CHƯA kiểm
- **Môi trường prod thật (Vercel + Supabase + Google OAuth thật)**: Chưa bật `BETA_INVITE_ONLY=1` với Google OAuth thật trên Vercel; mới kiểm bằng `AUTH_FAKE=1` + PGlite wire.
- **Thiết bị iPhone thật (iOS Safari)**: Banner hướng dẫn cài iPhone được kiểm bằng giả lập User-Agent iPhone trên Playwright; cần mở bằng Safari trên iPhone thật để xác nhận hiển thị gọn đẹp.
- **Nội dung pháp lý chính thức**: `/terms` và `/privacy` hiện là **bản nháp chờ chủ sản phẩm và luật sư duyệt**.

### 5. Việc Hoang cần tự thử trên điện thoại (Phase 0.4)
1. **Kiểm hướng dẫn cài iPhone**: Mở bản preview bằng **iPhone Safari** → xác nhận thấy banner hướng dẫn *"bấm nút Chia sẻ ở thanh dưới Safari, rồi chọn Thêm vào Màn hình chính"* → làm theo để cài app, mở từ màn hình chính xác nhận banner tự ẩn.
2. **Kiểm góp ý & bản nháp pháp lý**: Vào **Cài đặt** → bấm **Gửi góp ý** → gửi thử 1 góp ý; bấm mở **Điều khoản sử dụng (bản nháp)** và **Chính sách riêng tư (bản nháp)** → xác nhận hiện rõ khung **"Bản nháp chờ duyệt"**.
3. **Kiểm trang `/admin` & cổng beta**: Đặt `ADMIN_EMAILS=<email Google của Hoang>` trên Vercel → vào Cài đặt thấy mục **Quản trị beta** → mở `/admin` thấy góp ý vừa gửi, thêm 1 email bạn bè vào danh sách mời → bật `BETA_INVITE_ONLY=1` → xác nhận tài khoản cũ của Hoang vẫn vào được (grandfather) và email ngoài danh sách bị chặn.

---

# BẢNG TỔNG KẾT TOÀN BỘ P0 (0.1 → 0.4)

| Phase | Hạng mục | PR | Trạng thái | Ghi chú / Phần CHƯA kiểm |
|---|---|---|---|---|
| **0.1** | Hạn mức phút tháng VN (Free 180p / Pro 1200p) + đặt chỗ `FOR UPDATE` | #101 | **Xong (code + test giả lập)** | Chưa đo trên tải đồng thời Supabase pooler thật |
| **0.1** | Đồng ý điều khoản (`terms_acceptances`), xóa tài khoản, `audit_log` | #101 | **Xong** | Đã merge; chờ áp migration `0004` nếu chưa áp |
| **0.1** | Font tự host (`@fontsource`), sạch cảnh báo lint, log `token_count` Gemini | #101 | **Xong** | Chưa kiểm log `token_count` trên `GEMINI_API_KEY` thật |
| **0.2** | Bản gọn thật (`text_clean` gộp lượt tóm tắt + validator xác định) | #102 | **Xong (code + test giả lập)** | **Chưa kiểm chất lượng câu gọn trên Gemini thật** |
| **0.2** | Sơ đồ tư duy theo yêu cầu (JSON tree → Mermaid `flowchart LR`, cache, dàn ý dự phòng) | #102 | **Xong (code + test giả lập)** | **Chưa kiểm cây JSON trên Gemini thật** & thiết bị thật |
| **0.3a** | Chia sẻ bằng liên kết thật (crypto ID, `scrypt`, 410, rate limit DB, DTO whitelist, OG trung tính, `noindex`, Web Share) | #103 | **Xong (code + test giả lập)** | Chưa kiểm thẻ OG trên Zalo/iMessage thật & Web Share trên iOS/Android thật |
| **0.3b** | PWA (`manifest.ts`, icon PNG, `/sw.js` có build version không cache API/cookie, offline, huy hiệu "Chưa gửi", cảnh báo đăng xuất) | #104 | **Xong (code + Playwright offline)** | **Chưa kiểm trên điện thoại thật** (cài màn hình chính, mở khi chế độ máy bay) |
| **0.4** | Beta mời riêng (`beta_allowlist`, `BETA_INVITE_ONLY` mặc định TẮT, grandfather), `/admin`, `feedback`, `app_errors` (dọn 30 ngày), hướng dẫn cài iPhone, ẩn `/upgrade` | #105 | **Xong (PR nháp, chờ duyệt)** | Chưa áp migration `0007`, chưa bật `BETA_INVITE_ONLY=1` trên Vercel thật |
| **0.4** | Điều khoản sử dụng & Chính sách riêng tư 3 ngôn ngữ (`/terms`, `/privacy`) | #105 | **Một phần (Bản nháp)** | Đánh dấu rõ **"Bản nháp chờ duyệt"** — cần Hoang & luật sư duyệt trước khi công bố chính thức |
| **Ngoài agent** | Xoay toàn bộ khóa đã lộ, đặt trần chi phí API hằng tháng, áp migration prod | — | **Chưa (việc của Hoang)** | Agent không tự xoay khóa và không tự áp migration prod |

## Danh sách tổng hợp việc Hoang cần tự làm trước khi mở Beta

1. **Bảo mật & chi phí (bắt buộc trước khi mời người ngoài)**:
   - Xoay toàn bộ khóa đã lộ trước đây (Vercel, GitHub, ElevenLabs, Cloudflare/R2, Google OAuth secret, Gemini, Soniox, mật khẩu DB).
   - Đặt trần chi phí (spending cap / budget alert) hằng tháng trên Google AI (Gemini), Soniox và Cloudflare R2.
2. **Áp migration lên Supabase prod (theo đúng thứ tự, dùng kết nối có quyền tạo bảng trong schema `noteim`)**:
   - `drizzle/0004_clever_satana.sql` (Phase 0.1)
   - `drizzle/0005_free_the_call.sql` (Phase 0.2)
   - `drizzle/0006_silky_red_skull.sql` (Phase 0.3a — có sẵn `GRANT` cho `noteim_app`)
   - `drizzle/0007_chubby_greymalkin.sql` (Phase 0.4 — có sẵn `GRANT` cho `noteim_app`)
   - Xác nhận sau khi áp: `BETA_INVITE_ONLY` mặc định là `0` nên không ai bị khóa; đặt `ADMIN_EMAILS=<email của Hoang>` trên Vercel.
3. **Tự kiểm trên điện thoại thật (iPhone Safari & Android Chrome)**:
   - Ghi 1 buổi thật 1–2 phút → kiểm Soniox + Gemini thật (bản gọn giữ đúng số liệu/tên riêng, sơ đồ tư duy vẽ mượt).
   - Tạo link chia sẻ → dán vào Zalo/iMessage kiểm OG trung tính → mở bằng tab ẩn danh → thu hồi (410) & nhập sai mật khẩu 5 lần (429).
   - Cài PWA lên màn hình chính (Android banner / iPhone Chia sẻ → Thêm vào Màn hình chính) → bật chế độ máy bay mở lại app.
   - Bật `BETA_INVITE_ONLY=1` trên Vercel → kiểm tài khoản cũ vẫn vào được (grandfather), email lạ bị chặn, thêm email vào `/admin` thì vào được.
4. **Pháp lý**:
   - Duyệt (và nhờ luật sư rà soát nếu cần) nội dung bản nháp ở `/terms` và `/privacy` (3 ngôn ngữ), sau đó gỡ nhãn bản nháp và tăng `CURRENT_TERMS_VERSION` / `CURRENT_PRIVACY_VERSION` trong `lib/legal/versions.ts`.

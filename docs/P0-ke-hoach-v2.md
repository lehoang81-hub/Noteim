# Kế hoạch P0 v2 — đưa Noteim tới bản beta dùng thật

> Nguồn: `docs/AUDIT_GAP_ANALYSIS.md` (mục 4 ma trận, mục 6 lộ trình P0-01..09).
> v2 sửa kế hoạch P0 bản đầu theo các điểm đã thảo luận với Hoang. Bản này là bản làm theo.
> Luật làm việc: `AGENTS.md` (không commit vào `main`, một issue một nhánh một PR, PR nháp sau lần push đầu).

## 0. Cách làm chung cho mọi phase

1. Mỗi phase = một nhánh `p0/<số>-<tên>` + một PR nháp. **Xong phase thì DỪNG**, chờ Claude (người kiểm) và Hoang duyệt. Không tự làm phase kế tiếp.
2. Cổng của mỗi phase (phải xanh trước khi báo xong): `pnpm lint` (0 lỗi), `pnpm typecheck`, `pnpm i18n:check`, `pnpm db:test`, `pnpm build`, Playwright e2e (phone + desktop).
3. Migration: file `drizzle/*.sql` sinh bằng drizzle-kit. **Không tự áp lên prod.** Ghi trong PR: tên file, nội dung tóm tắt, rủi ro, cách hoàn tác. Claude sẽ áp khi Hoang đồng ý.
4. Mọi mục "chưa kiểm được" (Gemini thật, thiết bị thật, Soniox thật) ghi thẳng vào PR dưới tiêu đề **CHƯA kiểm** — không bịa kết quả.
5. Cuối mỗi phase **thêm một mục** vào `docs/P0_COMPLETION_REPORT.md` (báo cáo Claude sẽ đọc) và một mục vào `docs/LOG.md`. Mẫu mục báo cáo:
   - Làm được gì (3-6 dòng, tiếng Việt, không thuật ngữ thừa)
   - Quyết định khác với kế hoạch + lý do
   - Kết quả cổng (số liệu thật)
   - Migration (nếu có)
   - **CHƯA kiểm**
   - Việc Hoang cần tự thử trên điện thoại (danh sách bước cụ thể)
6. Mọi chuỗi giao diện mới đủ 3 ngôn ngữ vi/en/ko. Không hard-code chữ.
7. Tính năng chưa nối thật thì **ẩn** với tài khoản thật, không để nút chết.
8. Không gửi từ khóa/danh sách tên riêng cho Soniox (Hoang đã loại).

---

## Phase 0.1 — Nền: hạn mức, đồng ý điều khoản, font, sạch cảnh báo

Branch: `p0/01-nen-han-muc`

### A. Hạn mức phút theo tháng (P0-01)
- **Không dùng `usage_counters`** (nó theo ngày). Tính phút đã dùng bằng cách cộng thời lượng từ bảng `sessions` của người dùng trong tháng (múi giờ `Asia/Ho_Chi_Minh`, tháng lịch).
- **Đặt chỗ (reservation)** trước khi chạy ASR: lúc tạo/nhận file, cộng thời lượng dự kiến vào phần đã dùng; nếu vượt hạn mức → từ chối ngay, không gọi Soniox. Nếu ASR thất bại thì trả lại phần đã đặt (không tính phút).
- Lỗi mới `MONTHLY_QUOTA_EXCEEDED` dùng lại ánh xạ HTTP 429 sẵn có, kèm `{usedMinutes, limitMinutes, resetAt}`.
- Hạn mức theo gói đã có trong cấu hình gói (đọc, không hard-code số mới). Free phải có số cụ thể trong cấu hình.
- UI: thanh dùng phút trong Cài đặt + cảnh báo ở 80% và 100%; màn ghi âm hiện rõ khi hết hạn mức (còn cho ghi nhưng báo trước, hoặc chặn — chọn chặn lúc *xử lý*, không chặn lúc ghi để không mất bản ghi).
- Test: đủ, gần đủ, vượt, qua tháng mới, hai request đồng thời không vượt trần (khóa hàng/transaction).

### B. Đồng ý điều khoản (P0-02)
- Bảng mới `terms_acceptances` (user_id, terms_version, privacy_version, accepted_at, locale, ip_hash tùy chọn). **Không** dùng `consent_receipts` (bảng đó là đồng ý của người tham gia từng buổi).
- Modal đồng ý ở lần đăng nhập đầu hoặc khi phiên bản điều khoản đổi; chưa đồng ý thì không vào app.
- Ghi `audit_log` cho: đồng ý điều khoản, xóa tài khoản, vượt hạn mức.

### C. Font tự host (P0-03)
- Dùng `@fontsource/*` (woff2) + `next/font/local`, bỏ `next/font/google` để build không phụ thuộc mạng ngoài. Giữ nguyên bộ chữ hiện tại, hỗ trợ tiếng Việt và Hàn.

### D. Dọn nhỏ (P0-08)
- Lint 0 cảnh báo: `lib/gap-check/provider.ts:80` (`isHttpFatal`), `app/api/data/folders/route.ts:9` (`Folder`).
- `.env.example`: kiểm lại và bổ sung đủ biến thật đang dùng (R2, SONIOX, GEMINI, CRON_SECRET, các cờ `*_FAKE`, `ADMIN_EMAILS`, `BETA_INVITE_ONLY` sẽ thêm ở 0.4). Không điền giá trị thật.
- Ghi `token_count` (vào/ra) của mỗi lần gọi Gemini vào log sự kiện để đo chi phí thật.

**Xong phase**: báo cáo + DỪNG.

---

## Phase 0.2 — Bản gọn thật và sơ đồ tư duy thật

Branch: `p0/02-ban-gon-so-do`

### A. Bản gọn (`text_clean`) thật (P0-04)
- Hiện `textClean = s.text` (không làm gì). Làm thật: gộp vào **chính lời gọi tóm tắt** (không thêm một lời gọi riêng), chỉ cho các đoạn có `edited = false` (đoạn người dùng đã sửa thì giữ nguyên).
- **Bộ kiểm tra xác định (deterministic validator)**: mọi con số và tên riêng trong bản gọn phải xuất hiện trong bản gốc của đoạn; sai một điểm → dùng lại bản gốc của đoạn đó. Không tin mô hình.
- UI: nút Sao chép; chuyển Gốc/Gọn rõ ràng; ghi chú "bản gọn do AI soạn, có thể kiểm với bản gốc".
- Phiên cũ không có bản gọn: hiện bản gốc, không báo lỗi.

### B. Sơ đồ tư duy theo yêu cầu (P0-05)
- Gỡ `flow_mermaid` từ fixture ra khỏi phiên thật.
- Tạo theo yêu cầu (nút bấm): mô hình trả **cây JSON** (Zod kiểm), **code** dựng Mermaid từ cây (không để mô hình viết Mermaid). Giữ `securityLevel: "strict"`.
- Cache theo hash nội dung (cột mới, migration), có hạn mức số lần tạo theo gói, có phương án dự phòng dạng dàn ý (outline) khi lỗi.

**Xong phase**: báo cáo + DỪNG.

---

## Phase 0.3a — Chia sẻ bằng liên kết

Branch: `p0/03a-chia-se`

- Dùng bảng `share_links` sẵn có. ID ngẫu nhiên mật mã học (`crypto`), mật khẩu băm `scrypt`, hạn dùng, thu hồi → trả 410.
- Giới hạn tốc độ bằng **bảng DB** (không dùng bộ nhớ tiến trình vì Vercel serverless).
- Trang công khai chỉ trả DTO **trong danh sách trắng** (tiêu đề, tóm tắt, mục được chọn); **âm thanh tắt mặc định**; thẻ OG trung tính (không lộ nội dung); miễn trừ proxy/đăng nhập cho đường dẫn công khai; không index (noindex).
- Nút chia sẻ dùng Web Share API khi có; chống bấm đúp (dedupe 30 giây); ghi `audit_log` khi tạo/thu hồi.
- Ẩn các nút chia sẻ/mail/nhóm chưa nối thật.
- Test: hết hạn, thu hồi, sai mật khẩu nhiều lần, lộ trường ngoài danh sách trắng (phải không có).

**Xong phase**: báo cáo + DỪNG.

---

## Phase 0.3b — PWA

Branch: `p0/03b-pwa`

- `app/manifest.ts`, icon PNG (192/512 + maskable). Service worker viết tay, phục vụ qua route có **số phiên bản build**; **không cache `/api/data/*`** và không cache phản hồi có cookie/đăng nhập.
- Chỉ báo offline; huy hiệu "chưa gửi" cho bản ghi chờ tải lên; banner gợi ý cài app; **cảnh báo trước khi đăng xuất nếu còn bản ghi chưa gửi**.
- Không làm `share_target`. Không đặt cổng Lighthouse PWA.
- Test: Playwright giả offline; **Hoang tự thử trên máy thật** (cài màn hình chính, mở khi mất mạng) — ghi rõ trong báo cáo là CHƯA kiểm trên thiết bị thật.

**Xong phase**: báo cáo + DỪNG.

---

## Phase 0.4 — Beta mời riêng và dọn bề mặt

Branch: `p0/04-beta-moi`

- Bảng `beta_allowlist`; biến `ADMIN_EMAILS`; cờ `BETA_INVITE_ONLY`. Người dùng hiện có được **miễn** (grandfather). Màn admin đơn giản: thêm/xóa email, xem danh sách.
- Ẩn trang giá/nâng cấp (chưa có thanh toán).
- Bản nháp Điều khoản + Chính sách riêng tư 3 ngôn ngữ, **đánh dấu "bản nháp chờ chủ sản phẩm/luật sư duyệt"**; không tự coi là bản cuối.
- Bảng `feedback` + nút góp ý trong app. Bảng `app_errors` + màn admin xem lỗi, dọn sau 30 ngày (cron hằng ngày có sẵn).
- Rà toàn bộ tính năng chưa nối thật và ẩn với tài khoản thật.
- Cập nhật `docs/` (README tính năng, DECISIONS) và hoàn tất `docs/P0_COMPLETION_REPORT.md` với bảng tổng kết: mục nào xong / một phần / chưa, danh sách việc Hoang phải tự kiểm.

**Xong phase**: báo cáo cuối + DỪNG.

---

## Ngoài phạm vi P0 (đừng làm)
Thanh toán, tích hợp bên thứ ba, webhook, API key công khai, geo, Intent Router — nằm ở P1/P2 trong `docs/AUDIT_GAP_ANALYSIS.md`.

## Việc của Hoang (không phải của agent)
Xoay các khóa đã lộ (Vercel, GitHub, ElevenLabs, Cloudflare/R2, Google client secret, Gemini, Soniox, mật khẩu DB), đặt trần chi phí hằng tháng cho các khóa API, duyệt bản nháp điều khoản.

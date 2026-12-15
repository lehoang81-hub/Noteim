# Noteim

Trợ lý ghi âm, tóm tắt và giao việc cho người đi làm tại Việt Nam: chủ doanh nghiệp, bác sĩ, luật sư, sale bất động sản, kiến trúc sư, công chứng viên.

Giai đoạn hiện tại: **mockup tương tác đầy đủ** (chạy bằng dữ liệu giả, chưa nối database, chưa gọi AI thật).

- Bản đang chạy: https://noteim-seven.vercel.app/styleguide
- Mỗi PR có link xem thử riêng do Vercel tạo, nằm trong phần bình luận của PR.

## Chạy trên máy

Cần Node 20 trở lên và pnpm.

```bash
pnpm install
pnpm dev        # mở http://localhost:3000/styleguide
pnpm lint
pnpm typecheck
pnpm build
```

Lưu ý: nếu `pnpm build` báo lỗi tải phông Google, kiểm tra mạng hoặc proxy. Không tắt phông để build cho qua.

## Kiểm thử

```bash
pnpm typecheck    # kiểu TypeScript
pnpm lint         # eslint + Bốn điều cấm (check-rules)
pnpm i18n:check   # vi/en/ko cùng bộ khóa

node --test --experimental-strip-types tests/unit/*.test.mjs   # unit test
pnpm db:test      # migration, quyền role noteim_app, luồng dữ liệu, ASR (tự dựng DB cục bộ)

pnpm test:asr-race   # bộ kiểm chạy trùng ASR (việc 2, 14/12): tự dựng Postgres thật
                     # bằng embedded-postgres, chạy scripts/db-migrate.mjs, rồi 10 kịch bản
                     # với Soniox giả ở tầng fetch: hai driveProcess đồng thời, lời gọi
                     # chậm lỗi muộn, poll processing, retryPipeline, cron vớt buổi kẹt
                     # >11 phút, 5 lời gọi đồng thời, giữ chỗ còn hiệu lực, tóm tắt lại,
                     # lời chép quá ít (ghép PR việc 6 mới có — trên nhánh tự bỏ qua),
                     # và proxy TCP nuốt gói (lỗi ≤ 25 giây, truy vấn kế chạy được).
                     # Sai một kịch bản thì exit code != 0.
```

`test:asr-race` cần gói `embedded-postgres` (devDependencies) — lần chạy đầu tải
binary Postgres; kịch bản lời chép quá ít chỉ đạt sau khi PR việc 6
(`lib/transcript/too-short.ts`) đã vào nhánh.

## Đọc theo thứ tự này

| Tài liệu | Nội dung |
| --- | --- |
| [AGENTS.md](AGENTS.md) | Luật làm việc cho AI coding agent. Đọc trước tiên. |
| [docs/01-product-brief.md](docs/01-product-brief.md) | Sản phẩm là gì, cho ai, phạm vi mockup |
| [docs/02-design-system.md](docs/02-design-system.md) | Màu, chữ, chuyển động, component, giọng văn |
| [docs/03-screens.md](docs/03-screens.md) | Từng màn hình, trạng thái, tương tác |
| [docs/04-data-contract.md](docs/04-data-contract.md) | Kiểu dữ liệu, lớp dữ liệu giả, cách nối database sau này |
| [docs/05-workflow.md](docs/05-workflow.md) | Quy trình giao việc và kiểm tra qua GitHub |
| [docs/06-roadmap.md](docs/06-roadmap.md) | Các mốc M0–M5 và tiêu chí nghiệm thu |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Sổ quyết định |
| [docs/LOG.md](docs/LOG.md) | Nhật ký bàn giao giữa các phiên làm việc |

## Vai trò

- **Hoang**: chủ sản phẩm. Chuyển báo cáo của agent cho Claude, duyệt giao diện trên điện thoại ở cuối mỗi mốc.
- **Claude (reviewer)**: viết đặc tả, mở issue giao việc, kiểm tra PR, merge khi đạt, mở issue tiếp theo.
- **Coding agent**: nhận issue, làm trên nhánh riêng, mở PR kèm link xem thử và ảnh chụp.

---

## Tính năng P0 Beta mời riêng (cập nhật 2026-12-08)

- **Hạn mức phút tháng & đồng ý điều khoản (Phase 0.1)**: Hạn mức tháng theo múi giờ Việt Nam (Free 180p, Pro 1200p) đặt chỗ nguyên tử trước ASR, modal đồng ý điều khoản (`terms_acceptances`), xóa tài khoản tự phục vụ, font tự host (`@fontsource`).
- **Bản gọn thật & Sơ đồ tư duy theo yêu cầu (Phase 0.2)**: Bản gọn (`text_clean`) gộp trong lượt tóm tắt kèm validator xác định giữ nguyên số liệu/tên riêng; sơ đồ tư duy tạo theo yêu cầu (JSON tree → Mermaid `flowchart LR` xác định, cache SHA-256, dàn ý dự phòng).
- **Chia sẻ bằng liên kết thật (Phase 0.3a)**: ID ngẫu nhiên 128-bit, mật khẩu `scrypt`, âm thanh tắt mặc định, dedupe 30 giây, rate limit lưu DB (`share_rate_limits`), thu hồi/hết hạn trả HTTP 410, DTO danh sách trắng, OG trung tính, `noindex/nofollow`, Web Share API.
- **PWA (Phase 0.3b)**: Manifest, icon PNG 192/512/maskable/apple, Service Worker `/sw.js` có số phiên bản build (không cache API hay cookie), chỉ báo offline, huy hiệu "Chưa gửi", cảnh báo trước khi đăng xuất, hướng dẫn cài trên iPhone.
- **Beta mời riêng & vận hành (Phase 0.4)**: Cổng `BETA_INVITE_ONLY` (mặc định TẮT) kèm miễn người dùng hiện có (grandfather), màn quản trị `/admin` (`ADMIN_EMAILS`), góp ý trong app (`/api/feedback`), nhật ký lỗi tự dọn 30 ngày (`app_errors`), trang bản nháp Điều khoản (`/terms`) & Chính sách riêng tư (`/privacy`) 3 ngôn ngữ, ẩn thanh toán `/upgrade` với tài khoản beta.

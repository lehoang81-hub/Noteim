
## P0 Beta mời riêng (2026-12-08)

- **Migration & quyền role `noteim_app`**: Mọi migration tạo bảng mới (`0004`, `0006`, `0007`) đều gắn khối `GRANT SELECT, INSERT, UPDATE, DELETE ... TO "noteim_app"` ngay trong file SQL và được kiểm tự động trên toàn bộ 29/29 bảng trong `pnpm db:test`.
- **Sơ đồ tư duy dùng `flowchart LR` dựng bằng code từ cây JSON**: Thay vì cho LLM viết cú pháp Mermaid tự do, model trả cây JSON qua Zod và code tự làm sạch nhãn để dựng `flowchart LR` (giữ `securityLevel: "strict"` + có dàn ý dự phòng khi lỗi).
- **Rate limit chia sẻ lưu DB (`share_rate_limits`)**: Không dùng bộ nhớ tiến trình vì Vercel serverless chạy nhiều instance độc lập.
- **Cổng beta `BETA_INVITE_ONLY` mặc định TẮT + grandfather**: Áp migration không khóa ai; khi bật `BETA_INVITE_ONLY=1`, người dùng đã có dòng trong `noteim.users` vẫn được vào app bình thường.
- **Bản nháp pháp lý (`/terms`, `/privacy`)**: Gắn rõ nhãn *"Bản nháp chờ duyệt"* ở cả 3 ngôn ngữ `vi`/`en`/`ko`; không tự coi là văn bản pháp lý chính thức cho tới khi chủ sản phẩm và luật sư duyệt.

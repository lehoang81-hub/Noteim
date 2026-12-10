# Kế hoạch P1 — từ beta dùng thật sang hệ sinh thái

> Nguồn: `docs/AUDIT_GAP_ANALYSIS.md` (mục 6, P1-01..12) + nợ còn lại của P0 + các tính năng còn thiếu Claude rà thêm.
> Luật làm việc: `AGENTS.md` và mục 0 của `docs/P0-ke-hoach-v2.md` (một phase = một nhánh `p1/<số>-<tên>` + một PR nháp; xong thì DỪNG chờ duyệt; cổng lint/typecheck/i18n:check/db:test/build/e2e; migration phải kèm `GRANT ... TO "noteim_app"` và không tự áp lên prod; mục **CHƯA kiểm**; báo cáo ghi vào `docs/P1_COMPLETION_REPORT.md` + `docs/LOG.md`; chuỗi UI đủ vi/en/ko; tính năng chưa nối thật thì ẩn).

## 1. Cửa vào P1 (Hoang làm, không phải agent)

- [ ] Xác nhận trần chi phí tổng 5 USD ở Soniox, Gemini, Cloudflare, Vercel (đã chốt mức; cần bấm đặt ở từng nhà cung cấp).
- [ ] Xoay các khóa đã lộ (Hoang chọn thời điểm; phải làm trước khi mời người ngoài).
- [ ] Đọc và duyệt bản nháp `/terms`, `/privacy` (có người am pháp lý xem nếu được).
- [ ] Thử trên điện thoại thật: ghi âm thật, sơ đồ tư duy, link chia sẻ mở trong Zalo, cài PWA và mở khi mất mạng, `/admin`, nút góp ý.
- [ ] Thêm email người thử vào `/admin` rồi mới bật `BETA_INVITE_ONLY=1`.
- [ ] Đẩy file workflow CI (token của agent thiếu quyền `workflow`; Hoang thêm tay hoặc cấp quyền).

Chưa xong các mục trên thì vẫn làm P1.0 được, nhưng **không mời người dùng ngoài**.

---

## Phase 1.0 — Vá nợ P0 (nhỏ, làm trước)

Branch: `p1/00-va-no-p0`

1. **Hạn mức tính theo tháng bắt đầu xử lý** (hiện tính theo `created_at`; phiên thử lại sang tháng sau bị tính vào tháng cũ).
2. **Chặn ở API khi chưa đồng ý điều khoản** (hiện chỉ chặn bằng giao diện): các route ghi/đọc dữ liệu trả `403 TERMS_REQUIRED` nếu phiên bản điều khoản chưa được người dùng chấp nhận. Trừ `/api/terms`, đăng xuất, trang công khai `/p/*`.
3. **Trang chia sẻ không lộ tên người nói và tiêu đề** cho người chỉ có link, trừ khi chủ buổi bật tùy chọn (mặc định tắt).
4. **Mật khẩu chia sẻ tối thiểu 8 ký tự** (kiểm ở API và UI).
5. **Vỏ app offline**: service worker cache được trang khung (shell) đã băm để mở app khi mất mạng; vẫn không cache `/api/*`, `/p/*`, `/login`, `/join/*`.
6. **Hướng dẫn cài iPhone** kiểm lại trên Safari thật (ghi CHƯA kiểm nếu không có máy).
7. Test hồi quy cho từng mục.

---

## Phase 1.1 — Geo-Voice Note (P1-01)

Branch: `p1/01-geo-voice`

- Cột tọa độ cho buổi (`geo_lat`, `geo_lng`, `geo_accuracy_m`, `geo_captured_at`, tùy chọn `geo_label`), migration + GRANT.
- Xin quyền vị trí **rõ ràng, tùy chọn, tắt được trong Cài đặt**; mặc định tắt. Đóng dấu lúc bắt đầu ghi (không theo dõi liên tục).
- Hiển thị trên chi tiết buổi (bản đồ tĩnh hoặc toạ độ + nút mở bản đồ). Không gửi tọa độ cho Gemini/Soniox.
- **Không đưa vị trí vào trang chia sẻ công khai**; xóa buổi thì xóa tọa độ; ghi `audit_log` khi bật/tắt.
- Test: từ chối quyền vẫn ghi bình thường; offline vẫn đóng dấu và gửi sau.

## Phase 1.2 — Khung đầu ra có cấu trúc (P1-02)

Branch: `p1/02-session-outputs`

- Bảng `session_outputs` (id, session_id, kind, data jsonb, version, input_hash, status, created_at) + GRANT.
- `POST /api/sessions/[id]/outputs` (tạo theo yêu cầu, có cache theo hash, hạn mức theo gói, Zod theo từng `kind`), `GET` liệt kê, `DELETE`.
- Một `kind` đầu tiên: `action_items` có hạn (việc cần làm + người + hạn), vì dùng được cho mọi nghề và là đầu vào cho Calendar sau này.
- UI tab "Đầu ra" trong chi tiết buổi, có sao chép, trạng thái đang tạo/lỗi/thử lại. Trường chưa chắc để `null` và hiện "cần xác nhận".
- Quy tắc AI: gộp tối đa số lần gọi, `temperature` thấp, validator xác định cho số liệu và tên riêng như 0.2.

## Phase 1.3 — Intent Router (P1-03)

Branch: `p1/03-intent-router`

- `POST /api/intents/route`: từ bản chữ trả về ý định + dữ liệu theo schema Zod. 3 schema đầu: `expense`, `poi`, `incident` (xem mục 5.3 của audit).
- Mọi trường chưa nói rõ = `null` và nằm trong `needs_confirmation`; **không đoán**.
- UI xác nhận: người dùng sửa/duyệt trước khi gửi đi đâu. Chưa gửi ra ngoài ở phase này.
- Test: câu mơ hồ → `needs_confirmation`; số tiền/tên không có trong bản chữ → bị validator loại.

## Phase 1.4 — Tích hợp và webhook (P1-04)

Branch: `p1/04-integrations`

- Bảng `integrations` (khóa API chỉ lưu băm), `webhook_deliveries` (trạng thái, số lần thử, lỗi) + GRANT.
- Giao webhook ký **HMAC-SHA256 có `timestamp`** (chống phát lại), **chặn SSRF** (từ chối IP nội bộ/loopback/metadata, chỉ https), giới hạn tần suất theo người dùng.
- Vercel Hobby chỉ có cron ngày: giao ngay trong request (`after()`), thử lại trong cron ngày; ghi rõ độ trễ ở UI. Nâng Pro (P2-10) là quyết định của Hoang khi cần giao đúng hạn.
- Deep link `/r?intent=` mở app đích với dữ liệu đã duyệt.
- Test: chữ ký sai, timestamp cũ, URL nội bộ, thử lại, thu hồi khóa.

## Phase 1.5 — Nối ChiaMoney (Duongrung360 hoãn)

Branch: `p1/05-noi-app`. **Đặc tả đầy đủ: `docs/P1-5-dac-ta-noi-app.md`** (Claude viết sau khi đọc hai repo, 2026-12-10).

- ChiaMoney: chuyển giao phía thiết bị (Web Share Target, hoặc sao chép rồi dán), dùng lối vào có sẵn của ChiaMoney. Không webhook, không sửa repo ChiaMoney.
- Duongrung360: hoãn tới khi app đó có API báo cáo hiện trường và liên kết tài khoản (Phase 3 của Duongrung360). Điều kiện ghi ở mục 4 của đặc tả.

## Phase 1.6 — Gửi Zalo, Calendar, mẫu nghề, người nói (P1-10, 11, 12)

Branch: `p1/06-tien-ich`

- Nút "Gửi qua Zalo" (mở bảng chia sẻ link P0.3a, chia sẻ qua Web Share hoặc sao chép link kèm hướng dẫn dán vào Zalo; chưa dùng API Zalo OA). Thêm việc có hạn vào lịch bằng file `.ics` (tạo phía trình duyệt theo RFC 5545) và liên kết mẫu Google Calendar (KHÔNG dùng OAuth Google Calendar để tránh xét duyệt scope nhạy cảm và giới hạn 100 người).
- Lưu tùy chỉnh mẫu nghề của người dùng.
- Nhãn "nhận dạng người nói chưa chắc" + gợi ý tách người (không tự gộp/tách).

## Phase 1.7 — Gói nghề (P1-06..09): cổng quyết định

**Không làm cả ba.** Sau khi có dữ liệu beta (ai dùng, nghề nào, chi phí thật mỗi buổi), Hoang chọn **một** nghề: du lịch (`itinerary_quote`), bác sĩ (`patient_instructions` + SOAP), luật sư (che PII), hoặc sale BĐS (`lead_card`). Claude viết đặc tả riêng cho nghề được chọn. Gói bác sĩ/luật sư dùng mô hình mạnh hơn và che PII nên cần duyệt pháp lý trước.

---

## 2. Tính năng còn thiếu Claude rà thêm (chưa nằm trong audit P1)

Xếp theo mức cần trước khi mời người ngoài đông:

| # | Việc | Vì sao | Gợi ý lúc nào |
| --- | --- | --- | --- |
| M1 | Xuất dữ liệu và xóa tài khoản tự phục vụ (xóa luôn file âm thanh trên R2) | Quyền người dùng, điều khoản/riêng tư sẽ hứa | Trước khi mời đông (đưa vào P1.0 hoặc phase riêng) |
| M2 | Thời hạn lưu âm thanh (tự xóa sau N ngày, người dùng chọn) | Chi phí R2 + rủi ro dữ liệu nhạy cảm | P1.1 trở đi |
| M3 | Tìm kiếm xuyên các buổi (tiêu đề, bản chữ) | Người dùng có hơn vài chục buổi sẽ cần ngay | Sau P1.2 |
| M4 | Hỏi đáp trên một buổi/nhiều buổi ("hôm qua anh A hứa gì?") | Giá trị cốt lõi của "knowledge copilot"; nền cho P2-09 | Sau M3 |
| M5 | Thông báo khi xử lý xong (push PWA hoặc email) | Buổi dài xử lý vài phút, người dùng rời app | Sau P1.2 |
| M6 | Thanh toán gói Pro (VietQR/payOS) và trang giá; hiện đang ẩn `/upgrade` | Cần trước khi thu tiền | Khi có người sẵn sàng trả |
| M7 | Theo dõi chi phí và cảnh báo (chi AI/ngày, lỗi/ngày) trên `/admin` | Trần 5 USD dễ bị vượt trong im lặng | P1.0 hoặc P1.1 |
| M8 | Sao lưu DB và kiểm thử khôi phục | Hiện dữ liệu thật đã nằm trên Supabase chung | Trước khi mời đông |
| M9 | Nhập file âm thanh có sẵn (ghi âm Zalo, file m4a) và nhận chia sẻ từ app khác (share target) | Người Việt hay gửi voice qua Zalo | P1.6 |
| M10 | Hướng dẫn lần đầu (onboarding 3 bước) | Người không rành công nghệ bỏ ở lần đầu | Sau khi có phản hồi beta |

Claude sẽ kiểm trong mã xem mục nào đã có một phần trước khi viết đặc tả; chưa có thì ghi `[MISSING]`.

## 3. Thứ tự đề xuất

P1.0 → (Hoang thử máy thật + mời nhóm nhỏ) → P1.1 → P1.2 → P1.3 → P1.4 → P1.5 → P1.6 → cổng chọn nghề 1.7. M1, M7, M8 chen vào trước khi mời đông; M3–M5 sau P1.2.

## 4. Prompt giao cho agent (Phase 1.0)

```
Đọc AGENTS.md, docs/P1-ke-hoach.md (mục 0 tham chiếu docs/P0-ke-hoach-v2.md) và docs/P0_COMPLETION_REPORT.md.
Làm DUY NHẤT Phase 1.0 trong docs/P1-ke-hoach.md, nhánh p1/00-va-no-p0, PR nháp sau lần push đầu.
Chia 4 bước commit; sau mỗi bước chạy cổng (lint, typecheck, i18n:check, db:test, build, e2e).
Không áp migration lên prod; migration mới phải có GRANT cho noteim_app.
Mục nào không kiểm được ghi dưới tiêu đề CHƯA kiểm, không bịa kết quả.
Cuối phase: tạo docs/P1_COMPLETION_REPORT.md (mẫu như P0), thêm mục vào docs/LOG.md, rồi DỪNG chờ duyệt.
```

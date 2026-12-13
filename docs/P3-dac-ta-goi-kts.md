# Đặc tả P3 — Gói KTS (kiến trúc sư và nhà thầu nhỏ)

> Claude viết ngày 2026-12-13. Bước 0 của chuỗi P3: **chỉ tài liệu**, chưa code.
> Đầu vào bắt buộc: `HOP-DONG-LIEN-APP-v0.1.md` do chủ dự án đính kèm, đã đưa nguyên
> văn vào `docs/contracts/lien-app-v0.1.md` — coi là nguồn quyết định về dữ liệu đi
> giữa ba app (Noteim · Archi-Flow · Xaydung360). Đặc tả này không sửa hợp đồng;
> chỗ nào thấy mâu thuẫn thì ghi vào "Câu hỏi mở" và mục "Mâu thuẫn hợp đồng ↔ code".

## 0. Trạng thái nền

- main có: P0, P1 1.0–1.13, Gói bác sĩ (#124), Gói luật sư (#125), C1-09. Migration `0017`, `0018` đã áp prod. PR #126 (đặc tả sinh viên) đang chờ cập nhật, không phụ thuộc PR này.
- Khuôn đã chứng minh hai lần: **1 lượt AI → đầu ra có cấu trúc → validator xác định → xuất Word/Zalo → 3 buổi mẫu → trang giới thiệu → e2e phone + desktop**. Gói KTS lặp lại khuôn này.
- **Trần chi phí 5 USD là TỔNG cho tất cả khóa** (khuôn `lib/data/server/ai-usage.ts`: trần tổng, cảnh báo `ADMIN_DAILY_COST_WARN_USD` 0,50/ngày và `ADMIN_MONTHLY_COST_WARN_USD` 3,50/30 ngày) — **không phải theo người dùng**. Đợt thử chỉ mời riêng vài KTS.
- Ràng buộc giữ nguyên: Soniox chỉ tự động tách người nói, không tham số số người; từ điển gửi qua ngữ cảnh Soniox trần 8.000 ký tự (khuôn luật sư).

## 1. Đối tượng và nghiệp vụ

- **Đối tượng**: văn phòng kiến trúc sư (studio nhỏ) và nhà thầu xây dựng nhỏ. Một studio = một workspace đã có sẵn.
- **Luồng nghiệp vụ**:
  1. Buổi tư vấn/khảo sát với chủ đầu tư và gia đình — ghi âm cả nhà trong app.
  2. Noteim ra **Hồ sơ nhu cầu nháp** (`needs_profile`) do AI trích, KTS xem lại và sửa từng mục.
  3. Gửi sang Archi-Flow điền sẵn khảo sát → khách xác nhận qua cổng khảo sát hiện có của Archi-Flow (điểm xác nhận duy nhất cho studio dùng Archi-Flow — hợp đồng mục 5).
  4. Bàn giao nội bộ: giám đốc gán KTS phụ trách; KTS mở app thấy hồ sơ kèm câu khách nói + nghe lại.
  5. Thi công: mỗi lần khách đổi ý → ứng viên thay đổi `ChangeCandidate` gửi sang Xaydung360 (thẻ chính thức bên đó quản).
- **Thí điểm bằng chính dự án của chủ dự án**: mời riêng vài studio quen biết (beta allowlist khuôn bác sĩ/lawyer), buổi thật với khách thật **chỉ khi có đồng ý ghi âm của khách** lưu trong app; không mở đăng ký đại trà, không marketing trong đợt thử.
- Quyết định: gate đợt thử bằng allowlist theo email, khuôn `isDoctorBetaEligible` đã có.
- Câu hỏi mở: số studio đợt thử (đề xuất 3–5); tất cả đã dùng Archi-Flow hay có studio ngoài (quyết định có cần trang xác nhận riêng sớm không — mục 7).

## 2. Chế độ "Buổi khách hàng KTS" và đồng ý ghi âm

- Khuôn **Gói luật sư**: màn đồng ý trước khi ghi có lời đọc mẫu cho khách, mốc `client_consent_at`; tiêu đề trung tính "Buổi làm việc lúc {time}"; âm thanh mặc định giữ ngắn, chỉnh được; **loại khỏi MCP** (cả công cụ); **cấm link chia sẻ công khai** (`legal_data_not_shareable`); `/privacy` + `/terms` có mục riêng.
- **Cờ nhạy cảm — đề xuất gộp theo mô hình "mức nhạy cảm chung"** (KHÔNG thêm cờ thứ ba kiểu sao chép):
  - Hiện có 2 cờ boolean riêng: `sessions.is_health_data` (bác sĩ, #124) và `sessions.is_privileged` (luật sư, #125). Thêm cờ `is_client_data` sẽ là lần sao chép thứ ba — tránh.
  - Phương án đề xuất: **ADD COLUMN `sessions.sensitivity` text NOT NULL DEFAULT 'normal'** (luật migration chỉ ADD COLUMN có DEFAULT), giá trị `'normal' | 'medical' | 'privileged' | 'client'`. Hai cờ cũ giữ nguyên trong thời gian chuyển tiếp, ánh xạ khi đọc: `is_health_data = true` → `'medical'`, `is_privileged = true` → `'privileged'`; ghi mới dùng cột mới. Khi luật sư duyệt xong mới gỡ cờ cũ (PR riêng, không làm trong P3).
  - Luật ẩn theo mức: `'client'` = luật của buổi luật sư (ẩn MCP, cấm share, retention ngắn mặc định); `'medical'` và `'privileged'` giữ nguyên; `'normal'` (họp, sinh viên) không ẩn.
- Quyết định: một cột `sensitivity` thay cờ thứ ba; migration nằm ở P3-01, phải hỏi duyệt.
- Câu hỏi mở: duyệt phương án `sensitivity` chung, hay chủ dự án muốn giữ lối cờ riêng cho nhanh hơn (đổi lại là 3 cờ rời rạc phải nhớ đồng bộ).

## 3. Đầu ra `needs_profile` từ MỘT lượt AI

- Kind mới `needs_profile` trong `session_outputs` (cột `kind` là text → **không migration**), cache theo `(session_id, kind, input_hash, version)` như cũ.
- **Khớp đúng `NeedsProfile v1` của hợp đồng (mục 4)**, một lượt Gemini JSON mode:
  - `members`: elders / adults / kidsUnder10 / kidsOver10 / helper / workFromHome / pets — số nguyên, không chắc thì null.
  - `member_roles`: label (tên gọi), relation, `decision_role` (quyết / góp ý) — trích từ câu nói kiểu "mẹ quyết", "anh chỉ góp ý"; không rõ thì "cần xác nhận".
  - `daily`: wake / cook / dish / nightWake — **chỉ dùng đúng giá trị liệt kê** Archi-Flow (`h5|h530|h630|after7`, `rarely|1|2|3`, `fried|steamed|rarelyCook`, `elders|kids|none`), không khớp thì null.
  - `priorities`: tối đa 5, **giữ thứ tự khách nói**.
  - `spaces`: theo khóa không gian của Archi-Flow.
  - `budget`: `total_vnd` + `category_hints_vnd` theo 8 khóa `BUDGET_KEYS` — **KHÔNG tự chia 100 điểm** (việc đó là bước xác nhận khách bên Archi-Flow); `cut_first` theo giá trị liệt kê.
  - `notes.not_accept` / `notes.current_home`: nguyên văn khách nói.
  - `site.stated_facts` + `site.needs_verification`: điều khách NÓI về lô đất (diện tích, hướng, sổ đỏ, quy hoạch) và danh sách cần kiểm tra — **cấm viết "đã kiểm tra pháp lý"** ở bất kỳ đâu.
  - `conflicts`: mâu thuẫn giữa các thành viên — **chỉ ghi lập trường** (ai muốn gì, kèm câu nói), không phán đúng sai.
  - `field_status` + `evidence_index`: đúng cấu trúc hợp đồng (mục 4, 6 dưới đây).

## 4. Validator xác định

- **Khóa liệt kê Archi-Flow là nguồn sự thật**: 12 khóa ưu tiên (`PRIORITY_KEYS`), 8 khóa ngân sách (`BUDGET_KEYS`), 6 khóa không gian (`SPACE_KEYS`), các giá trị `daily` — chép từ `src/lib/brief-rules.ts` của Archi-Flow thành bảng khóa có ghi chú nguồn, kèm **test hợp đồng** đối chiếu (khuôn test đối chiếu P1.5 với ChiaMoney). Giá trị ngoài bảng → null + chip "cần xác nhận", không đoán.
- **Số tiền**: chỉ có giá trị khi tìm thấy trong bản chép qua `lib/vi/money.ts` (đã đọc được "bốn tỷ rưỡi" kiểu Việt); không có thì null + "cần xác nhận".
- **Evidence**: mọi trường có giá trị phải có mục trong `evidence_index` — câu nói ≤200 ký tự + mốc giây + người nói; **trừ khi KTS nhập tay** (khi đó `field_status` = `architect_edited`, không cần evidence).
- Nút **"Nghe lại đoạn này"** cho mọi ý, seek đúng mốc giây (khuôn luật sư).
- Quyết định: validator thuần, có unit test, khuôn `lib/outputs/recipient-validator.ts` / legal-validator.

## 5. Phát hiện mâu thuẫn, vai trò thành viên; nhiều người nói; buổi dài

- Mâu thuẫn phát hiện từ tách người nói hiện có + lời nhắc AI so sánh lập trường giữa các thành viên (khuôn P1.13 "lời hứa đúng người").
- **Bữa cơm nhiều người nói chồng**: người dùng tự đặt tên người nói và gộp đoạn (C1-09 + `lib/transcript/merge.ts` đã có); cờ `speaker_reliability: "low"` của P1.13 cảnh báo khi bất ổn — hồ sơ vẫn trích nhưng evidence gắn "không rõ ai nói" khi không đặt tên (hợp đồng cần cho phép `speaker` null — xem "Mâu thuẫn" mục cuối).
- **Buổi 2–3 tiếng**: map-reduce như đặc tả sinh viên mục 2.4 — chia đoạn ~12k ký tự theo mốc giây, trích thô từng đoạn, một lượt gộp cuối thành `needs_profile` thống nhất; chống lặp bằng `input_hash`.
- Quyết định: khuyến nghị trong /help — ghi chính phần bàn bạc (ít người, yên tĩnh), phần đi đất để ghi riêng.

## 6. KTS xem lại và sửa từng mục trước khi gửi

- Trạng thái từng trường `ai_extracted` / `architect_edited` (khuôn `field_status` hợp đồng); khi KTS sửa một trường, trạng thái chuyển và evidence không bắt buộc nữa (nhưng vẫn giữ evidence cũ để tra cứu).
- **Nhãn "đã kiểm tra" do máy chủ quản**: bấm xác nhận toàn hồ sơ → máy chủ lưu thời điểm; **sửa bất kỳ trường nào là mất nhãn**, phải bấm lại (khuôn "Đã kiểm tra" biên bản luật sư). Không cho client tự đặt.
- Sửa từng mục: sheet sửa từng trường với ô nhập tự quản giá trị + composition guard (khuôn SearchField #98, giữ Telex không xoá trộn).
- Quyết định: `field_status` và nhãn "đã kiểm tra" lưu trong data JSONB + một mốc thời gian — không cần cột mới.

## 7. Bàn giao sang Archi-Flow

- Nút **"Gửi sang Archi-Flow"**: webhook HMAC khuôn P1.4 (`webhook-delivery.ts`, `integration-crypto.ts`, chống SSRF `ssrf.ts`), **khóa API riêng từng studio** (khớp quyết định mục 9 hợp đồng; khóa lưu mã hóa `INTEGRATION_ENC_KEY`).
- Payload đúng `NeedsProfile v1`, **không audio, không bản chép đầy đủ; chỉ trích dẫn ngắn ≤200 ký tự** làm bằng chứng.
- **Idempotency**: khóa `(source.app, source.session_id, version, content_hash)` — gửi lại cùng nội dung không tạo bản mới; Noteim lưu `content_hash` đã gửi.
- **Xử lý lỗi**: bên nhận trả mã `{code, params}` (khuôn "AI/thuật toán trả mã, UI dịch"); Noteim hiện thông báo theo mã + **gửi lại thủ công** với đếm số lần; quá giới hạn → chip "Gửi lỗi — kiểm tra khóa studio" và hướng dẫn.
- **Trạng thái hiển thị**: "Đã gửi" (bên nhận 200) là trạng thái Noteim biết chắc trong đợt này. **"Khách đã xác nhận" nhận ngược từ Archi-Flow là việc sau, chỉ mô tả**: either callback (Archi-Flow gọi webhook Noteim ký HMAC) hoặc Noteim chủ động hỏi theo lịch — quyết định khi Archi-Flow xong endpoint, không thiết kế chi tiết ở đây.
- **KHÔNG làm trang xác nhận khách ở Noteim đợt này** — hợp đồng mục 5: khách xác nhận qua cổng khảo sát hiện có của Archi-Flow (điểm xác nhận duy nhất, có `validateAnswers` + ký băm đã chạy production).
- **Studio không dùng Archi-Flow** (chỉ ghi một đoạn, hạng mục sau): Noteim làm trang xác nhận riêng — liên kết có hạn dùng, mã xác thực, chỉ chứa các mục nhu cầu, không có bản chép, cùng cấu trúc `field_status`; khớp khuôn link chia sẻ P0.3a. Làm khi có studio thật cần.
- Audit `audit_log` ghi hành động gửi (studio id, số trường, trạng thái) — không ghi nội dung.

## 8. Sổ đổi ý (`change_candidates`)

- So sánh buổi sau với hồ sơ nhu cầu đã xác nhận gần nhất (cùng project_ref) → ứng viên thay đổi theo **`ChangeCandidate v1`** hợp đồng mục 6: `target`, `proposed_diff {before, after}`, `cost_delta_vnd`, `days_delta`, `i18n_summary` (vi), `requested_by`, `evidence`, `stage: design|construction`.
- **Số tiền và tiến độ chỉ có khi người nói nêu ra**; không thì null (validator khuôn mục 4).
- **Noteim chỉ gửi trạng thái `candidate`**; thẻ chính thức (`pending/tech_approved/locked/rejected` + chữ ký `approvals`) thuộc Archi-Flow (thiết kế) hoặc Xaydung360 (thi công) — hợp đồng nguyên tắc 5 và mục 6: không để hai nơi cùng giữ một thẻ chính thức. Noteim không hiển thị trạng thái chính thức, chỉ ghi "đã gửi ứng viên, chờ bên nhận quyết".
- Lưu trữ đề xuất: kind mới `change_candidates` trong `session_outputs` của buổi sau (không migration); diff do AI đề xuất nhưng **mọi ứng viên có evidence câu khách nói + nút nghe lại**; KTS có thể loại ứng viên sai trước khi gửi (loại là trạng thái cục bộ, không gửi).
- Quyết định: ranh giới rõ — Noteim = tai nghe và sổ nháp; thẻ chính thức là của app chủ.

## 9. Khảo sát đi quanh đất gắn tọa độ — GIAI ĐOẠN SAU

- **Hiện trạng kiểm chứng trong code**: app chỉ lưu **MỘT điểm vị trí cho cả buổi** (`sessions.geo_lat` / `sessions.geo_lng`, doublePrecision — P1.1), không lưu vị trí theo từng đoạn nói.
- Phương án sau (chỉ mô tả): gắn vị trí theo đoạn — cột trong `speaker_spans` hoặc bảng mới `segment_geo` (bảng mới phải hỏi trước); UI bản đồ mini cạnh ghi chú; rủi ro: pin điện thoại khi đi đất 30–60 phút, GPS trong nhà lệch nhiều, chi phí lưu trữ tăng nhẹ.
- **KHÔNG hứa trong đợt này.** Trong đợt đầu, điểm vị trí cả buổi (P1.1) vẫn hiển thị như hiện có.

## 10. Phân quyền theo vai trò

- Tái dùng `workspace_members` role `owner/admin/member/assistant` đã có:
  - **Giám đốc** = owner/admin: bảng hồ sơ studio theo bước (nháp / đã gửi / chờ khách / đã xác nhận bên Archi-Flow), ai phụ trách, cái nào chờ khách trả lời.
  - **KTS** = member: xem đầy đủ buổi được giao, sửa hồ sơ, gửi Archi-Flow.
  - **Thợ** = assistant: đợt đầu **không cho vào Noteim**; phần việc chia bằng link/Zalo sau (mục 7 khuôn chia sẻ). Tránh mở mặt phân quyền chi tiết khi chưa có nhu cầu thật.
- Cần thêm (liệt kê, quyết định khi code): gán KTS phụ trách cho buổi/hồ sơ — đề xuất trong JSONB hồ sơ hoặc ADD COLUMN `assigned_member` DEFAULT NULL; lọc danh sách theo người phụ trách; hiển thị "ai gửi" trên mỗi lần gửi Archi-Flow.
- Câu hỏi mở: duyệt việc thợ không vào app trong đợt thử.

## 11. Đầu ra Word và thư gửi khách

- **Word**: hồ sơ nhu cầu đầy đủ — từng mục kèm evidence (câu nói + mốc), `needs_verification`, mâu thuẫn, trạng thái trường; dòng **"Bản nháp do AI soạn từ bản ghi âm, hãy đối chiếu với khách"**; khuôn `export.ts` đã có (ảnh + đầu ra luật sư).
- **Thư tóm tắt gửi khách qua Zalo dạng văn bản thuần**: mở đầu "Chúng tôi hiểu đúng chưa?", các mục chính gọn, danh sách cần khách bổ sung, dòng bản nháp; **không audio, không bản chép** trong mọi trường hợp; khuôn thư khách luật sư (`legal-share.ts`).
- Đợt này thư kèm **link khảo sát Archi-Flow** nếu lần gửi có trả về (lưu từ phản hồi webhook, nếu có) — không có link thì chỉ gửi nội dung tóm tắt và KTS tự gửi link khảo sát.
- Quyết định: thư là văn bản thuần, không PDF; mọi bản xuất có dòng bản nháp.

## 12. Bộ từ điển ngành

- Cơ chế như từ điển pháp lý: catalog gốc `lib/vi/kts-terms.ts` (khuôn `legal-terms.ts`), từ riêng studio thêm vào prefs jsonb (khuôn `lawyer_prefs`), ghép vào **ngữ cảnh Soniox trần 8.000 ký tự** — vượt trần thì ưu tiên từ riêng rồi cắt catalog, không bao giờ vượt 8.000; **≤200 từ riêng**.
- Bộ đợt đầu đề xuất (~300–400 từ gốc):
  - **Vật liệu**: bê tông cốt thép, gạch block, gạch ống, thạch cao, nhôm kính, gỗ công nghiệp, đá nhân tạo, sơn nước, ngói…
  - **Hạng mục**: móng, khung cột, xây tô, trần vách, điện nước, hoàn thiện, mái, sân vườn, nội thất…
  - **Nghiệp vụ/lô đất**: sổ đỏ, quy hoạch 1/500, giấy phép xây dựng, hiện trạng, cống ngầm, lộ giới, khoảng lùi, nghiệm thu, dự toán, báo giá…
  - **Đơn vị và số**: m², md, "mét dài", "tỷ", "trệu" — đã có `lib/vi/money.ts` cho tiền.
- Câu hỏi mở: duyệt bộ trên và số từ; có cần nhóm "tên nhà thầu/vật liệu thương hiệu" riêng không (tên riêng dễ trùng người, phải xếp sau thuật ngữ chung).

## 13. Demo: 3 buổi mẫu và trang giới thiệu

- 3 buổi mẫu **tên bịa rõ ràng** (khuôn `s-sample-*`, nhập qua `/api/data/samples` khuôn `lawyer_demo` → thêm `kts_demo`):
  1. **Nhà phố đa thế hệ**: ông bà + bố mẹ + trẻ nhỏ + thú cưng — bữa ăn nhiều người, một người quyết, người khác góp ý; đủ khóa `members`, `daily`, `priorities`.
  2. **Bất đồng bếp**: vợ muốn bếp mở, chồng trung lập, mẹ muốn bếp kín — mục tiêu cho `conflicts` có 2 lập trường kèm câu nói; ngân sách nói miệng "bốn tỷ rưỡi".
  3. **Đổi ý giữa thi công**: thêm một phòng ngủ, ngân sách tăng — mục tiêu cho sổ đổi ý `ChangeCandidate` có `cost_delta` vì người nói nêu số.
- Trang giới thiệu `/kts-intro` (khuôn `/legal-intro`): **giúp gì** — trích nhu cầu khách kèm câu nói, phát hiện mâu thuẫn, gửi Archi-Flow, sổ đổi ý nháp; **KHÔNG làm gì** — không kiểm tra pháp lý lô đất, không quyết thay khách, không thẻ thay đổi chính thức, không chia sẻ bản ghi âm.

## 14. Chi phí [ƯỚC TÍNH từ giá niêm yết, chưa đo thật]

| Khoản | Con số |
|---|---|
| Soniox | ~0,106 USD/giờ |
| Buổi 1 giờ — 1 lượt `needs_profile` (vào ~20–25k token, ra ~4–5k token JSON) | Gemini ~0,02–0,04 USD → **tổng ~0,13–0,15 USD/buổi** |
| Buổi 2–3 giờ map-reduce (2–3 lượt trích thô + 1 lượt gộp) | Gemini ~0,05–0,08 + Soniox ~0,21–0,32 → **tổng ~0,26–0,40 USD/buổi** |
| Sổ đổi ý (lượt so sánh nhỏ hơn) | ~0,01–0,03 USD/buổi |
| **Trần tổng** | **5 USD cho tất cả khóa** — đợt thử vài KTS mời riêng: 5 USD ≈ khoảng 15–30 buổi 1 giờ tổng; cảnh báo theo khuôn /admin P1.0 (0,50/ngày, 3,50/30 ngày) |
| Biến môi trường mới | KHÔNG thêm ở P3-01/P3-02; P3-03 cần khóa Archi-Flow thì phải duyệt riêng |

## 15. Pháp lý

- `/privacy`, `/terms` thêm mục dữ liệu khách studio (ghi âm tư vấn, hồ sơ nhu cầu, gửi sang app khác), gắn **`[CẦN LUẬT SƯ DUYỆT]`**, không tuyên bố tuân thủ (khuôn Gói luật sư).
- **Không dùng cụm "bằng chứng pháp lý"** ở bất kỳ UI/doc/thư nào — chỉ **"bản ghi xác nhận nội bộ"**. Hợp đồng dùng từ "bằng chứng" cho evidence — trong app Noteim ghi là "câu khách nói (bản ghi xác nhận nội bộ)".
- Xóa dữ liệu khi khách yêu cầu: xóa cả bên gửi và bên nhận (hợp đồng mục 7) — liệt kê vào điều khoản; Noteim có sẵn lối xóa tài khoản R2 (P1.0), cần ghi rõ nghĩa vụ bên nhận.
- Đồng ý ghi âm của khách là điều kiện dùng dữ liệu khách thật; demo chỉ dùng tên bịa.

## 16. Lộ trình triển khai

Mỗi bước một PR nháp, mỗi PR: lint + typecheck + i18n:check + db:test + build sạch, e2e phone + desktop, `docs/LOG.md` mới. Nhật ký chỉ ghi id/kind/độ trễ/mã lỗi — không ghi nội dung khách.

| Bước | Việc | Tái dùng | Migration dự kiến | Rủi ro chính |
|---|---|---|---|---|
| P3-01 | Chế độ "Buổi khách hàng KTS" + đồng ý + `needs_profile` (1 lượt AI) + validator + từ điển ngành + 3 buổi mẫu + `/kts-intro` + e2e | Khuôn bundle luật sư, `money.ts`, P1.13 merge/stability, session_outputs | ADD COLUMN `sessions.sensitivity` text DEFAULT 'normal' (hỏi duyệt trước) | Khớp đúng khóa liệt kê Archi-Flow; buổi dài map-reduce; nhiều người nói chồng |
| P3-02 | KTS xem lại/sửa từng trường + `field_status` + nhãn "đã kiểm tra" máy chủ quản + Word + thư Zalo | Sheet sửa C1-09, export.ts, legal-share | Không | Sửa mất nhãn phải hiện rõ; Telex trong ô sửa |
| P3-03 | Gửi sang Archi-Flow: webhook HMAC + idempotency + trạng thái "đã gửi" + gửi lại | P1.4 webhook, INTEGRATION_ENC_KEY, audit | Không (khóa studio lưu ở integrations hiện có) | **Chỉ làm khi Archi-Flow xong Pha 2c–2e + endpoint `POST /api/import/needs`** (hợp đồng mục 8); biến môi trường mới phải duyệt |
| P3-04 | Sổ đổi ý `change_candidates` + diff với hồ sơ đã xác nhận | session_outputs, money.ts, "Nghe lại đoạn này" | Không (kind text) | Đổi ý không nêu số tiền → null; trùng thẻ chính thức nếu gửi nhầm giai đoạn |

Tiêu chí nghiệm thu chung: giá trị không khớp khóa liệt kê thì null; số tiền không có trong bản chép thì null; mọi trường AI trích có evidence; cụm "đã kiểm tra pháp lý" và "bằng chứng pháp lý" không xuất hiện; dòng bản nháp luôn hiện; `GEMINI_FAKE=1` chặn production như cũ; buổi bác sĩ/luật sư vẫn ẩn khỏi MCP, buổi `'client'` cũng vậy.

## Mâu thuẫn hợp đồng ↔ code Noteim (đã kiểm chứng, không tự sửa hợp đồng)

1. **Vị trí thư mục hợp đồng**: hợp đồng mục 7 ghi JSON Schema đặt trong `contracts/` (gốc repo) và mục 9 hỏi nơi đặt; P3-0 yêu cầu bản sao tại `docs/contracts/lien-app-v0.1.md`. Đề xuất chốt **`docs/contracts/`** cho cả tài liệu và JSON Schema sau này, sửa lại một chữ trong hợp đồng v0.1 → v0.1.1 khi duyệt.
2. **`evidence_index.speaker` có thể null**: hợp đồng yêu cầu người nói trong evidence, nhưng người nói Noteim do người dùng tự đặt tên — có thể chưa đặt (khuôn "không rõ ai nói" P1.13). Đề xuất schema cho phép `speaker: null` kèm trường `speaker_named: false`. Ghi câu hỏi cho chủ dự án, không sửa hợp đồng trong PR này.
3. **Trần chi phí 5 USD**: PR #126 (đặc tả sinh viên) mục 9.1 đang ghi "Trần tổng theo người dùng" — sai so với khuôn thật (`ai-usage.ts`: trần tổng cho tất cả khóa). Cần sửa một dòng trong PR #126 khi cập nhật (không sửa trong PR này).

## Việc chủ dự án quyết trước khi code

1. Phương án `sensitivity` chung thay cờ thứ ba (mục 2) — duyệt hay giữ lối cờ riêng?
2. Số studio đợt thử và có studio ngoài Archi-Flow không (mục 1, 7)?
3. `evidence_index.speaker` cho phép null (mục 5, Mâu thuẫn 2) — duyệt để đề xuất sửa hợp đồng?
4. Vị trí thư mục hợp đồng `docs/contracts/` (Mâu thuẫn 1) — chốt?
5. Thợ không vào app trong đợt thử (mục 10) — duyệt?
6. Bộ từ điển đợt đầu (~300–400 từ, mục 12) — duyệt bộ và số từ?

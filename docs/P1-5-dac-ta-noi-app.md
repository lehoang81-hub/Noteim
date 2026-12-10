# Đặc tả Phase 1.5 — Nối Noteim với ChiaMoney và Duongrung360

> Claude viết ngày 2026-12-10 sau khi đọc repo `lehoang81-hub/chiamoney` (main `4275356`) và `lehoang81-hub/Duongrung360` (main `25c7311`).
> Thay thế mô tả ngắn của Phase 1.5 trong `docs/P1-ke-hoach.md`.

## 1. Kết luận sau khi đọc hai repo

### ChiaMoney: nối được ngay, KHÔNG dùng webhook

- ChiaMoney nhận diện người dùng bằng **cookie thiết bị** (Google chỉ là tùy chọn). Noteim không có cách nào biết tài khoản Noteim ứng với chuyến nào, thành viên nào bên ChiaMoney. Một webhook máy chủ-tới-máy chủ phải có bước liên kết tài khoản và chọn chuyến, rất nặng và tạo thêm rủi ro.
- ChiaMoney **đã có sẵn** lối vào cho Noteim (P19.E2):
  - PWA Web Share Target: `POST /share-target`. Service worker lưu văn bản vào IndexedDB trên máy, rồi chuyển sang trang `/share-target`. Người dùng chọn chuyến, và màn "Dán ghi chú" mở sẵn (`/trip/<id>?paste=1`). Văn bản **không bao giờ lên máy chủ ChiaMoney**.
  - Khi mở `/share-target` mà không có gì được chia sẻ, trang vẫn cho chọn chuyến rồi mở màn "Dán ghi chú" để **dán tay**. Đây là đường dự phòng cho iPhone, vì iOS không hỗ trợ Web Share Target.
  - Bộ tách dòng tiếng Việt (`lib/paste-parse.ts`, không dùng AI) chạy với định dạng một dòng mỗi khoản: `12/12 ăn phở 150.000 Tuấn trả`. Nó hiểu ngày `dd/mm`, `hôm qua`, `hôm nay`, số tiền có dấu chấm nghìn (`180.000`), `k`, `tr`, `nghìn`, và mẫu `<tên> trả/ứng/chi`. Nó tự che số điện thoại và số tài khoản (từ 9 chữ số trở lên). Giới hạn: 40 dòng, 4000 ký tự.
  - Người dùng **luôn xem lại và xác nhận** từng khoản nháp bên ChiaMoney trước khi lưu. Trường nào chưa chắc, ChiaMoney tự đánh dấu cần xem lại.
- Kết luận: Phase 1.5 phía ChiaMoney chỉ làm **trong Noteim**, không sửa ChiaMoney, không cần khóa hay webhook.

### Duongrung360: CHƯA nối được, hoãn

- Điểm ghim (`Poi`) chỉ ban quản lý hoặc kiểm lâm tạo. Người dùng thường không tạo được.
- Bảng báo cáo hiện trường (`FieldReport`) đã có nhưng **chưa có API nhận báo cáo** từ người dân. Crowdsourcing và Partner API (`/api/partner/v1/*`) đều là `[TODO]` ở Phase 3 của Duongrung360.
- Tài khoản Duongrung360 tách riêng (đăng ký bằng mật khẩu, theo khu `tenant`). Chưa có cách gắn một người dùng Noteim với một tài khoản Duongrung360.
- Kết luận: **không làm phía Duongrung360 trong P1.5**. Noteim vẫn cho người dùng tự sao chép và mở bản đồ với ý định `poi`/`incident` (đã có từ P1.4: `/r?intent=` và nút Mở bản đồ). Mục 4 ghi điều kiện để nối sau.

## 2. Phạm vi P1.5 (chỉ trong repo Noteim)

### 2.1. Nút "Gửi sang ChiaMoney" trên thẻ ý định `expense` đã xác nhận

- Chỉ hiện khi đặt biến `NEXT_PUBLIC_CHIAMONEY_URL` (ví dụ `https://chiamoney.vercel.app`). Thiếu biến thì ẩn hoàn toàn, không có nút chết.
- Chỉ áp cho ý định `type = expense` và `status = confirmed`.
- Khi bấm:
  1. Noteim dựng **một dòng văn bản** theo mục 2.2.
  2. Nếu `navigator.share` có và `navigator.canShare({ text })` trả `true`, gọi `navigator.share({ text })`. Trên Android có cài PWA ChiaMoney, người dùng chọn ChiaMoney trong bảng chia sẻ.
  3. Nếu không chia sẻ được (iPhone, máy tính), hoặc người dùng hủy: sao chép dòng vào bộ nhớ tạm, hiện hướng dẫn ngắn ("Đã sao chép. Mở ChiaMoney, chọn chuyến, rồi dán vào ô Dán ghi chú."), kèm nút **"Mở ChiaMoney"** dẫn tới `${NEXT_PUBLIC_CHIAMONEY_URL}/share-target` (`target="_blank" rel="noopener noreferrer"`).
- **Không** đưa văn bản lên URL (không query, không hash). **Không** gọi máy chủ ChiaMoney. **Không** dùng webhook P1.4 cho ChiaMoney.
- Nút "Gửi nhiều": trong danh sách ý định của một buổi, cho chọn nhiều thẻ `expense` đã xác nhận để gửi một lần, mỗi khoản một dòng, tối đa 40 dòng và 4000 ký tự. Vượt giới hạn thì báo rõ, không cắt ngầm.
- Ghi `audit_log` hành động `intent_handoff` với meta `{ target: "chiamoney", count, method: "share" | "copy" }`, **không** ghi nội dung dòng.

### 2.2. Định dạng dòng gửi ChiaMoney (hàm thuần, có test)

`formatChiaMoneyLine(data: ExpenseIntentData, opts: { tz: "Asia/Ho_Chi_Minh" }): { line: string; warnings: string[] }`

Thứ tự ghép, bỏ phần nào là `null` hoặc rỗng:

1. **Ngày:** `date` (ISO) → `dd/mm` theo giờ Việt Nam. Không có ngày thì bỏ (ChiaMoney mặc định hôm nay và đánh dấu cần xem lại).
2. **Nội dung:** `note`, rồi đến `category` nếu `note` rỗng. Rút gọn còn 60 ký tự. Bỏ xuống dòng, tab và ký tự `|`. Che số có từ 9 chữ số trở lên (giống ChiaMoney).
3. **Số tiền:**
   - `currency = VND`: số nguyên có dấu chấm nghìn, ví dụ `850.000`.
   - Tiền khác: `<số> <MÃ>`, ví dụ `25 USD`. Thêm cảnh báo "ChiaMoney sẽ hỏi lại tỷ giá".
   - `amount = null`: KHÔNG cho gửi; thẻ phải được xác nhận số tiền trước. Nút gửi bị vô hiệu và có giải thích.
4. **Người trả:** `<payer> trả` nếu có. Không có thì bỏ (ChiaMoney sẽ hỏi).
5. **Người cùng chia:** KHÔNG ghép. Mẫu `cho X` bên ChiaMoney có nghĩa là "trả hộ X", dễ chia sai. Để ChiaMoney mặc định cả nhóm và người dùng chỉnh bên đó. Nếu `participants` có dữ liệu, thêm cảnh báo "Chọn người cùng chia trong ChiaMoney".

Ví dụ:

- `{date: 2026-12-09, note: "Ăn lẩu", amount_vnd: 850000, payer: "Nam"}` → `09/12 Ăn lẩu 850.000 Nam trả`
- `{date: null, note: null, category: "taxi", amount_vnd: 120000, payer: null}` → `taxi 120.000`

Test bắt buộc: ít nhất 15 ca, gồm tiếng Việt có dấu, tên hai chữ ("Lan Anh"), tiền ngoại tệ, ghi chú chứa số điện thoại (phải bị che), ghi chú chứa `|` và xuống dòng, vượt 4000 ký tự khi gửi nhiều. Thêm một test **đối chiếu**: sao chép 10 ca mẫu cùng chuỗi kỳ vọng vào `tests/fixtures/chiamoney-lines.txt`, kèm ghi chú nguồn (`chiamoney/tests/fixtures/paste-notes.vi.txt`), để lần sau đổi định dạng thì phát hiện ngay.

### 2.3. Thẻ `poi` và `incident`

- Giữ nguyên như P1.4 (sao chép JSON, `/r?intent=`, gửi webhook tới tích hợp người dùng tự cấu hình).
- Thêm nút **"Sao chép dạng văn bản"**: một đoạn ngắn dễ đọc, ví dụ `Điểm: Bến tàu Gia Luận — ghi chú… — 20.80123, 107.01234` (tọa độ chỉ khi `use_session_geo` đã được người dùng xác nhận và buổi có vị trí). Dùng để dán vào Zalo hoặc gửi cho ban quản lý.
- **Không** có nút "Gửi sang Duongrung360" trong phase này.

## 3. Không làm trong P1.5

- Không sửa repo ChiaMoney. Không sửa repo Duongrung360.
- Không thêm bảng hay migration (trừ khi agent chứng minh là cần, và phải hỏi trước).
- Không đưa nội dung ý định vào URL, log máy chủ hay audit_log.

## 4. Điều kiện để nối Duongrung360 (ghi lại cho sau này)

Chỉ làm khi Duongrung360 xong Phase 3 với:

1. API nhận báo cáo hiện trường từ người dân (`FieldReport` với `status = pending`, ban quản lý duyệt), có giới hạn tần suất.
2. Cách liên kết tài khoản: người dùng Duongrung360 tạo **mã kết nối** (token có hạn, theo từng `tenant`) và dán vào Noteim. Noteim lưu token đã mã hóa bằng `INTEGRATION_ENC_KEY`, như bí mật webhook P1.4.
3. Endpoint nhận ký HMAC theo đúng `docs/WEBHOOK.md` của Noteim (timestamp ±5 phút, chống trùng bằng `X-Noteim-Delivery-Id`).
4. Báo cáo từ Noteim **luôn vào trạng thái chờ duyệt** và `visibility = ranger`. Không bao giờ hiện công khai trước khi ban quản lý duyệt. Duongrung360 tự kiểm tọa độ có nằm trong khu và không thuộc vùng nhạy cảm (sinh cảnh Voọc Cát Bà).
5. Ánh xạ: `incident` → `FieldReport` (`summary` → `payload.summary`, `severity` low/medium/high → low/normal/high, tọa độ lấy từ buổi nếu người dùng xác nhận). `poi` → **đề xuất điểm** chờ ban quản lý duyệt, không tạo `Poi` trực tiếp.

## 5. Việc Hoang tự thử sau khi merge

1. Điện thoại Android, đã cài PWA ChiaMoney: ghi một câu "Tối qua ăn lẩu 850 nghìn, anh Nam trả", tìm ý định, xác nhận, rồi bấm "Gửi sang ChiaMoney". ChiaMoney phải hiện trong bảng chia sẻ, chọn chuyến, rồi thấy khoản nháp 850.000, Nam trả.
2. iPhone: làm lại như trên. Bấm "Mở ChiaMoney", chọn chuyến, dán. Kết quả phải giống.
3. Gửi nhiều: chọn 3 khoản cùng lúc. ChiaMoney phải hiện 3 khoản nháp.

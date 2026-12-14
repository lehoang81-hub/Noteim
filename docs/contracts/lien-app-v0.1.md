# HỢP ĐỒNG LIÊN APP v0.1.1 — Noteim · Archi-Flow · Xaydung360

Trạng thái: BẢN NHÁP do Claude soạn. **v0.1.1 (2026-12-13)**: chủ dự án đã quyết 2 điểm — chốt thư mục tài liệu/JSON Schema là `docs/contracts/` của repo Noteim; `evidence_index.speaker` cho phép `null` kèm `speaker_named` (người nói chưa được đặt tên). Xem mục "Sổ đổi của bản" dưới đây. Căn cứ: code thật của Archi-Flow (repo tuvanthietkenhanh, `src/lib/brief-rules.ts`, `supabase/migrations`) và tài liệu thiết kế Xaydung360 (`docs/04-DATABASE-SCHEMA.sql`, bảng `change_orders`), cùng Noteim main sau #125.

## Sổ đổi của bản

- **v0.1.1 (2026-12-13)**: (a) chốt vị trí tài liệu và JSON Schema: `docs/contracts/` trong repo Noteim, app khác sao chép khi dùng; (b) `evidence_index.speaker` cho phép `null` kèm trường `speaker_named` — người dùng chưa đặt tên người nói thì evidence vẫn hợp lệ. (c) chốt nốt hai quyết định đã được chủ dự án duyệt: xác nhận khách do Archi-Flow đảm nhiệm, và khóa API riêng cho từng studio (mục 9). Không đổi gì khác; các mục giữ nguyên v0.1.
- **v0.1**: bản đầu tiên.

## 1. Nguyên tắc
1. Mỗi dữ liệu có MỘT app là chủ (nguồn đúng). App khác chỉ nhận bản sao có version.
2. Dữ liệu qua app khác phải ghi rõ trạng thái: do AI trích, đã được khách xác nhận, hay KTS đã sửa. Không bao giờ coi dữ liệu AI trích là đã xác nhận.
3. Chỉ gửi những gì cần: không gửi bản ghi âm, không gửi bản chép lời đầy đủ; chỉ trích dẫn ngắn (tối đa 200 ký tự) làm bằng chứng kèm mốc giây.
4. Chỉ thêm trường mới thì giữ version; đổi nghĩa hoặc bỏ trường thì lên version mới (v2) và chạy song song.
5. App nhận quyết định cuối. Noteim không bao giờ đánh dấu "đã duyệt/đã chốt" thay cho Archi-Flow hay Xaydung360.
6. Không tuyên bố đã kiểm tra pháp lý lô đất. Chỉ ghi điều khách NÓI và đưa vào danh sách "cần kiểm tra".

## 2. Ai là chủ dữ liệu gì
| Dữ liệu | Chủ | Ghi chú |
|---|---|---|
| Ghi âm, bản chép, bằng chứng lời nói | Noteim | Không rời Noteim |
| Hồ sơ nhu cầu NHÁP (do AI trích) | Noteim | Gửi sang dạng NeedsProfile |
| Khảo sát và Design Brief CHÍNH THỨC, ký xác nhận mốc | Archi-Flow | Đã có bảng `surveys`, `design_briefs`, băm sha256 |
| Phương án A/B, 6 chặng, snapshot chốt | Archi-Flow | Đã có (Pha 2b) |
| Thẻ thay đổi CHÍNH THỨC (chữ ký, chi phí, tiến độ) khi thi công | Xaydung360 | Bảng `change_orders` |
| Ứng viên thay đổi do lời nói (chưa chính thức) | Noteim | Gửi sang dạng ChangeCandidate |

## 3. Danh tính và xác thực (v0.1)
- Chưa dùng đăng nhập chung. Mỗi studio có một khóa API riêng cho từng app nhận; Noteim ký payload bằng HMAC (khuôn webhook P1.4 đã có, chống SSRF).
- Khách xác nhận qua link ký số có hạn dùng của app chủ (Archi-Flow dùng `/s/{token}`), không đăng nhập.
- Mỗi hồ sơ có `external_ref`: `{noteim_session_id, archiflow_project_id?, xd360_project_id?}` để nối ba bên mà không trùng.

## 4. Đối tượng 1 — NeedsProfile v1 (Noteim → Archi-Flow)
Khớp từng trường với `SurveyAnswers` thật của Archi-Flow. Noteim chỉ dùng đúng các giá trị liệt kê; giá trị không chắc thì để `null`, không đoán.

```json
{
  "version": 1,
  "source": { "app": "noteim", "session_id": "…", "recorded_at": "ISO", "locale": "vi" },
  "external_ref": { "archiflow_project_id": null },
  "consent": { "recording_consent_at": "ISO", "by": "tên người đồng ý" },
  "members": {
    "elders": 0, "adults": 0, "kidsUnder10": 0, "kidsOver10": 0,
    "helper": 0, "workFromHome": 0, "pets": 0
  },
  "member_roles": [
    { "label": "Chị Lan", "relation": "vợ", "decision_role": "quyết" }
  ],
  "daily": { "wake": "h5|h530|h630|after7|null", "cook": "rarely|1|2|3|null",
             "dish": "fried|steamed|rarelyCook|null", "nightWake": "elders|kids|none|null" },
  "priorities": ["…tối đa 5, thứ tự khách nói…"],
  "spaces": { "goAmToiGian": "like|dislike|skip" },
  "budget": {
    "total_vnd": null,
    "category_hints_vnd": { "phanTho": null },
    "cut_first": "sanVuon|noiThatRoi|thietBiCaoCap|nhaThongMinh|null"
  },
  "notes": { "not_accept": "nguyên văn", "current_home": "nguyên văn" },
  "site": { "stated_facts": [ { "text": "…", "evidence": {} } ],
            "needs_verification": [ "sổ đỏ", "quy hoạch" ] },
  "conflicts": [
    { "topic": "bếp", "positions": [ { "who": "Chị Lan", "wants": "bếp mở", "evidence": {} },
                                     { "who": "Mẹ", "wants": "bếp kín", "evidence": {} } ] }
  ],
  "field_status": { "budget.total_vnd": "ai_extracted|client_confirmed|architect_edited" },
  "evidence_index": {
    "budget.total_vnd": { "quote": "≤200 ký tự", "timestamp_sec": 1234, "speaker": "Chị Lan", "speaker_named": true },
    "members.adults": { "quote": "≤200 ký tự", "timestamp_sec": 5678, "speaker": null, "speaker_named": false }
  }
}
```

Quy tắc:
- Khóa liệt kê dùng đúng bảng của Archi-Flow: 12 khóa ưu tiên (`PRIORITY_KEYS`), 8 khóa ngân sách (`BUDGET_KEYS`), 6 khóa không gian (`SPACE_KEYS`), các giá trị `daily`.
- Ngân sách: Archi-Flow dùng 100 điểm chia 8 hạng mục (bội số 5). Noteim KHÔNG tự chia điểm. Noteim gửi tổng tiền và gợi ý tiền theo hạng mục nếu khách nói. Việc đổi sang điểm do bước xác nhận của khách bên Archi-Flow.
- Số tiền chỉ có giá trị khi tìm thấy trong bản chép (khuôn `lib/vi/money.ts`); không có thì `null` kèm "cần xác nhận".
- Mỗi trường có giá trị phải có mục trong `evidence_index` (câu nói + mốc giây), trừ khi do KTS nhập tay.
- Người nói: nếu người dùng đã đặt tên người nói thì `speaker` là tên đó và `speaker_named: true`; chưa đặt tên thì `speaker: null` và `speaker_named: false` — evidence vẫn hợp lệ (khuôn "không rõ ai nói" của Noteim P1.13).
- "Mâu thuẫn" chỉ ghi các lập trường khác nhau, không phán ai đúng.

## 5. Nhập hồ sơ ở Archi-Flow (việc cần làm bên đó)
- Endpoint mới `POST /api/import/needs` (khóa API studio + HMAC): tạo `surveys` nháp có `source='noteim'`, điền sẵn `answers`, gắn `evidence_index`, đặt trạng thái "chờ khách xác nhận".
- Khách mở LINK KHẢO SÁT HIỆN CÓ của Archi-Flow, thấy đáp án điền sẵn kèm câu mình đã nói, sửa và gửi. Đây là điểm xác nhận DUY NHẤT cho studio dùng Archi-Flow: dùng lại cổng đồng ý, `validateAnswers` và ký xác nhận mốc có băm đã chạy trên production.
- Luật tạo Design Brief của Archi-Flow vẫn là luật thuần (ràng buộc "cấm AI" giữ nguyên). Dữ liệu từ Noteim chỉ là điền sẵn đáp án.
- Studio không dùng Archi-Flow: Noteim cần trang xác nhận riêng (liên kết có hạn, mã xác thực, chỉ chứa các mục nhu cầu, không có bản chép); làm sau, dùng cùng cấu trúc `field_status`.

## 6. Đối tượng 2 — ChangeCandidate v1 (Noteim → Archi-Flow hoặc Xaydung360)
Khớp `change_orders` của Xaydung360 (`proposed_diff {before, after}`, `cost_delta`, `days_delta`, `i18n_summary`, `approvals`).

```json
{
  "version": 1,
  "external_ref": { "noteim_session_id": "…", "project_ref": "…" },
  "stage": "design|construction",
  "target": "phòng ngủ 3",
  "proposed_diff": { "before": { "rooms": 3 }, "after": { "rooms": 4 } },
  "cost_delta_vnd": null,
  "days_delta": null,
  "i18n_summary": { "vi": "Khách muốn thêm một phòng ngủ" },
  "requested_by": "Chị Lan",
  "evidence": { "quote": "…", "timestamp_sec": 0 },
  "status": "candidate"
}
```
- `cost_delta_vnd` và `days_delta` chỉ có khi người nói nêu ra; không thì `null`.
- Trạng thái duy nhất Noteim được gửi là `candidate`. Bên nhận chuyển sang `pending/tech_approved/locked/rejected` và quản chữ ký (`approvals`).
- Giai đoạn thiết kế: Archi-Flow nhận. Giai đoạn thi công: Xaydung360 nhận. Không để hai nơi cùng giữ một thẻ chính thức.

## 7. Kỹ thuật chung
- Idempotency: khóa `(source.app, source.session_id, version, content_hash)`; gửi lại cùng nội dung không tạo bản mới.
- Thời gian UTC ISO-8601, ngôn ngữ mặc định vi; chuỗi tự do ghi kèm `locale`.
- Tệp lược đồ máy đọc được (JSON Schema) đặt trong `docs/contracts/` của repo Noteim và có test hợp đồng ở cả hai phía.
- Lỗi: bên nhận trả mã `{code, params}` (khuôn "AI/thuật toán trả mã, UI dịch" của Archi-Flow).
- Xóa dữ liệu: khi khách yêu cầu, phải xóa ở cả bên gửi và bên nhận (ghi rõ trong điều khoản).

## 8. Thứ tự xây dựng
1. Noteim: đặc tả Gói KTS và NeedsProfile (agent Noteim, chỉ tài liệu).
2. Archi-Flow: hoàn tất Pha 2c–2e, rồi làm `POST /api/import/needs` (agent Archi-Flow, một PR riêng).
3. Noteim: tạo NeedsProfile, đồng ý ghi âm, sổ đổi ý, gửi webhook.
4. Xaydung360: duyệt mockup, làm nền tảng thật (đăng nhập, database, thẻ thay đổi), rồi mới nhận ChangeCandidate.

## 9. Quyết định cần chủ dự án
- ~~Xác nhận khách do ai đảm nhiệm~~ — **ĐÃ CHỐT (v0.1.1)**: Archi-Flow đảm nhiệm cho studio dùng Archi-Flow, qua link khảo sát guest hiện có điền sẵn từ Noteim; Noteim chỉ làm trang xác nhận riêng sau này cho studio không dùng Archi-Flow.
- ~~Nơi đặt thư mục `contracts/` và JSON Schema~~ — **ĐÃ CHỐT (v0.1.1)**: đặt trong `docs/contracts/` của repo Noteim; app khác sao chép khi dùng.
- ~~Khóa API riêng cho từng studio~~ — **ĐÃ CHỐT (v0.1.1)**: một khóa cho mỗi studio ở mỗi app nhận, ký HMAC theo khuôn webhook P1.4 của Noteim.

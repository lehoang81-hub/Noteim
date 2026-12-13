# Đặc tả P2 — Gói sinh viên

> Claude viết ngày 2026-12-13. Bước 0 của chuỗi P2: **chỉ tài liệu**, chưa code.
> Đặc tả nền cho các PR P2-01 … P2-06. Theo luật AGENTS.md: mỗi bước một PR nháp,
> dừng chờ duyệt; cái nào chưa chắc ghi rõ "Câu hỏi mở", không đoán rồi làm.

## 0. Trạng thái nền (đọc trước, thay mọi giả định cũ)

- main hiện có: P0 0.1–0.4, P1 1.0–1.13, Gói bác sĩ (#124), Gói luật sư (#125), C1-09.
- Migration `0017` và `0018` **đã áp lên production**; không còn là việc treo.
- Còn treo thật (không phải việc của agent): bác sĩ/luật sư thật duyệt mẫu và điều khoản; chủ dự án thử Telex trên máy thật.
- Khuôn đã chứng minh hai lần (bác sĩ, luật sư): **1 lượt AI → nhiều đầu ra có cấu trúc → validator xác định → xuất Word/Zalo → 3 buổi mẫu demo → trang giới thiệu → e2e phone + desktop**. Gói sinh viên lặp lại khuôn này, không phát minh khuôn mới.
- Ràng buộc đã chốt từ C1-09 giữ nguyên: Soniox chỉ tự động tách người nói, **không** làm ô "chọn số người nói". Từ điển thuật ngữ gửi qua ngữ cảnh Soniox là lối đã được duyệt ở Gói luật sư (trần 8.000 ký tự).

## 1. Đối tượng và thứ tự ra mắt

- **Ra mắt sinh viên đại học (18 tuổi trở lên) trước.** Học sinh phổ thông là giai đoạn sau, chỉ mở khi luật sư duyệt điều khoản độ tuổi và hình thức đồng ý của phụ huynh. Trong đợt đầu **không thiết kế gì dành riêng cho người dưới 18**.
- Xác định đối tượng khi đăng ký (hướng, chưa code): bước onboarding thêm hai câu tự khai — "Bạn đang học đại học/cao đẳng?" và độ tuổi — lưu vào hồ sơ người dùng; xác thực email edu là tăng cường sau, không bắt buộc đợt đầu.
- Quyết định: gate bằng lời tự khai + điều khoản, không chặn bằng giấy tờ.
- Câu hỏi mở: có cần cột dữ liệu riêng cho việc tự khai này, hay để trong cấu hình người dùng hiện có (quyết định khi làm P2-01 nếu cần).

## 2. Chế độ "Buổi học" và các đầu ra (từ MỘT lượt AI)

### 2.1. Chế độ

- Chọn loại phiên "Buổi học" trong lối chọn loại buổi hiện có (khuôn mẫu nghề tùy chỉnh P1.6). Chế độ quyết định lời nhắc AI, từ điển thuật ngữ và mẹo ghi âm; **không thêm cột nhạy cảm** kiểu `is_health_data`/`is_privileged` vì không có lý do pháp lý.
- Bật chế độ có màn đồng ý nhẹ (mục 7).

### 2.2. Đầu ra — một `session_outputs` kind mới `study_pack`, một lượt Gemini JSON mode

Bảng `session_outputs` lưu `kind` là **cột text** với cache theo `(session_id, kind, input_hash, version)` → thêm kind mới **không cần migration** (kiểm chứng lại khi code P2-01). Bốn đầu ra trong cùng một lượt gọi:

- **`study_notes`** — ghi chú học tập 1 trang: ý chính, khái niệm/công thức, ví dụ, "điểm dễ bị hỏi khi thi". Mỗi ý có `source_segment_ids` và `source_quote` trích từ bản chữ.
- **`flashcards`** — 5–10 thẻ (mặt trước khái niệm, mặt sau giải thích), xuất CSV/Anki/Quizlet (P2-02, xuất thuần không AI).
- **`quiz`** — 5 câu trắc nghiệm, chấm ngay ở máy khách, có giải thích; mỗi câu truy được về bản chữ.
- **`lecturer_cues`** — "Điểm thầy nhấn mạnh" (câu dạng "phần này sẽ thi", "đây là trọng tâm", "chú ý") và "Bài tập, hạn nộp" (câu dạng "về nhà làm bài 3, nộp thứ Hai"). Hạn tương đối chỉ quy ra ngày khi mốc bắt đầu được nói rõ; không rõ thì hiện **"cần xác nhận"** và người dùng nhập ngày để mở khóa .ics — tái dùng đúng khuôn `isFollowUpDateConfirmed` của Gói luật sư (`lib/outputs/legal-share.ts`) và xuất lịch qua `lib/outputs/calendar.ts`; nhắc qua Web Push đã có (`lib/data/server/push.ts`, `lib/push/`).

### 2.3. Validator xác định (tái dùng khung clinical/legal)

- Mỗi thẻ/câu hỏi/điểm nhấn phải có `source_segment_ids` thật và `source_quote` trích được nguyên văn từ bản chữ; đáp án phải truy được về bản chữ; không đạt thì **loại, không đoán**.
- Nút "Nghe lại đoạn này" cho mọi ý, seek đúng mốc giây (đã có ở Gói luật sư).
- Dòng bắt buộc trên mọi đầu ra: **"Bản nháp do AI soạn từ bản ghi âm, hãy đối chiếu với bài giảng"** (khóa i18n vi/en/ko sẽ thêm ở P2-01, không thêm ở bước này).

### 2.4. Bài giảng dài 60–90 phút: map-reduce

- Bản chữ buổi 1 giờ ≈ 55–70k ký tự [ƯỚC TÍNH theo tốc độ nói 150–180 từ/phút]. Trần đầu vào một lượt giữ như chat AI (48k ký tự; 120k cho ngữ cảnh gộp đã có từ C1-08).
- Vượt trần thì chia đoạn theo mốc giây (~12k ký tự/đoạn): mỗi đoạn một lượt trích cấu trúc thô, một lượt gộp cuối thành `study_pack` thống nhất. Luật chống lặp: gộp chỉ giữ bản ghi có `input_hash` trùng, giống map-reduce của tóm tắt (docs/04 mục 5b).
- Chi phí ở mục 9.

## 3. Ảnh bảng và slide gắn thời điểm

- **Hiện có, kiểm chứng được trong code**: chụp ảnh khi đang ghi âm (màn Ghi âm có nút thêm ảnh, `lib/record/photo`), model `Photo { id, timestamp_sec, url, caption }`, xem ở tab Hình (lưới ảnh + tải về), xuất Word đã kèm ảnh (`lib/data/server/export.ts`), lưu bucket riêng tư.
- **Sẽ thêm (P2-05, mô tả thôi)**: ảnh hiện cạnh đúng đoạn trong ghi chú học tập bằng `timestamp_sec` — ảnh chụp lúc 12:34 nằm cạnh ý có mốc 12:10–12:50; caption gợi ý ngắn; ảnh vào phần ghi chú của bản xuất Word. Không AI mô tả ảnh trong đợt đầu (chỉ gắn vị trí + caption người dùng viết).
- Câu hỏi mở: trần số ảnh mỗi buổi (đề xuất 20 ảnh) và ảnh có vào link chia sẻ nhóm học không (mục 6).

## 4. Gom theo môn học

- **Môn học = thư mục (tái dùng `folders`)**. Học kỳ, tên môn, lịch học tuần để trong `note` hiện có ở đợt đầu — không migration. Nếu sau này cần cấu trúc, chỉ ADD COLUMN có DEFAULT và hỏi trước.
- **"Hỏi cả môn"**: `folderAsk` đã có (`lib/data/server/folders.ts`), trần ngữ cảnh theo C1-08. Hiện Free đang khóa (`folderChatPerDay: 0`, chỉ Pro 30/ngày) — để sinh viên dùng được, đề xuất mở hạn mức nhỏ cho gói sinh viên (Câu hỏi mở: 5 câu/ngày có hợp lý không).
- **Đề cương ôn thi tổng hợp nhiều buổi** (`exam_outline`): đầu ra cấp thư mục — gom chương/khái niệm từ nhiều buổi, chỉ ra buổi còn thiếu, sinh đề ôn. `session_outputs` gắn `session_id` nên cần nơi lưu cấp thư mục; hai phương án: (a) ADD COLUMN `folders.exam_outline` JSONB DEFAULT NULL; (b) bảng `folder_outputs` riêng. **Đề xuất (a)** vì đơn giản, một đề cương một thư mục; quyết định chốt khi làm P2-04, bảng mới phải hỏi trước theo AGENTS.md.
- Liệt kê tái dùng / cần thêm: tái dùng folders, folderAsk, ngữ cảnh gộp 12 buổi của C1-08; cần thêm kind `exam_outline`, lời nhắc riêng, màn hiển thị đề cương. Không thiết kế API liên app (mục 11).

## 5. Ôn tập nhắc lại cách quãng

- Lịch nhắc flashcard kiểu Leitner (hộp 1/3/7/14 ngày), gửi bằng **Web Push đã có** (đăng ký thiết bị, gửi từ máy chủ). Không dựng hạ tầng mới.
- Giới hạn Vercel Hobby: cron chạy **một lần mỗi ngày**. Nhắc ôn thiết kế theo **lô ngày**: một cron mỗi sáng gom tất cả thẻ đến hạn của người dùng, gửi một thông báo tổng ("Hôm nay có 12 thẻ đến hạn"). `vercel.json` hiện đã có 2 cron chạy ngày một lần (`audio-expiry` 02:00, `asr-retry` 03:30) — cron nhắc ôn nối vào cùng khuôn. Nếu sau này cần giờ cụ thể hoặc lô nhỏ hơn: gộp các việc vào một cron fan-out, hoặc bộ định thời ngoài (GitHub Actions) — quyết định tới lúc cần.
- Cần bảng mới (chỉ liệt kê, chưa migration): `flashcard_reviews` — `user_id`, `session_output_id`, `card_index`, `box`, `next_due_at`; xóa theo CASCADE khi xóa đầu ra/buổi/tài khoản. Bảng mới phải hỏi trước.

## 6. Chia sẻ và ghi hộ

- **Chia sẻ ghi chú cho nhóm học**: tái dùng link chia sẻ P0.3a (scrypt, rate limit, whitelist DTO, noindex). Lưu ý hiện trạng chính xác: DTO chia sẻ hiện **không** lộ bản chữ, ghi chú, ảnh — chia sẻ ghi chú học tập cần **mở rộng whitelist có kiểm soát cho riêng kind `study_pack`**: chỉ nội dung ghi chú/flashcard/quiz đã có dòng "bản nháp AI", **không** bản chữ đầy đủ, **không** audio. Tên người nói mặc định ẩn (cờ `show_speakers` đã có, mặc định false). Zalo và Word đã có sẵn các nút.
- **"Nhờ bạn ghi hộ"** (một người ghi, cả lớp xem): dùng cùng link chỉ-đọc có hạn, không tạo "tài khoản cả lớp".
- Rủi ro ghi rõ ở trang giới thiệu và /help: đồng ý ghi âm của người dự lớp và giảng viên, bản quyền tài liệu bài giảng, quy định của trường. Không lộ bản ghi âm gốc qua link trong mọi trường hợp.
- Câu hỏi mở: thời hạn mặc định của link ghi chú (đề xuất 7 ngày, chỉnh được như audio retention của luật sư).

## 7. Đạo đức, đồng ý, pháp lý

- Định vị: **trợ lý học sau buổi học**, không phải công cụ gian lận. Không làm tính năng trả bài thi giữa giờ.
- Màn đồng ý khi bật chế độ Buổi học (khuôn `consent_reminder` của Gói bác sĩ): lời nhắc **"xin phép giảng viên và theo quy định trường"** trước khi ghi — nhắc, **không chặn**; lưu thời điểm đồng ý như `*_consent_at` hiện có.
- `/privacy`, `/terms`, `/help` liệt kê các điểm sẽ thêm, gắn **`[CẦN LUẬT SƯ DUYỆT]`**, không tuyên bố tuân thủ gì cả (khuôn Gói luật sư mục 7/6).
- **MCP: buổi học KHÔNG ẩn khỏi MCP** — khác bác sĩ/luật sư. Lý do: không có dữ liệu đặc biệt theo nghĩa pháp lý/y tế; học sinh dùng được Claude/ChatGPT hỏi bài là lợi thế. Buổi bác sĩ/lLuật sư vẫn ẩn như cũ.

## 8. Mẹo ghi âm lớp ồn, thuật ngữ môn học

- `/help` thêm mục mẹo riêng buổi học (vi/en/ko): ngồi gần bảng/giảng viên, tránh quạt trần/máy lạnh thổi trực tiếp vào máy, khi thảo luận nhóm đặt máy sát người đang nói, đổi chủ đề thì dừng 2 giây, xin phép trước khi ghi, bài tiếng Anh thì mở chế độ dịch sau khi xong.
- **Từ điển thuật ngữ theo môn**: dùng đúng cơ chế từ điển pháp lý — catalog gốc trong `lib/vi/`, từ riêng người dùng thêm vào prefs jsonb (khuôn `doctor_prefs`/`lawyer_prefs`), ghép vào **ngữ cảnh Soniox trần 8.000 ký tự** (`SONIOX_CONTEXT_MAX_CHARS`); vượt trần thì ưu tiên từ riêng rồi mới cắt catalog, không bao giờ vượt 8.000.
- Trần số lượng giữ khuôn luật sư: tối đa **200 từ riêng** mỗi người dùng. Bộ môn đề xuất đợt đầu: Toán, Vật lý, Hóa học, Tiếng Anh.
- Câu hỏi mở: bộ môn nào vào đợt đầu thật sự; có cho người dùng tự tạo môn tùy ý (từ điển tự viết từ đầu) không.

## 9. Chi phí, hạn mức, tăng trưởng

### 9.1. Chi phí mỗi buổi 1 giờ [ƯỚC TÍNH từ giá niêm yết, chưa đo thật]

| Khoản | Con số |
|---|---|
| Soniox | ~0,106 USD/giờ (như mọi buổi) |
| Gemini — 1 lượt `study_pack` (vào ~20–25k token bản chữ, ra ~3–5k token JSON) | ~0,01–0,03 USD |
| **Tổng buổi 1 giờ** | **~0,12–0,15 USD/buổi** |
| Buổi 90 phút có map-reduce (thêm trích thô + gộp) | ~0,20–0,23 USD/buổi — đạt mục tiêu ≤ 0,25 USD/buổi |
| Trần tổng theo người dùng | 5 USD giữ nguyên, không đổi |

### 9.2. Hạn mức Free cho sinh viên (dựa P0.1 hiện có, không dựng chu kỳ mới)

- Hiện Free: **180 phút/tháng**, buổi mềm 45 phút, trần cứng 90 phút, âm thanh giữ 90 ngày, Hỏi AI 10 câu/buổi, tóm tắt lại 3 lượt/buổi.
- Bài giảng thường 45–60 phút: khít/quá hạn mức mềm 45 phút. Cần xác nhận hành vi khi vượt (ghi tiếp tới trần cứng 90 hay dừng) khi làm P2-01 — Câu hỏi mở.
- 180 phút ≈ 4 buổi 45 phút ≈ **1 buổi/tuần** — chưa đạt mục tiêu "2–3 buổi/tuần".
- **Tăng trưởng "Mời bạn"**: mỗi lời mời được nhận +30 phút/tháng, tối đa +120 phút/tháng → tối đa 300 phút ≈ 6–7 buổi 45 phút ≈ **2–3 buổi/tuần** trong mùa học. Giữ chu kỳ tháng (không làm chu kỳ tuần mới).
- Hỏi cả môn: mở `folderChatPerDay` cho gói sinh viên (đề xuất 5 câu/ngày) — Câu hỏi mở.
- Câu hỏi mở tổng: con số phút/mời, có cần xác minh email edu để nhận gói sinh viên không, mời có cộng cho người được mời không (đề xuất có, +30 phút cả hai bên).

## 10. Lộ trình triển khai

Mỗi bước một PR nháp, mỗi PR: lint + typecheck + i18n:check + db:test + build sạch, e2e phone + desktop, 3 buổi mẫu demo, mục mới trong `docs/LOG.md`. Không biến môi trường mới nếu chưa được duyệt.

| Bước | Việc | Tái dùng | Migration dự kiến | Rủi ro chính |
|---|---|---|---|---|
| P2-01 | Chế độ Buổi học + `study_pack` (ghi chú + điểm thầy nhấn/bài tập) + màn đồng ý + 3 buổi mẫu + trang giới thiệu | Khuôn bundle bác sĩ/lawyer, validator, "Nghe lại đoạn này", consent | Không (kind text) | Bài dài map-reduce; hành vi vượt 45 phút Free |
| P2-02 | Flashcards + xuất CSV/Anki/Quizlet | `study_pack` sẵn có, xuất thuần | Không | Định dạng Anki (số cột, thẻ hai mặt) |
| P2-03 | Quiz chấm + giải thích | Đáp án trong `study_pack`, chấm máy khách | Không | Câu loại sai validator loại ra |
| P2-04 | Gom môn học + "Hỏi cả môn" + đề cương `exam_outline` | folders, folderAsk, ngữ cảnh C1-08 | ADD COLUMN `folders.exam_outline` JSONB DEFAULT NULL (bảng riêng phải hỏi trước) | Đề cương lệch khi thiếu buổi; hạn mức Free hỏi cả môn |
| P2-05 | Ảnh bảng gắn đoạn ghi chú + Word | Photo model, tab Hình, export.ts | Không | Trần ảnh/buổi; ảnh nặng |
| P2-06 | Nhắc ôn cách quãng + chia sẻ nhóm học + hạn mức sinh viên + mời bạn | Web Push, cron hàng ngày, link P0.3a, PLAN_LIMITS | Bảng `flashcard_reviews` (hỏi trước) | Cron Hobby ngày một lần; DTO share mở rộng có kiểm soát |

Tiêu chí nghiệm thu chung của mọi bước: đầu ra nào không truy được về bản chữ thì bị loại; dòng "bản nháp AI" luôn hiện; GEMINI_FAKE=1 dùng cho e2e và bị chặn khi production như cũ; nhật ký chỉ ghi id/kind/độ trễ/mã lỗi, không ghi nội dung học.

## 11. Điểm nối với hai app khác (chỉ để lại chỗ, không làm)

Gói sinh viên **không phụ thuộc** Archi-Flow hay Xaydung360. Việc nối ba app (Noteim thu thập + xác nhận → Archi-Flow thiết kế → Xaydung360 thi công) sẽ có **tài liệu hợp đồng riêng do chủ dự án soạn cùng Claude**; PR này không thiết kế API liên app.

## Việc chủ dự án quyết trước khi code

1. Hạn mức sinh viên: +30 phút/mời, trần +120/tháng, `folderChatPerDay` = 5 — duyệt hay chỉnh số?
2. Từ điển đợt đầu: Toán/Lý/Hóa/Anh — đúng bộ này không?
3. Trần ảnh mỗi buổi 20 ảnh và hạn link ghi chú 7 ngày — duyệt hay chỉnh?
4. Hành vi khi bài giảng vượt 45 phút trên Free (mục 9.2) — cho ghi tới trần cứng 90?
5. Đề cương ôn thi lưu ADD COLUMN hay bảng riêng (mục 4)?

# Kiểm toán mã nguồn Noteim và phân tích khoảng trống so với tầm nhìn mới

Ngày kiểm: 08/12/2026. Bản mã: `main` tại `cfe2d69` (đã gồm #99). Phạm vi: chỉ đọc mã nguồn, chạy lệnh kiểm tra an toàn, không sửa code, không đụng database thật. Tệp duy nhất được tạo: tệp này.

Quy ước trạng thái: `[DONE]` hoàn thiện, `[PARTIAL]` có nền tảng nhưng thiếu, `[MISSING]` chưa có trong mã, `[RISK]` đã làm nhưng có lỗi hoặc rủi ro.

---

## 1. Tóm tắt điều hành

**Mức đi được so với tầm nhìn mới: khoảng 20 đến 25%.** Cách tính: 39 hạng mục ở mục 4, `DONE` tính 1 điểm, `PARTIAL` và `RISK` tính 0,5, `MISSING` tính 0, ra 8,5/39 (22%). Con số này chỉ để định hướng, vì mọi hạng mục nặng như nhau là giả định thô.

**Điểm mạnh nhất:** lõi "ghi âm, chép lời, tóm tắt, việc cần làm" đã chạy thật trên production và đo được. Đường ống là R2 (lưu băng), Soniox (chép lời, tách người nói), Gemini (tóm tắt ra JSON có kiểm bằng Zod), kèm Hỏi AI, dịch tóm tắt, sửa lời, sửa người nói, tóm tắt lại. Có hạn mức theo gói đếm ở máy chủ, nhật ký không ghi nội dung, e2e dày (23 tệp spec). Mẫu nghiệp vụ theo nghề đã có (7 mẫu, gồm SOAP cho bác sĩ).

**Điểm nghẽn lớn nhất:** tầm nhìn mới là "trung tâm điều phối bằng giọng nói", tức đẩy dữ liệu có cấu trúc sang app khác. Hiện **chưa có lớp nào hướng ra ngoài**: không Intent Router, không webhook hoặc deep link, không GPS, app chưa cài được như PWA (không có manifest và service worker), và liên kết chia sẻ ở chế độ có tài khoản chưa nối. Ba khoảng trống kế tiếp: bước "làm sạch" lời (Bản gọn thật), các định dạng đầu ra ngoài tóm tắt (flashcard, slide, mindmap), bảo mật chuyên ngành (che thông tin cá nhân).

**Ba phát hiện đáng chú ý ngay:**
1. "Bản gọn" của buổi thật **giống hệt** Nguyên văn: `lib/data/server/asr-pipeline.ts:272` gán `textClean: s.text`. Giao diện hứa bỏ tiếng đệm, nhưng dữ liệu thật chưa được làm sạch.
2. Sơ đồ ở tab Hình lấy từ fixture mẫu (`lib/data/server/sessions.ts:258, 1401`), luồng thật không sinh sơ đồ.
3. Hạn mức phút theo tháng (180 phút Free, 1200 phút Pro) chỉ **hiển thị** (`account.ts:134`); mình chỉ thấy trần theo từng buổi được chặn (`r2.ts:58`, `asr-pipeline.ts:166`). Cần xác minh trước khi mời người dùng thật, vì đây là chi phí Soniox.

---

## 2. Bản đồ kiến trúc và kết quả Health Check

### 2.1 Tech stack

| Lớp | Hiện trạng | Bằng chứng |
| --- | --- | --- |
| Giao diện | Next.js 16 (App Router), React 19, Tailwind 4, Radix, Mermaid, Recharts | `package.json` |
| Đa ngôn ngữ giao diện | vi, en, ko; 1598 khóa, có kiểm tự động | `messages/*.json`, `scripts/check-i18n.mjs` |
| Đăng nhập | NextAuth, Google OAuth; chế độ giả chỉ ngoài production | `lib/auth/nextauth-options.ts:30` |
| Dữ liệu | Postgres (Supabase, Singapore), Drizzle ORM, 24 bảng, 4 migration | `lib/db/schema.ts`, `drizzle/` |
| Phân quyền dữ liệu | Ở tầng ứng dụng (kiểm quyền từng route) và role `noteim_app` giới hạn; **không dùng RLS** | `lib/data/server/context.ts`, `docs/13-ra-quyen-db-va-nhat-ky.md` |
| Lưu băng | Cloudflare R2, tải lên bằng presigned PUT, hạn băng và cron dọn | `lib/data/server/r2.ts`, `app/api/audio/*`, `app/api/cron/audio-expiry/route.ts` |
| STT | Soniox `stt-async-v6`, gợi ý ngôn ngữ vi/ko/en, nhận diện ngôn ngữ, tách người nói; xóa dữ liệu phía Soniox sau khi lấy | `lib/data/server/soniox.ts:110-114` |
| LLM | Gemini `gemini-3.5-flash-lite` (đổi bằng `GEMINI_MODEL`), JSON mode + responseSchema + Zod, nhiệt độ 0,1, timeout 60 giây | `lib/data/server/gemini.ts`, `summarize.ts` |
| Rà soát điểm thiếu (Gap Check) | Nhà cung cấp cắm được (Gemini, Anthropic, `z-ai-web-dev-sdk`) | `lib/gap-check/provider.ts` |
| Hạ tầng | Vercel Hobby, vùng `sin1`, hai cron mỗi ngày một lần | `vercel.json` |
| Mock và thật | Hai nguồn dữ liệu: mock trên máy cho người ẩn danh, remote cho người đăng nhập (`NEXT_PUBLIC_DATA_SOURCE=remote`) | `lib/data/index.ts`, `lib/data/remote/index.ts` |

### 2.2 Luồng dữ liệu hiện tại (buổi ghi thật)

1. Ghi âm: mỗi đoạn 5 giây đẩy vào IndexedDB (`lib/audio/chunk-store.ts`, `recorder.ts`), ghép lại khi dừng.
2. Tải lên: xin presigned URL (`app/api/audio/presign/route.ts`, có trần dung lượng theo gói), PUT thẳng lên R2, rồi `complete`. Hàng chờ thử lại ở `lib/audio/upload-manager.ts`.
3. Xử lý: `POST /api/sessions/[id]/process` mỗi lần đẩy một bước: `queued → transcribing → summarizing → done|failed` (`lib/data/server/asr-pipeline.ts`). Đẩy bởi màn xử lý và `components/shell/processing-watcher.tsx`; cron `asr-retry` chạy mỗi ngày một lần làm lưới an toàn.
4. Hiển thị: tóm tắt theo mẫu nghề, việc cần làm, lời có người nói, Hỏi AI, dịch.

Có cơ chế giả khi thiếu khóa: `R2_FAKE`, `SONIOX_FAKE`, `GEMINI_FAKE`, `AUTH_FAKE`, đều bị chặn khi `VERCEL_ENV=production`. Thiếu khóa thật trên production thì trả lỗi 503 rõ ràng, không giả dữ liệu.

**Chạy offline:** chỉ phần ghi âm và tải lên (băng nằm lại IndexedDB, thử lại khi có mạng). Không có service worker, không có manifest, nên app không cài được và không mở được khi mất mạng.

### 2.3 Kết quả Health Check

| Lệnh | Kết quả | Ghi chú |
| --- | --- | --- |
| `pnpm typecheck` (`tsc --noEmit`) | **Đạt** | Không lỗi |
| `pnpm lint` | **Đạt**: 0 lỗi, 2 cảnh báo | Cảnh báo cũ: `lib/gap-check/provider.ts:80` `isHttpFatal` không dùng; luật "bốn điều cấm" sạch |
| `pnpm i18n:check` | **Đạt** | vi/en/ko cùng 1598 khóa |
| `pnpm build` chạy thẳng | **Không chạy được trong sandbox kiểm toán** | Không tải được Google Fonts (`app/layout.tsx:2`, `next/font/google`). Là giới hạn mạng của sandbox; Vercel vẫn build được |
| Build qua bộ thử (thay font tự chứa) | Đạt khi duyệt #99 | Biên dịch sạch |
| `pnpm db:test` | Đạt khi duyệt #99 | PGlite: migration, seed, tách dữ liệu A/B |
| e2e Playwright | Đạt khi duyệt #99: c1-edit-speaker 18/18; hồi quy 43 đạt, 3 bỏ qua có chủ đích | Chạy trên `1cca357`, nội dung tương đương main. Chưa chạy lại toàn bộ trong lượt kiểm toán này |

### 2.4 Nợ kỹ thuật và rủi ro đang tồn tại

| # | Vấn đề | Mức | Bằng chứng |
| --- | --- | --- | --- |
| R1 | Bản gọn trùng Nguyên văn ở buổi thật | Trung bình | `asr-pipeline.ts:272` |
| R2 | Hạn mức phút theo tháng chưa thấy chặn ở máy chủ, chỉ có trần theo buổi | **Cao (chi phí)** | `account.ts:134-155` so với `r2.ts:58` |
| R3 | Chưa đặt trần chi tiêu tháng cho khóa Soniox, Gemini, ElevenLabs | **Cao (chi phí)** | Việc vận hành, chưa làm |
| R4 | Một số khóa từng bị dán trong cuộc trò chuyện, chưa xoay | **Cao (bảo mật)** | Việc vận hành, người dùng tự làm |
| R5 | Chia sẻ, gửi email, Tổng quan, mời và vai trò nhóm chưa nối nguồn remote, gọi sẽ ném lỗi | Trung bình | `lib/data/remote/index.ts:31-33, 408-420` |
| R6 | Sáu bảng `share_links`, `consent_receipts`, `audit_log`, `usage_counters`, `promo_codes`, `invites` có trong schema nhưng không có mã ứng dụng nào đọc ghi (chỉ `scripts/db-test.mjs` chạm `invites`). Riêng `session_gap_checks` đang được dùng ở `lib/gap-check/store.ts` | Trung bình | `lib/db/schema.ts` so với toàn bộ `lib/`, `app/`, `components/` |
| R7 | Không dùng RLS; bảo vệ dựa vào kiểm quyền từng route. Thêm route mới mà quên kiểm quyền là lộ dữ liệu | Trung bình | `docs/13-ra-quyen-db-va-nhat-ky.md` |
| R8 | `.env.example` đã có `R2_*`, `SONIOX_API_KEY`, `CRON_SECRET`, nhưng `GEMINI_API_KEY` và `GEMINI_MODEL` chỉ nằm dưới dạng chú thích ở khu "thử nghiệm cũ" (dòng 32-33, 66) dù luồng thật bắt buộc có `GEMINI_API_KEY` | Thấp | `.env.example` |
| R9 | Build phụ thuộc Google Fonts lúc build | Thấp | `app/layout.tsx:2` (`public/fonts` mới chỉ chứa Pretendard) |
| R10 | Cron chỉ một lần mỗi ngày (gói Hobby), luồng chính dựa vào client đẩy | Thấp | `vercel.json` |
| R11 | Nhận diện người nói dễ thiếu người (buổi 3 người ra 2) | Trung bình | Quan sát production 25/11; `soniox.ts` bật `enable_speaker_diarization` |
| R12 | Phần tiếng Hàn trong buổi đa ngôn ngữ yếu (CER Hàn 31,9%) | Trung bình | `docs/11-b0-ket-qua.md` |
| R13 | Workflow CI chưa đẩy lên (token thiếu quyền `workflow`) | Thấp | Ghi chú vận hành |
| R14 | Hai nhánh mã (mock và remote) cho cùng một việc làm tăng công bảo trì và nguy cơ lệch hành vi | Thấp | `lib/data/index.ts`, `lib/data/mock/*` |
| R15 | Gemini mới nhận **chữ** (qua Soniox), không nhận âm thanh. Hai nhà cung cấp, hai lần trả phí, và lỗi ở bước chép lời lan sang tóm tắt | Thông tin | `asr-pipeline.ts`, `summarize.ts` |

Rò rỉ khóa phía client: **không thấy**. Biến `NEXT_PUBLIC_*` trong mã chỉ có `NEXT_PUBLIC_AUTH_FAKE` và `NEXT_PUBLIC_DATA_SOURCE`; khóa Gemini được gửi qua header `x-goog-api-key` từ máy chủ (`gemini.ts`). Cron được bảo vệ bằng `CRON_SECRET`, production thiếu biến thì từ chối (`app/api/cron/*/route.ts`).

---

## 3. Bảng kiểm kê chi tiết: đã làm được gì

| Tính năng đang hoạt động | Tệp chứng minh |
| --- | --- |
| Đăng nhập Google, phiên JWT, chặn ghi API khi chưa đăng nhập | `lib/auth/nextauth-options.ts`, `proxy.ts` |
| Ghi âm có lưu đoạn vào IndexedDB, chịu được mất mạng giữa chừng | `lib/audio/recorder.ts`, `chunk-store.ts`, `components/record/record-screen.tsx` |
| Tải băng lên R2, hàng chờ thử lại, trần dung lượng theo gói | `app/api/audio/presign/route.ts`, `complete/route.ts`, `lib/audio/upload-manager.ts` |
| Nhập file âm thanh | `app/(app)/import/page.tsx`, `lib/import-file.ts` |
| Chép lời, tách người nói, nhận diện ngôn ngữ từng đoạn | `lib/data/server/soniox.ts`, `asr-pipeline.ts` |
| Tóm tắt theo mẫu nghề, chủ đề, ý có mốc giây, việc cần làm, JSON kiểm bằng Zod | `lib/data/server/summarize.ts`, `asr-pipeline.ts` (`stepSummarizing`) |
| Gemini map-reduce cho bản chữ dài (12.000 ký tự mỗi lần) | `summarize.ts` (`CHUNK_CHARS`) |
| Hỏi AI trong một buổi và trong thư mục (thư mục là gói Pro), có trích dẫn mốc giây | `lib/data/server/chat-ai.ts`, `app/api/data/sessions/[id]/chat/route.ts`, `folders/[id]/chat/route.ts` |
| Dịch tóm tắt và lời sang ngôn ngữ khác, lưu thành bản có nhãn | `lib/data/server/translate-ai.ts`, `app/api/data/sessions/[id]/summaries/route.ts` |
| Sửa lời từng đoạn, đổi người nói, thêm người nói mới, tính lại tỉ lệ nói | `lib/data/server/sessions.ts` (`updateSegment`, `reassignSegment`, `addSpeakerAndReassign`, `recomputeSpeakerStats`) |
| Tóm tắt lại sau khi sửa, giữ việc đã tick, Free tối đa 3 lần mỗi buổi | `sessions.ts` (`resummarize`), `asr-pipeline.ts` |
| Việc cần làm: tạo, tick, giao người | `lib/data/server/tasks.ts`, `app/api/data/tasks/route.ts` |
| Rà soát điểm thiếu theo biểu mẫu tiếp nhận | `lib/gap-check/*`, `app/api/sessions/[id]/gap-check/route.ts`, `config/intake-templates.json` |
| Thư mục, danh bạ, từ điển riêng, tìm kiếm | `lib/data/server/folders.ts`, `contacts.ts`, `glossary.ts`, `app/api/data/search/route.ts` |
| Mẫu nghề (7 mẫu) quyết định cấu trúc tóm tắt | `fixtures/templates.json`, `lib/data/server/templates.ts` |
| Xuất toàn bộ dữ liệu cá nhân dạng JSON | `lib/data/server/export.ts`, `app/api/data/export/route.ts` |
| Nghe lại có bỏ qua khoảng lặng, tiếng đệm (từ bản đồ nghe) | `lib/listening/skips.ts`, `components/session/floating-player.tsx` |
| Hạn mức theo gói đếm ở máy chủ: Hỏi AI 10 câu mỗi buổi (Free), dịch thêm 1 bản, tóm tắt lại 3 lần | `account.ts:25-32`, `sessions.ts` |
| Dọn băng hết hạn, thử lại buổi kẹt | `app/api/cron/audio-expiry/route.ts`, `asr-retry/route.ts` |
| Trang mẹo ghi âm và câu hỏi thường gặp, ba ngôn ngữ | `app/(app)/help/page.tsx` |
| Nhật ký chỉ ghi id, giai đoạn, độ trễ, mã lỗi; không ghi nội dung | `asr-pipeline.ts` (`logEvent`), `soniox.ts`, `gemini.ts` |

---

## 4. Ma trận đối chiếu và khoảng trống

Điểm tính: DONE = 1, PARTIAL và RISK = 0,5, MISSING = 0. Tổng 39 hạng mục: 3 DONE, 10 PARTIAL, 1 RISK, 25 MISSING.

### 4.1 Trụ cột 1: Tính năng lõi (từ Wispr Flow và NoteX)

| Tính năng | Trạng thái | Hiện trạng trong code | Cần bổ sung gì |
| --- | --- | --- | --- |
| 1.1 Lọc từ thừa ("ờ", "à") | `[PARTIAL]` | Giao diện có công tắc Bản gọn và Nguyên văn (`components/session/detail/transcript-tab.tsx:146`); nghe lại có bỏ tiếng đệm. Nhưng buổi thật: `asr-pipeline.ts:272` đặt `textClean = text` | Bước làm sạch tạo `text_clean` thật (xem mục 5.3) |
| 1.2 Tự xóa câu nói nhầm khi người nói tự sửa | `[MISSING]` | Không có. Tóm tắt giữ nguyên văn số liệu (`chat-ai.ts:106`) nên "thứ Sáu, à nhầm, thứ Hai" có thể ra cả hai ngày | Quy tắc "lấy giá trị cuối cùng sau khi tự sửa" trong bước làm sạch và trong prompt tóm tắt |
| 1.3 Tự thêm dấu câu, viết hoa | `[DONE]` | Do Soniox trả sẵn; thử thật cho ra "4 tỷ 2", "14 giờ chiều mai" đúng (`soniox.ts` ghép token) | Chưa có phép đo riêng cho chất lượng dấu câu |
| 1.4 Nhập liệu nhanh trong mọi app (nút nổi, bàn phím giọng nói) | `[MISSING]` | Web app, không có | PWA Share Target, chế độ "đọc chính tả, chép vào clipboard" trong app. Bàn phím hệ thống cần app native, nên để sau |
| 1.5 Tách người nói và mốc thời gian | `[RISK]` | Soniox bật tách người (`soniox.ts:114`); mỗi đoạn có mốc, bấm nghe lại; sửa tay, thêm người (`sessions.ts`). Rủi ro: buổi 3 người ra 2 | Mẹo ghi âm (đã có `/help`), nhãn "nhận dạng không chắc" cho đoạn ngắn, gợi ý tách khi thấy một người nói quá dài |
| 1.6 Tóm tắt và đầu việc | `[DONE]` | `summarize.ts`, `asr-pipeline.ts`, `tasks.ts`; đã chạy thật | Đo chi phí thật mỗi buổi |
| 1.7 Đa ngôn ngữ | `[PARTIAL]` | Giao diện vi/en/ko; Soniox nhận diện ngôn ngữ từng đoạn; dịch tóm tắt thật (`translate-ai.ts`). Chưa phải 100 ngôn ngữ; phần Hàn trong buổi đa ngữ yếu (CER 31,9%, `docs/11`) | Mở rộng danh sách ngôn ngữ theo nhu cầu; dùng Scribe v3 làm dự phòng cho buổi nhiều tiếng Hàn |
| 1.8 Bot họp online | `[MISSING]` | Không có | Chặng sau; cần dịch vụ bên thứ ba hoặc bot riêng |
| 1.9 Sơ đồ tư duy | `[PARTIAL]` | Tab Hình có sơ đồ Mermaid và xuất ảnh (`visual-tab.tsx`, `mermaid-flow.tsx`, `export-image.ts`), nhưng `flow_mermaid` chỉ lấy từ fixture mẫu (`sessions.ts:258, 1401`) | Cho Gemini sinh Mermaid từ chủ đề và ý (một lần gọi phụ, có Zod) |
| 1.10 Slide | `[MISSING]` | Không có | Xuất từ chủ đề và ý ra slide; chỉ làm khi có người dùng hỏi |
| 1.11 Podcast, video ngắn | `[MISSING]` | Không có | Cần TTS; để sau |
| 1.12 Flashcards và câu đố | `[MISSING]` | Không có | Đầu ra JSON mới `flashcards` và `quiz` (mục 5.3), bắt đầu với gói Học sinh |

### 4.2 Trụ cột 2: Kiến trúc API kết nối hệ sinh thái

| Tính năng | Trạng thái | Hiện trạng trong code | Cần bổ sung gì |
| --- | --- | --- | --- |
| 2.1 Intent Router | `[MISSING]` | Không có | Bước phân loại ý định rồi xuất JSON theo schema (mục 5.2) |
| 2.2 Xuất JSON có cấu trúc | `[PARTIAL]` | Đã dùng `responseSchema` và Zod cho tóm tắt, hỏi đáp, dịch (`gemini.ts`, `summarize.ts`). Chưa có schema nghiệp vụ nào (chi tiêu, điểm ghim, vé, lịch trình). STT và LLM là hai bước tách rời | Thư viện schema theo ý định, có `schema_version` |
| 2.3 Geo-Voice Note (GPS) | `[MISSING]` | Không có `geolocation` trong mã; bảng `sessions` không có tọa độ | Cột tọa độ, xin quyền vị trí khi bắt đầu ghi, đóng dấu lúc bấm ghi |
| 2.4 Offline-first (IndexedDB + đồng bộ nền) | `[PARTIAL]` | Có phần khó nhất: lưu đoạn băng và ảnh vào IndexedDB, hàng chờ tải lên (`chunk-store.ts`, `photo-store.ts`, `upload-manager.ts`). Thiếu: service worker, Background Sync, hàng chờ cho việc AI, đọc ghi chú khi mất mạng | Service worker + manifest; hàng chờ có thứ tự; đồng bộ khi có mạng |
| 2.5 PWA cài được | `[MISSING]` | Chỉ có `app/icon.svg`; không có manifest, không có service worker | `app/manifest.ts`, biểu tượng nhiều cỡ, `display: standalone`, Share Target |
| 2.6 Webhook, deep link, API công khai | `[MISSING]` | Không có | Mục 5.2 (khóa API, tích hợp, hàng chờ giao webhook ký HMAC, deep link nhận `intent`) |
| 2.7 Nối app chia tiền (ChiaMoney) | `[MISSING]` | Không có | Intent `expense` + webhook tạo giao dịch nháp |
| 2.8 Nối Duongrung360 | `[MISSING]` | Không có | Intent `poi` + tọa độ (phụ thuộc 2.3) |
| 2.9 Nối phần mềm bán vé | `[MISSING]` | Không có | Intent `ticket_order` ra giỏ vé nháp, người dùng xác nhận |
| 2.10 Chia sẻ link xem tóm tắt | `[PARTIAL]` | Có trang `/p/[shareId]`, bảng `share_links`, giao diện chia sẻ; nhưng `remote.share.*` ném "chưa nối" (`remote/index.ts:408-420`) | Nối route thật (tạo, thu hồi, mật khẩu, hết hạn), rồi nút "Gửi Zalo" |

### 4.3 Trụ cột 3: Nhóm tính năng du lịch

| Tính năng | Trạng thái | Hiện trạng trong code | Cần bổ sung gì |
| --- | --- | --- | --- |
| 3.1 Trip Recap (nhật ký hành trình tự ghép GPS, ảnh) | `[MISSING]` | Có kho ảnh trong buổi ghi (`lib/record/photo-store.ts`) nhưng không có tọa độ, không có ghép chuyến | Cần 2.3 trước; thêm khái niệm "chuyến đi" (thư mục kèm khoảng thời gian) |
| 3.2 Phiên dịch hai chiều tại chỗ | `[MISSING]` | Chỉ dịch văn bản tóm tắt sau buổi (`translate-ai.ts`) | Cần STT thời gian thực và TTS; chặng sau |
| 3.3 Voice-to-Itinerary và báo giá nháp (đại lý) | `[MISSING]` | Không có mẫu cho đại lý du lịch | Mẫu nghề mới + schema `itinerary_quote` (mục 5.3) |
| 3.4 Bộ đàm AI (báo sự cố, rảnh tay) | `[MISSING]` | Có ghi âm một chạm (`record-screen.tsx`) nhưng không có nhấn giữ nói, không phân loại sự cố, không GPS | Intent `incident` + GPS + chế độ nhấn giữ |
| 3.5 Audio Guide đa ngôn ngữ | `[MISSING]` | Không có TTS | Dịch (đã có) + TTS + gắn QR; chặng sau |
| 3.6 Bản đồ nhiệt phản ánh, báo cáo BQL | `[MISSING]` | Có màn Tổng quan và màn nhóm, nhưng ở chế độ có tài khoản vẫn chưa nối (`remote/index.ts:31-33`) | Cần 2.3 và intent `incident`; tổng hợp theo tuần, tháng |

### 4.4 Trụ cột 4: Bộ khuôn mẫu chuyên ngành (Vertical Note Packs)

| Tính năng | Trạng thái | Hiện trạng trong code | Cần bổ sung gì |
| --- | --- | --- | --- |
| 4.1 Chọn vai trò (Persona Templates) | `[PARTIAL]` | 7 mẫu: họp điều hành, bác sĩ, bác sĩ SOAP, luật sư, sale BĐS, kiến trúc sư, công chứng (`fixtures/templates.json`); mẫu quyết định phần tóm tắt thật (`summarize.ts`, `templateById`). Người dùng bật tắt phần của mẫu chưa lưu được (`templates.ts` ghi chú) | Lưu tùy chỉnh mẫu; từ điển chuyên ngành theo mẫu; mẫu mới (đại lý du lịch, tâm lý, học sinh, nghiên cứu) |
| 4.2 Luật sư: dòng thời gian sự việc | `[PARTIAL]` | Mẫu có mục "Sự việc theo trình tự thời gian" và "Tài liệu cần bổ sung". Chưa có đối chiếu mâu thuẫn giữa các buổi | Tóm tắt xuyên buổi theo thư mục (đã có nền Hỏi AI thư mục) |
| 4.3 Luật sư: ẩn danh PII | `[MISSING]` | Không có che tên, CCCD, số tài khoản | Che trước khi gửi cho Gemini và khi xuất bản chia sẻ (mục 5.4) |
| 4.4 Bác sĩ: bệnh án SOAP | `[DONE]` | Mẫu `tpl-doctor-soap`: S, O, A, P | Chưa tự lọc hỏi thăm xã giao; đo độ đúng với bác sĩ thật |
| 4.5 Bác sĩ: "Lời dặn dễ hiểu" cho bệnh nhân, gửi Zalo | `[MISSING]` | Mẫu `tpl-doctor` có mục "Dặn dò" nhưng không có bản thứ hai ngôn ngữ đời thường | Đầu ra thứ hai `patient_instructions`; nút gửi Zalo (cần 2.10) |
| 4.6 Sale BĐS: Lead Card và nhắc chăm sóc | `[PARTIAL]` | Mẫu 6 mục (nhu cầu, ngân sách, băn khoăn, căn quan tâm, cam kết, bước tiếp theo) | Schema `lead_card` có điểm thích và chê, lịch nhắc tự tạo từ "bước tiếp theo" |
| 4.7 Sale BĐS: gắn GPS lô đất | `[MISSING]` | Như 2.3 | Như 2.3 |
| 4.8 Tâm lý: bảo mật, xóa băng gốc sau bóc băng | `[PARTIAL]` | Có hạn băng và cron dọn (`audio-expiry`), Soniox xóa dữ liệu phía họ sau khi lấy. Chưa có "xóa băng ngay sau bóc", chưa có lưu cục bộ, chưa có mẫu | Tùy chọn "xóa băng khi xong", mẫu tâm lý, thông báo rõ dữ liệu đi qua nhà cung cấp nào |
| 4.9 Tâm lý: sắc thái cảm xúc, từ khóa lặp xuyên buổi | `[MISSING]` | Không có. Lưu ý ranh giới trong `docs/06-roadmap.md`: không làm chấm độ tin cậy hay phát hiện nói dối | Chỉ làm mô tả trung thực theo lời nói; cần ý kiến chuyên môn và pháp lý trước |
| 4.10 Học sinh: flashcard, trắc nghiệm, sơ đồ, "giải thích lại phút 15" | `[MISSING]` | Không có. Hỏi AI trả lời theo bản chữ nên "giải thích lại" có thể làm gần như ngay bằng câu hỏi gợi ý | Mục 5.3; nút "Giải thích lại đoạn này" ở mỗi đoạn lời |
| 4.11 Nghiên cứu: tải hàng loạt, mã hóa chủ đề, gom trích dẫn | `[MISSING]` | Nhập file từng cái một; Hỏi AI thư mục (Pro) là nền | Nhập nhiều file, schema `thematic_codes`, gom trích dẫn theo chủ đề |

---

## 5. Đề xuất kiến trúc nâng cấp

Nguyên tắc: tận dụng đường ống đã có (`process` một bước mỗi lần, Gemini JSON + Zod, hạn mức đếm ở máy chủ, nhật ký không ghi nội dung); mọi thứ mới chạy theo cùng khuôn.

### 5.1 Schema (Drizzle, thêm cột và bảng, không đập bảng cũ)

```text
sessions            + lat double, lng double, alt_m real, heading_deg real,
                      geo_accuracy_m real, geo_captured_at timestamptz   (null nếu không cấp quyền)
                    + delete_audio_after_transcribe boolean default false (gói Tâm lý)
session_outputs     (mới) id, session_id FK, kind text,         -- summary | expense | poi | ticket_order |
                                                                -- incident | itinerary_quote | lead_card |
                                                                -- patient_instructions | flashcards | quiz | thematic_codes
                    schema_version int, payload jsonb, status text,  -- draft | confirmed | sent | failed
                    target text null, external_ref text null, created_at
integrations        (mới) id, workspace_id FK, kind text, endpoint_url text,
                    secret_hash text, scopes text[], enabled boolean, created_at
webhook_deliveries  (mới) id, integration_id FK, output_id FK, attempts int,
                    status text, response_code int null, next_retry_at timestamptz
api_keys            (mới) id, workspace_id FK, prefix text, key_hash text, scopes text[], last_used_at
transcript_segments + text_clean đã có; thêm confidence real null (nếu nhà cung cấp trả)
```

Dùng tiếp các bảng đã tạo mà chưa nối: `share_links`, `consent_receipts`, `audit_log`, `usage_counters`. Với bảng mới, bật RLS làm lớp phòng thủ thứ hai (R7).

### 5.2 API

| Endpoint | Việc | Ghi chú |
| --- | --- | --- |
| `POST /api/sessions/[id]/outputs` `{kind}` | Sinh một đầu ra có cấu trúc từ bản chữ, lưu `session_outputs` ở trạng thái `draft` | Theo khuôn `stepSummarizing`: Gemini JSON mode, Zod, đếm hạn mức, chặn trước khi gọi |
| `POST /api/intents/route` | Từ bản chữ ngắn (nói một câu) phân loại `intent` rồi trả JSON theo schema tương ứng | Một lần gọi cho cả hai việc (phân loại và trích xuất) để giảm chi phí |
| `POST /api/outputs/[id]/confirm`, `/send` | Người dùng xác nhận, rồi đẩy sang app đích | Mặc định luôn qua bản nháp, không tự gửi |
| `GET/POST /api/integrations` | Quản lý điểm nhận | Chặn SSRF: chỉ https, không IP nội bộ |
| `POST /api/cron/webhook-dispatch` | Giao webhook, thử lại tăng dần | Cần cron dày hơn (nâng Vercel Pro) hoặc đẩy theo yêu cầu |
| `GET /r?intent=expense&return=…` (deep link) | Mở app Note ở chế độ ghi nhanh kèm ngữ cảnh, xong quay về app gọi | Chỉ chấp nhận `return` thuộc danh sách tích hợp đã đăng ký |
| `app/manifest.ts` + service worker | Cài được, Share Target, hàng chờ offline | |

### 5.3 Prompt và JSON đầu ra (ví dụ, theo mẫu `responseSchema` đang dùng)

Bước làm sạch (`text_clean`), nên **gộp vào lần gọi tóm tắt** để không tăng số lần gọi: yêu cầu mô hình trả thêm danh sách `{segment_id, text_clean}` cho đoạn có thay đổi. Quy tắc: bỏ tiếng đệm và từ lặp; khi người nói tự sửa ("thứ Sáu, à nhầm, thứ Hai"), giữ giá trị cuối; **không đổi số liệu, tên riêng, ngày giờ khác**.

Chi tiêu (ChiaMoney):

```json
{
  "intent": "expense",
  "payer": "Hoàng",
  "total_amount": 1200000,
  "currency": "VND",
  "category": "an_uong",
  "participants": ["Hoàng", "Nam", "An", "Bình"],
  "splits": [{ "who": "Nam", "adjust_amount": -150000, "reason": "không uống bia" }],
  "needs_confirmation": ["participants"]
}
```

Điểm ghim (Duongrung360): `{ "intent":"poi", "type":"warning|narration", "text":"…", "lat":…, "lng":…, "alt_m":… }`.
Đơn vé: `{ "intent":"ticket_order", "adult":12, "child":3, "group_name":"…", "payment":"transfer" }`.
Lịch trình và báo giá: `{ "pax":…, "dates":{…}, "budget":…, "special_requests":["ăn chay"], "itinerary":[{day, items[]}] }`.
Flashcard: `{ "cards":[{ "q":"…", "a":"…", "timestamp_sec":… }] }` kèm mốc giây để bấm nghe lại.

Quy tắc chung: mọi trường người dùng chưa nói rõ phải để `null` và đưa vào `needs_confirmation`, không đoán. Giữ `temperature` thấp như hiện nay.

### 5.4 Tối ưu chi phí AI và bảo mật

**Chi phí**
- Chặn tổng phút theo tháng ở máy chủ (R2). Đặt trần chi tiêu tháng trên các khóa Soniox, Gemini (R3).
- Gộp làm sạch lời, mindmap và đầu ra có cấu trúc vào số lần gọi ít nhất; chỉ sinh đầu ra phụ khi người dùng bấm (theo yêu cầu), không sinh sẵn cho mọi buổi.
- Ghi đệm kết quả theo mã băm bản chữ; không gọi lại khi lời chưa đổi (đã làm một phần bằng cờ `transcript_stale`).
- Giữ Gemini bản nhẹ cho tác vụ cấu trúc; chỉ dùng mô hình mạnh cho gói cần độ đúng cao (bác sĩ, luật sư) sau khi đo.
- Đo và hiển thị giá thật mỗi buổi trong nhật ký (đếm token, không ghi nội dung) trước khi chốt giá gói.

**Bảo mật**
- Che PII trước khi gửi cho Gemini ở gói luật sư và tâm lý; ghi rõ trong đồng ý rằng âm thanh và chữ đi qua nhà cung cấp nước ngoài (Soniox, Google).
- Lưu `consent_receipts` thật (hiện chỉ có trong schema).
- Webhook ký HMAC, có `timestamp` chống phát lại; khóa API chỉ lưu băm; chặn SSRF; giới hạn tần suất theo người dùng.
- Dữ liệu vị trí là dữ liệu nhạy cảm: xin quyền rõ ràng, cho phép tắt, không đưa vào bản chia sẻ công khai.
- Thêm kiểm thử tự động cho mọi route mới theo khuôn "401 chưa đăng nhập, 403 người khác, 404 không tồn tại" (đã có mẫu ở `c1-edit-speaker.spec.ts`).

---

## 6. Lộ trình hành động và gợi ý chia GitHub Issues

### P0: Làm ngay (nền tảng, vá lỗi, chuẩn bị mời người dùng)

| Issue | Việc | Ghi chú |
| --- | --- | --- |
| P0-01 | Chặn tổng phút theo tháng ở máy chủ (presign và process) | R2 |
| P0-02 | Xoay các khóa đã lộ; đặt trần chi tiêu Soniox, Gemini | R3, R4 (việc của Hoàng) |
| P0-03 | Bước làm sạch thật cho "Bản gọn" và tự sửa câu, gộp vào lần gọi tóm tắt | R1, mục 1.1, 1.2 |
| P0-04 | PWA: `manifest`, biểu tượng, service worker, hàng chờ offline cho tải lên và việc AI | Mục 2.4, 2.5 |
| P0-05 | Nối chia sẻ link ở chế độ remote (tạo, thu hồi, hết hạn, mật khẩu) | Mục 2.10, R5 |
| P0-06 | Lưu biên nhận đồng ý và nhật ký thao tác vào DB | R6 |
| P0-07 | Gói mời thử: danh sách mời, màn quản trị gói, ẩn bảng giá, trang điều khoản, nút góp ý | Đã đề xuất 25/11 |
| P0-08 | Dọn nợ nhỏ: chuyển `GEMINI_API_KEY`, `GEMINI_MODEL` ra khu biến bắt buộc trong `.env.example`, font tự chứa, cảnh báo lint, đẩy workflow CI | R8, R9, R13 |
| P0-09 | Sinh sơ đồ Mermaid thật cho buổi thật, hoặc ẩn tab Hình khi chưa có | Mục 1.9 |

### P1: Tích hợp hệ sinh thái (giá trị cao nhất)

| Issue | Việc |
| --- | --- |
| P1-01 | Geo-Voice Note: cột tọa độ, xin quyền vị trí, đóng dấu khi bắt đầu ghi, hiển thị trên buổi |
| P1-02 | `session_outputs` và `POST /api/sessions/[id]/outputs` (khung chung, một `kind` đầu tiên) |
| P1-03 | Intent Router: `POST /api/intents/route` và 3 schema đầu (`expense`, `poi`, `incident`) |
| P1-04 | `integrations`, `webhook_deliveries`, ký HMAC, deep link `/r?intent=` |
| P1-05 | Nối ChiaMoney (tạo giao dịch nháp), rồi Duongrung360 (điểm ghim) |
| P1-06 | Mẫu và đầu ra cho đại lý du lịch (`itinerary_quote`) |
| P1-07 | Gói bác sĩ: `patient_instructions` song song với SOAP, nút gửi Zalo |
| P1-08 | Gói luật sư: che PII trước khi gọi AI và khi chia sẻ |
| P1-09 | Gói sale BĐS: `lead_card` có nhắc chăm sóc, gắn tọa độ |
| P1-10 | Nút "Gửi Zalo", tạo sự kiện Google Calendar từ việc có hạn |
| P1-11 | Lưu tùy chỉnh mẫu nghề của người dùng |
| P1-12 | Nhãn "nhận dạng người nói chưa chắc" và gợi ý tách người |

### P2: Mở rộng nâng cao

| Issue | Việc |
| --- | --- |
| P2-01 | Flashcard, trắc nghiệm, "giải thích lại đoạn này" (gói học sinh) |
| P2-02 | Nhập nhiều file, mã hóa chủ đề, gom trích dẫn (gói nghiên cứu) |
| P2-03 | Gói tâm lý: xóa băng sau bóc, lưu cục bộ tùy chọn, ý kiến chuyên môn trước khi làm phần cảm xúc |
| P2-04 | Trip Recap (chuyến đi = thư mục + GPS + ảnh) |
| P2-05 | Chế độ bộ đàm AI: nhấn giữ, rảnh tay, GPS, phân loại sự cố |
| P2-06 | Bản đồ nhiệt phản ánh và báo cáo tuần, tháng cho BQL |
| P2-07 | STT thời gian thực và phiên dịch hai chiều; Audio Guide TTS |
| P2-08 | Slide, podcast; bot họp online |
| P2-09 | Kho tri thức tích lũy hai tầng (đã ghi ở `docs/06-roadmap.md`) |
| P2-10 | Nâng Vercel Pro để cron 10 phút và giao webhook đúng hạn |

### Thứ tự đề xuất

1. P0-01, P0-02, P0-03, P0-07 trước khi mời người dùng thật (chi phí, bảo mật, chất lượng lõi).
2. P0-04, P0-05 song song (cài được, chia sẻ được: hai thứ người dùng dễ đòi đầu tiên).
3. P1-01, P1-02, P1-03, P1-04 theo thứ tự (GPS, khung đầu ra, router, webhook), rồi mới nối từng app đích.
4. Gói nghề (P1-07 đến P1-09) chọn một nghề có người dùng thử thật để đo, đừng làm cả ba cùng lúc.

---

*Ghi chú phương pháp: mọi nhận định "đã có" ở trên đối chiếu với tệp và hàm được nêu. Những chỗ không tìm thấy trong mã (GPS, manifest, service worker, webhook, Intent Router, PII) được ghi `[MISSING]`, dựa trên tìm kiếm toàn bộ `app/`, `lib/`, `components/`. Chưa chạy lại toàn bộ e2e trong lượt kiểm toán này; kết quả e2e lấy từ lần duyệt #99.*

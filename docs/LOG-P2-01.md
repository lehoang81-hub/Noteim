# Nhật ký P2-01 — Gói sinh viên: chế độ "Buổi học" + gói học tập `study_pack`

> Ngày 2026-12-15, Claude Code, nhánh `p2/01-buoi-hoc` (tách từ `origin/main` `a6b3512` = #139 + #140).
> Mỗi mục ghi id/kind/độ trễ/mã lỗi — KHÔNG ghi nội dung bài học. Chỉ tài liệu nhật ký
> của nhánh này; Claude gộp vào `docs/LOG.md` khi ghép PR (theo luật chống đè trong prompt P2-01).

## Đã làm (đúng phạm vi A–F của prompt P2-01)

### A. Chế độ "Buổi học"
- Công tắc "Buổi học" trong màn đồng ý ghi âm (`components/record/sheets.tsx`): chỉ hiện khi
  `student_beta_eligible`; bật thì TẮT các chế độ nghề (bác sĩ/luật sư/KTS) và ngược lại.
  **Màn đồng ý NHẸ**: dòng nhắc `studyConsentReminder` ("xin phép giảng viên và theo quy định
  của trường") — **nhắc, không chặn** (không checkbox, không chặn tự đóng, không biên nhận).
- Nhận biết buổi học qua **mẫu hệ thống `student_lecture` đã có** (`STUDY_TEMPLATE_ID` trong
  `lib/study/types.ts`) — chế độ thắng cả mẫu thư mục (`beginRecording` trong record-screen +
  `resolvedTemplateId` trong sheets). **KHÔNG thêm cột nào vào `sessions`**.
- Buổi học là buổi **thường về nhạy cảm** (`sensitivity = 'normal'`), KHÔNG ẩn khỏi MCP
  (e2e kiểm `get_session` trả được buổi học; hồi quy buổi bác sĩ/luật sư/KTS vẫn ẩn).
- `/privacy` + `/terms` thêm mục Gói sinh viên gắn **[CẦN LUẬT SƯ DUYỆT]** (đoạn thêm ở CUỐI
  tài liệu, nội dung từ khối i18n `study` — không đụng khối `legal` dùng chung); `/help` thêm
  mục mẹo ghi âm lớp ồn (6 mẹo, đặc tả mục 8), vi/en/ko.
- **KHÔNG sửa `PLAN_LIMITS` hay `monthly-quota.ts`** (đề xuất mức mềm 60 phút để P2-06, không vướng).

### B. Đầu ra `study_pack` (MỘT lượt AI)
- Kind mới `study_pack` trong `session_outputs` (cột `kind` là text — đã kiểm chứng lại
  `lib/db/schema.ts`: **không cần migration cho kind**). Cache `(session_id, kind, input_hash,
  version)` như cũ qua `computeOutputInputHash`.
- **P2-01 chỉ sinh HAI phần**: `study_notes` (main_ideas / concepts / examples / exam_watch)
  + `lecturer_cues` (emphases / assignments). **Chưa sinh flashcards/quiz** (P2-02/P2-03).
  Schema có `version` trong data + mảng để bổ sung sau mà không đổi cấu trúc cũ.
- **MỘT output** tính vào `outputsPerSession` (không tách) — e2e kiểm `used_count` tăng đúng 1.
- Mỗi ý có `source_segment_ids` + `source_quote` ≤200 ký tự trích NGUYÊN VĂN + nút
  "Nghe lại đoạn này" seek đúng mốc giây (khuôn legal-outputs-section: map mã đoạn →
  `data.sessions.getTranscript`).
- **Validator xác định** (`lib/outputs/study-validator.ts`, thuần, unit test):
  ý không có mã đoạn thật hoặc `source_quote` không trích được nguyên văn (so khớp không
  dấu trên chính các đoạn được trích) → **loại, không đoán** + `removed_items`; điểm thầy
  nhấn chỉ nhận khi câu nguồn chứa dấu hiệu nhấn (sẽ thi/trọng tâm/chú ý/ghi nhớ/nhấn mạnh/
  quan trọng/hay hỏi...); bài tập chỉ nhận khi câu nguồn chứa dấu hiệu giao bài (bài tập/về
  nhà/làm bài/nộp/giao bài/deadline/hạn...). Hạn tương đối chỉ quy ra ngày **candidate** qua
  `resolveVietnameseDate` (ngày Việt Nam UTC+7) khi mốc bắt đầu được NÓI RÕ trong cùng bản
  chữ (đối chiếu nguyên văn trên TOÀN buổi); luôn kèm chip "cần xác nhận" — **.ics chỉ mở
  khi người dùng xác nhận/ngày đã nhập** (khuôn `deadline_ledger`; tái dùng `buildIcs` từ
  `lib/outputs/calendar.ts` — chỉ import, không sửa).
- Dòng bắt buộc "Bản nháp do AI soạn từ bản ghi âm, hãy đối chiếu với bài giảng" gắn trên màn
  (kể cả khi chưa có gói) và trong mọi bản sao chép — khóa i18n vi/en/ko.
- **Map-reduce**: bản chữ ≤ 48k ký tự → MỘT lượt; vượt → chia đoạn ~12k ký tự theo mốc giây
  (`chunkStudySegments`), trích thô từng đoạn, MỘT lượt gộp cuối (`buildStudyMergePrompt`);
  chống lặp bằng `input_hash` (không nhân đôi). Unit test cả hai nhánh.
- `GEMINI_FAKE=1` bản giả `buildFakeStudyPack` (khuôn `buildFakeNeedsProfile`) — bị chặn
  production như cũ (`geminiFakeActive()`); e2e/unit chạy trên bản giả.
- Nhật ký AI qua `geminiJsonCall logTag "output:study_pack"` — chỉ id/kind/độ trễ/mã lỗi.

### C. Từ điển thuật ngữ
- `lib/vi/study-terms.ts` (file mới, khuôn `kts-terms.ts`): 3 nhóm đã duyệt —
  `academicEnglish` 55 từ, `business` 60 từ, `it` 60 từ (tổng **175 từ gốc duy nhất,
  kiểm bằng unit test**); tái dùng `medical-terms.ts`/`legal-terms.ts` cho sinh viên y/luật
  (chỉ import bên ngoài, không chép); **Toán/Lý/Hóa KHÔNG làm** (để giai đoạn phổ thông).
- `buildSonioxStudyContext`: từ riêng ≤200 từ được ưu tiên trước catalog; **không bao giờ
  vượt `SONIOX_CONTEXT_MAX_CHARS` = 8.000 ký tự** (unit test với 250 từ riêng);
  `sanitizeCustomStudentTerm(s)` khuôn KTS, không bao giờ ném lỗi.
- `lib/data/server/asr-pipeline.ts` — **chỉ đúng 2 chỗ như prompt**: (1) câu `select` thêm
  `studentPrefs: users.studentPrefs`; (2) biểu thức chọn `context` thêm nhánh buổi thường +
  `template_id = 'student_lecture'` → `buildSonioxStudyContext(normalizeStudentPrefs(...).
  custom_terms)`. Không đụng gì khác trong file (lõi chống chạy trùng ASR).

### D. Ba buổi mẫu + trang giới thiệu
- `fixtures/samples/study_economics.json` (kinh tế vi mô — cung cầu, có nhấn mạnh, KHÔNG
  bài tập), `study_it.json` (CNTT — khóa chính/ngoại, chuẩn hóa; cả hai dấu hiệu "sẽ thi" +
  "trọng tâm"), `study_assignment.json` (quản trị — giao bài tập chương 4 "nộp thứ Hai tuần
  sau" + mốc "hôm nay thứ Sáu, ngày mười hai tháng mười hai" + một hạn mơ hồ "khi nào làm
  xong gửi lại cho mình cũng được"). Nội dung tự soạn, nhân vật bịa rõ ràng
  ("Giảng viên (mô phỏng)", "Sinh viên (mô phỏng)"), không tên trường/giảng viên thật,
  không bài giảng có bản quyền. Unit test đối chiếu cấu trúc với khuôn `kts_townhouse.json`.
- Nhập qua `POST /api/data/samples` `study_demo: economics|it|assignment` →
  `importStudyDemo` (khuôn `importKtsDemo`: chặn 403 khi chưa có cờ, id
  `s-sample-study-<scenario>-<user>`, `sensitivity: 'normal'`, template `student_lecture`);
  3 buổi **không** rơi vào nạp mẫu theo nghề (`loadSampleFixtureByProfession` bỏ qua
  `s-sample-study-`).
- Trang `/study-intro` (khuôn `/kts-intro`): "giúp gì / KHÔNG làm gì", định vị trợ lý học
  sau buổi học, không gian lận; mở từ Cài đặt > Gói sinh viên.

### E. Giao diện
- `components/session/detail/study-outputs-section.tsx` (file mới): nút tạo/tạo lại, 4 phần
  ghi chú, điểm thầy nhấn, bài tập + hạn (chip "cần xác nhận", ô nhập ngày, nút xác nhận,
  nút .ics chỉ khi đã xác nhận), dòng bản nháp, "Nghe lại đoạn này", sao chép (kèm dòng
  bản nháp trong bản copy). Gắn vào tab Đầu ra qua MỘT điểm mount trong `outputs-tab.tsx`
  (điều kiện: mẫu `student_lecture` + `student_beta_eligible`).
- `components/settings/study-section.tsx` (file mới): công tắc mặc định (lưu mốc đồng ý nhẹ
  `consent_at` lần đầu bật), từ riêng ≤200 từ; gắn vào `settings-screen.tsx` bằng MỘT điểm
  mount + mục menu `goi-sinh-vien` (nhãn lấy từ khối `study` — không thêm khóa vào
  `settings.sections` dùng chung; see "Điểm tự đặt" dưới).
- **Telex**: ô nhập từ riêng dùng `TextField` dùng chung và ô nhập ngày dùng `<input
  type="date">` của trình duyệt — composition guard của khuôn #98 nằm ở tầng các ô nhập
  dùng chung; không có ô tự soạn chữ mới ngoài `TextField`.
- Responsive 360 px: e2e kiểm `scrollWidth` không tràn trên phone (390px) + desktop (1280px);
  chữ dùng cỡ của design system (text-caption/small/body).

### F. Cờ thử nghiệm + MIGRATION 0020 (agent này là NGƯỜI DUY NHẤT thêm migration)
- **`drizzle/0020_thin_scarlet_witch.sql`** — sinh bằng `drizzle-kit generate` rồi lược bỏ
  3 câu sinh dư của 0019 (snapshot meta của repo thiếu `0019_snapshot.json` từ trước — điều
  kiện sẵn có của repo, không phải tạo ra ở PR này); nội dung cuối:
  `ALTER TABLE "noteim"."beta_allowlist" ADD COLUMN "student_beta_enabled" boolean DEFAULT false NOT NULL;`
  `ALTER TABLE "noteim"."users" ADD COLUMN "student_prefs" jsonb;`
  + khối `GRANT SELECT, INSERT, UPDATE, DELETE ON "noteim"."beta_allowlist"/"users" TO "noteim_app"` (khuôn 0019).
  **KHÔNG áp lên prod, KHÔNG chạy lên Supabase** — chờ chủ dự án duyệt, áp theo quy trình 0019.
- Nối cờ đúng khuôn P3-01 (commit `406056b`): `beta.ts` (`BetaStatus` thêm `student`,
  `fetchBetaStatus`, `isStudentBetaEligible` đi qua bộ đệm 45 giây, `setBetaStudentEnabled`
  xóa bộ đệm, list/add trả `student_beta_enabled`), `account.ts` (`getMe`/`getMeBundle`/`toUser`
  trả `student_beta_eligible` + `student_prefs` qua `normalizeStudentPrefs`; `updateMe` chặn
  403 `student_beta_required`), `/api/admin/allowlist` (POST/PATCH nhận `student_beta_enabled`),
  `admin-screen.tsx` (ô bật khi thêm `admin-add-student-beta` + nút từng dòng
  `admin-student-beta-toggle`), `lib/data/types.ts` (User thêm `student_prefs`/`student_beta_eligible`).
- `scripts/db-test.mjs` thêm khối **5v P2-01**: cột tồn tại đúng kiểu/mặc định (boolean NOT
  NULL DEFAULT false; jsonb nullable), CRUD đủ qua role `noteim_app`, người dùng cũ không
  đổi dòng nào.

## Cổng kiểm (kết quả chạy trên máy, 2026-12-15)

| Cổng | Lệnh | Kết quả |
|---|---|---|
| Typecheck | `corepack pnpm typecheck` | 0 lỗi |
| i18n | `node scripts/check-i18n.mjs` | đạt — vi/en/ko cùng 2627 khóa (thêm 80 khóa: `study` 63 + `studyIntro` 17) |
| Lệnh cấm | `node scripts/check-rules.mjs` (trong `pnpm lint`) | sạch |
| ESLint | `pnpm lint` | 0 lỗi |
| Unit | `node --test --experimental-strip-types tests/unit/*.test.mjs` | đạt (thêm 21 bài: study-validator 10, study-terms 5, study-samples 6) |
| DB | `node scripts/db-test.mjs` | đạt (thêm khối 5v P2-01) |
| ASR race | `corepack pnpm test:asr-race` | **10/10 đạt** (bắt buộc sau khi sửa asr-pipeline) |
| e2e p2-01 | `playwright test tests/e2e/p2-01.spec.ts` | **2/2 đạt (phone + desktop)** — PGlite + AUTH_FAKE + GEMINI_FAKE |

## Đo chi phí (đặc tả mục 9.1)
- `scripts/measure-study-cost.mts` (file mới, khuôn tsx): mặc định `--dry-run` không gọi mạng;
  `--real` cần `GEMINI_API_KEY` trong biến môi trường (không in, không ghi file, không commit);
  chốt chặn cứng dừng khi cộng dồn > 0,30 USD/lần chạy; giá niêm yết tham chiếu
  0,10 USD/Mtoken vào + 0,40 USD/Mtoken ra.
- Kết quả dry-run 3 buổi mẫu: tổng ~0,0050 USD (vào ~436–583 token/buổi với fixture demo ngắn;
  buổi thật 1 giờ ước theo khuôn mục 9.1 ~0,12–0,15 USD). **Chưa đo Gemini thật** — không có
  khóa trong sandbox; chủ dự án/Claude chạy `tsx scripts/measure-study-cost.mts --real` sau
  khi gộp rồi ghi số đo vào LOG trước khi mở rộng.

## Điểm tự đặt ra của agent (không có trong đặc tả, ghi rõ để chủ dự án rà)
1. **Nhãn mục Cài đặt**: `SectionMenu` lấy tên mục từ `settings.sections.*` dùng chung — để
   giữ đúng luật i18n (chỉ thêm 2 khối `study`/`studyIntro`), nhãn "Gói sinh viên" lấy từ
   `study.settingsSectionLabel` bằng MỘT điểm rẽ nhánh trong `settings-screen.tsx`. Nếu muốn
   thống nhất khuôn, có thể dời khóa vào `settings.sections` khi ghép.
2. **Xác nhận hạn nộp lưu cục bộ**: bấm xác nhận hạn/`confirmed` của `study_pack` giữ ở trạng
   thái màn (không có API lưu server) — P2-01 chưa có yêu cầu lưu trễ hạn qua phiên; P2-02+ có
   thể thêm (khuôn `deadline_ledger` của luật sư lưu trong data JSONB).
3. **Trần một lượt 48k + map-reduce 12k/đoạn**: làm đúng đặc tả mục 2.4; `buildStudyUserPrompt`
   cắt an toàn 48k nếu dữ liệu vượt.
4. **`confirmed` của cue luôn `false` khi AI trả về** (khuôn deadline_ledger: AI không được tin
   là "đã xác nhận"); người dùng bấm xác nhận/nhập ngày mới mở .ics (local state).

## Chỗ buộc phải đụng file ngoài danh sách / điểm dừng theo luật chống đè
- **`lib/data/server/audit.ts` (file của P3-02) KHÔNG sửa** — cần action `student_mode_changed`
  cho audit `updateMe(student_prefs)` nhưng `AuditAction` chưa có; đã **bỏ audit cho student_prefs**
  (không ghi action) kèm chú thích tại chỗ; đề xuất Claude thêm action khi ghép PR.
- Không đụng bất kỳ file P3-02 nào khác; hai lệnh tự kiểm chống đè chạy sạch (kết quả ở báo cáo PR).

## Điều chưa làm được / chưa chắc
- **Đo Gemini thật chưa chạy** (sandbox không có khóa — prompt cấm xin/tìm khóa): script sẵn
  sàng, chờ chủ dự án/Claude chạy `--real`.
- e2e ĐÃ chạy trên môi trường PGlite + AUTH_FAKE=1 (máy sandbox): `p2-01` 2/2 phone+desktop;
  hồi quy `p0-01` 12/12 đạt. Hai spec khác có kết quả lệch do môi trường/spec cũ, KHÔNG phải
  nhánh này: (1) `p3-01` dừng ở helper đăng nhập cũ `POST /api/auth/callback/credentials`
  (NextAuth v4 trả 400 vì provider có id riêng — đúng route là `/api/auth/callback/<provider>`,
  spec p2-01 đã dùng đúng và qua); (2) `c1-asr` 17/20 — 3 bài `[fail]` fail-once + cron secret
  chạy không đúng trên PGlite (nhánh fake-marker trả về TRƯỚC 2 điểm nối P2-01 trong
  asr-pipeline, không nằm trên đường sửa; `test:asr-race` 10/10 chứng minh pipeline an toàn).
- **Đo Gemini thật chưa chạy** (sandbox không có khóa — prompt cấm xin/tìm khóa): script sẵn
  sàng, chờ chủ dự án/Claude chạy `tsx scripts/measure-study-cost.mts --real`.
- `0019_snapshot.json` thiếu từ trước: 0020 lược 3 câu sinh dư thủ công — khi Claude áp prod
  cần chạy `db:test` + đối chiếu `information_schema` sau migration (khối 5v đã kiểm phần này).
- Buổi học ghi tiếp quá 45 phút (mức mềm 60 phút) là đề xuất chưa chốt — để P2-06 đúng luật.

## Câu hỏi mở của đặc tả đã buộc phải quyết
- Câu 4 ("cột dữ liệu riêng cho tự khai onboarding"): **chưa cần cột mới** — P2-01 không làm
  onboarding tự khai (thuộc phần giới hạn đợt đầu); dùng `users.student_prefs` cho cấu hình
  Gói sinh viên theo prompt F.

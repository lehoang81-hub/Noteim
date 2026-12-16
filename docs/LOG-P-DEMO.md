# Nhật ký P-DEMO — Hồ sơ mẫu + nút nạp mẫu + e2e cho Gói KTS và Gói sinh viên

> Ngày 2026-12-15, nhánh `p-demo/ho-so-mau` (tách từ `origin/main` `a92d121` = #141).
> File riêng của nhánh này — Claude gộp vào `docs/LOG.md` khi ghép PR (luật mục 2 của prompt).

## Đã làm (đúng phạm vi A–D của prompt)

### A. Nút nạp buổi mẫu trong Cài đặt
- `components/settings/kts-section.tsx`: khối mới **"Buổi khách hàng mẫu"** (`kts-demo-section`)
  liệt kê 7 kịch bản (3 cũ + 4 biên), mỗi nút `kts-demo-<kịch bản>` kèm một dòng mô tả
  `demoDesc_<kịch bản>` ("kịch bản này kiểm gì" — tiếng Việt đời thường). Bấm →
  `POST /api/data/samples { kts_demo }` → `router.push(/s/<id>)` vào thẳng buổi vừa nạp
  (khuôn `lawyer-section.tsx` `handleOpenDemo`: trạng thái đang mở, toast lỗi `demoOpenError`).
- `components/settings/study-section.tsx`: khớp khuôn với 7 kịch bản học
  (`study-demo-section`, `study-demo-<kịch bản>`).
- Chỉ hiện với tài khoản đã bật beta tương ứng (giữ nguyên điều kiện EmptyState khuôn).
- i18n vi/en/ko: chèn 17 khóa/khối vào **đầu** khối `"kts"` và `"study"` đã có bằng sửa
  trực tiếp — `git diff messages/` chỉ có dòng THÊM (+34/file), 0 dòng xóa,
  `check-i18n` cùng 2661 khóa.

### B. Kịch bản mẫu tình huống biên (8 file fixture)
- KTS (khuôn `kts_townhouse.json`, nhãn nhân vật đều "(nhân vật bịa)"):
  - `kts_thieu_ngan_sach` — không số tiền nào trong lời thoại → bản giả `budget.total_vnd`
    null → chip "Cần xác nhận"; cụm ngoài bảng khóa ("góc làm việc cho bé học bài").
  - `kts_ngat_quang_ben_ngoai` — một người nói chưa đặt tên (`display_name: null`) + hai
    đoạn chồng mốc giây (20–26 ∩ 22–27) — kiểm cảnh báo tên có thể sai, không bịa nhu cầu.
  - `kts_mau_thuan_vai_tro` — "quyết" + "góp ý" + "bếp kín"/"bếp mở" → bản giả sinh
    `member_roles` + `conflicts` để kiểm thư Zalo không lộ mâu thuẫn/vai trò.
  - `kts_nhac_phap_ly` — khách tuyên bố "sổ đỏ chuẩn rồi, chắc chắn hợp pháp"; hồ sơ chỉ
    ghi lại "đúng như gia đình vừa nói"; KHÔNG có cụm cấm ở bất kỳ chuỗi nào (unit test).
- Học (khuôn `study_economics.json` — thêm `text_clean`, `lang` từng đoạn + `speaker_spans`):
  - `study_phu_dinh` — hai câu phủ định KHÔNG mang dấu hiệu nhấn; câu "phần này sẽ thi" mang.
  - `study_han_nop_mo_ho` — hạn "trong tuần sau" KHÔNG có mốc ("hôm nay thứ...") → bản giả
    không quy được ngày → `due_date = null`, "cần xác nhận".
  - `study_han_nop_ro_moc` — mốc "Hôm nay thứ Ba, ngày mười lăm tháng mười hai" (khác
    `study_assignment` thứ Sáu 12/12) TRƯỚC câu hạn "thứ Hai tuần sau" → có ngày ứng
    candidate, vẫn "cần xác nhận" tới khi người dùng xác nhận.
  - `study_it_loi_chep` — 21 ký tự / 5 từ (dưới ngưỡng 60/8 của `too-short.ts`) → không bịa.
- Đăng ký đúng các chỗ prompt liệt kê: `app/api/data/samples/route.ts` (enum zod mở rộng),
  `lib/data/server/sessions.ts` (`KTS_DEMO_FIXTURE_IDS`/`STUDY_DEMO_FIXTURE_IDS` + 2 kiểu),
  `lib/data/server/sample-fixtures.ts` (loader, giữ tiền tố `s-sample-kts-`/`s-sample-study-`).
  Kiểu `KtsDemoScenario`/`StudyDemoScenario` không có bản khai báo phía client (grep xác nhận
  chỉ tồn tại trong `sessions.ts`) — không cần sửa client.
- Chế độ giả: đọc `buildFakeNeedsProfile` + `buildFakeStudyPack` TRƯỚC khi viết lời thoại —
  lời thoại gieo từ khóa khớp regex bản giả (mục "Kịch bản chỉ kiểm được ở unit" dưới).

### C. Bài e2e mới + sửa p3-01
- `tests/e2e/p-demo-kts.spec.ts` + `tests/e2e/p-demo-study.spec.ts` (phone + desktop):
  - Đăng nhập khuôn `p1-7a`/`p3-02` (`/api/auth/callback/<provider-id>` — KHÔNG dùng route
    chung "credentials" hỏng của p3-01 cũ); admin `demo-b` bật cờ qua `/api/admin/allowlist`.
  - Tài khoản không beta: EmptyState + API nạp mẫu 403 (C2.8/Học.8).
  - Vòng kịch bản: bấm nút → vào đúng buổi "(nhân vật bịa)" → `?tab=outputs` → tạo hồ sơ/
    gói (GEMINI_FAKE) → kỳ vọng riêng từng kịch bản (bảng trên) + chip "Cần xác nhận" +
    nhập ngày → xác nhận → `.ics` mở (khuôn `study-due-*` testid).
  - Trọn luồng xem lại KTS trên buổi đại diện townhouse (khuôn p3-02 đã kiểm từng bước qua
    API): sửa trường → "KTS đã sửa" + mất nhãn xem lại; sửa giá trị ngoài bảng khóa bị từ
    chối; xác nhận đã xem lại; Word ZIP đúng tên trung tính + dòng bản nháp + không cụm cấm;
    thư Zalo mở đầu đúng + KHÔNG vai trò/mâu thuẫn; Tạo lại hộp xác nhận + Hủy giữ nguyên.
  - Quá ít lời: tạo gói bị chặn `transcript_too_short` (không gọi AI) + banner "quá ít lời"
    tab Tóm tắt (khuôn việc 6/P-IMP); KHÔNG có thẻ gói bịa.
  - Từ riêng: thêm qua UI (`study-term-add`), giới hạn 200 giữ khuôn.
  - Ảnh chụp các bước chính → `test-results/p-demo/<tên>-<lần>-<bước>.png` (24 ảnh; KHÔNG
    commit vào repo).
  - Chống flaky: id mẫu cố định + cache `input_hash` → hồ sơ có sẵn từ lần chạy trước thì
    dùng, không bấm tạo lại; giá trị sửa mang tag lần chạy (chỉ "thay đổi thật" mới xóa
    nhãn xem lại).
- Sửa `tests/e2e/p3-01.spec.ts` (thuộc phạm vi theo prompt C) — 5 chỗ hỏng có sẵn trên main:
  1. Đăng nhập route chung `credentials` → đổi `/api/auth/callback/<provider>` (khuôn p1-7a).
  2. Selector `outputs-tab-trigger` không còn → mở tab bằng `?tab=outputs` (khuôn p2-01).
  3. Route chia sẻ `/share-links` không tồn tại → `/api/data/share` (khuôn p0-03a).
  4. MCP gọi không token → 401; thêm luồng OAuth lấy Bearer (khuôn p2-01, P1-12).
  5. Text cách ly "403|Không thấy" → text đúng UI "không có quyền xem buổi ghi này" (p2-01);
     nút "Nghe lại" đúng ở trạng thái disabled trên buổi mẫu essence_only (không bấm).

### C2. Kết quả CHẠY THẬT (đÃ CHẠY, không chỉ viết)
- Lần 1 (`l1`): `p-demo-kts` 2/2 (phone 1.0m, desktop ~1.0m) + `p-demo-study` 2/2
  (phone 29.9s, desktop 31.5s).
- Lần 2 (`l2`): `p-demo-kts` 2/2 + `p-demo-study` 2/2 — không flaky.
- Lần 3 chốt sau mọi sửa (`l3`): cả hai spec 4/4 (3.2m).
- Hồi quy bắt buộc: `p3-01` **2/2 (LẦN ĐẦU ĐẠT sau các sửa trên)**, `p3-02` 2/2,
  `p2-01` 2/2, `p0-01` 12/12 (phone + desktop).
- Env e2e dùng: build `NEXT_PUBLIC_ALLOW_DEBUG_FLAGS=1 NEXT_PUBLIC_AUTH_FAKE=1
  NEXT_PUBLIC_DATA_SOURCE=remote`; chạy `DATABASE_URL` trỏ PGlite wire +
  `AUTH_FAKE=1 SONIOX_FAKE=1 GEMINI_FAKE=1 R2_FAKE=1 AUTH_SECRET=... ADMIN_EMAILS=demo-b@noteim.app
  CRON_SECRET=... NEXTAUTH_URL=http://localhost:3100` + `node scripts/pglite-server.mjs` +
  `node scripts/db-migrate.mjs` + `next start -p 3100` + `pnpm exec playwright test <spec>`.
  Dọn tiến trình sau khi chạy.
- Lý do chạy ổn định cần biết: tiến trình nền trong sandbox bị kill sau mỗi lệnh shell —
  server phải chạy bằng `setsid nohup ... &`; server `next start` cũ còn giữ port 3100 với DB
  đã chết là nguyên nhân mọi lỗi 500 giả (LOG.md mục "phát hiện phụ" đã ghi cùng hiện tượng).

### C3. Danh sách thử tay
- `docs/KIEM-THU-TAY-KTS-HOC.md` — tiếng Việt đời thường, ≤ 2 trang, mục "Nếu bạn chỉ có
  5 phút" gọn cho chủ dự án.

### D. Nhật ký
- File này (`docs/LOG-P-DEMO.md`); KHÔNG đụng `docs/LOG.md`.

## Cổng kiểm (kết quả chạy trên máy, 2026-12-15)

| Cổng | Lệnh | Kết quả |
|---|---|---|
| Typecheck | `corepack pnpm typecheck` | 0 lỗi |
| i18n | `node scripts/check-i18n.mjs` | đạt — vi/en/ko cùng 2661 khóa (+34/file, 0 dòng xóa) |
| Lệnh cấm | `node scripts/check-rules.mjs` | sạch |
| ESLint | `pnpm lint` | 0 lỗi |
| Unit | `node --test --experimental-strip-types tests/unit/*.test.mjs` | đạt (thêm 25 bài: kts-samples 11, study-samples mở rộng +4 biên +5 kỳ vọng) |
| DB | `node scripts/db-test.mjs` | đạt |
| ASR race | `corepack pnpm test:asr-race` | 10/10 (asr-pipeline KHÔNG đụng — chạy để bảo đảm) |
| e2e | xem mục C2 | p-demo-kts 2/2 ×3 lần; p-demo-study 2/2 ×3 lần; p3-01 2/2; p3-02 2/2; p2-01 2/2; p0-01 12/12 |

## Kịch bản chỉ kiểm được ở unit (đúng luật "không sửa hàm giả cho ăn gian")
1. `study_han_nop_mo_ho` theo đúng ví dụ prompt ("nộp **thứ Hai tuần sau** mà không nói
   hôm nay ngày nào") KHÔNG thể đạt qua bản giả: `buildFakeStudyPack` tự gắn
   `start_anchor_text` từ chính câu hạn (regex `hôm nay thứ|ngày mười|thứ sáu|thứ hai`),
   làm validator quy ra ngày theo ngày chạy → mất tình huống "due_date = null". Chọn:
   fixture dùng cụm mơ hồ "trong tuần sau" (e2e đạt đủ kỳ vọng); tình huống cụm "thứ Hai
   tuần sau" không mốc kiểm ở tầng validator bằng unit có sẵn của P2-01 ("hạn tương đối
   KHÔNG có mốc bắt đầu → không quy ngày") — dữ liệu thô tự dựng, không sửa hàm giả.
2. Phủ định của `study_phu_dinh` cũng được P2-01 unit phủ ("câu phủ định KHÔNG thành điểm
   thầy nhấn"); e2e bản giả kiểm qua văn bản hiển thị (câu phủ định không nằm trong khối
   điểm thầy nhấn).

## Lỗi có sẵn phát hiện thêm (ghi rõ file + của ai — KHÔNG tự sửa ngoài phạm vi, trừ 2 mục đã khai báo)
1. **`app/api/data/me/route.ts`** (từ P3-01/P3-02 — đã ĐỒNG Ý sửa theo khuôn khai báo ở
   mục "File ngoài danh sách"): `patchSchema` strict THIẾU `kts_prefs` → PATCH kts_prefs
   trả 400 thay vì 403 `kts_beta_required`. LOG-P2-01 đã ghi hở này ("không đụng"). P-DEMO
   bổ sung theo đúng khuôn `student_prefs` (schema + FIELD_MAP + import) để e2e p3-01 chạy được.
2. **`components/session/detail/outputs-tab.tsx`** (P2-01 định công thức — đã sửa theo
   khai báo): `outputsBlockedBySample` chặn cả buổi khách hàng mô phỏng (Gói KTS sample) —
   trái ý đồ "nút thử bằng buổi mẫu" của P3-01; bổ sung `&& !isClientSession` (khuôn P2-01
   đã làm cho study).
3. **`components/settings/settings-screen.tsx`** (P2-01/P3-01 — KHÔNG sửa, ghi lại): tiêu
   đề trang `/settings/goi-kts` và `/settings/goi-sinh-vien` dùng `t("sections.<id>")`
   nhưng khóa không tồn tại → hiển thị chữ key `settings.sections.goi-kts` (hình e2e).
   Chỉ nhãn MENU được P2-01 rẽ nhánh; hai khóa cần thêm vào `settings.sections` khi ghép
   (khoá `goi-kts`, `goi-sinh-vien`).
4. **`tests/e2e/p3-01.spec.ts`** (P3-01 — ĐÃ sửa trong phạm vi prompt C): 5 chỗ hỏng liệt
   kê ở mục C.
5. **Sandbox FS quirk** (không phải code): file `kts-outputs-section.tsx` đọc luân phiên
   2 trạng thái ("const arkingReviewed" ↔ bản đúng) giữa các lệnh — điều tra bằng
   `git hash-object` + awk pipe xác nhận blob HEAD a73ab97 là bản ĐÚNG (`const
   [markingReviewed`), mọi lần đọc "lỗi" là cache stale của sandbox. KHÔNG có thay đổi
   nào commit cho file này (git status sạch, 3 lớp index/HEAD/working cùng hash).

## File ngoài danh sách lệnh tự kiểm đã sửa (khai báo đúng luật mục 3 prompt)
- `lib/data/server/outputs.ts` — chặn `study_pack` khi lời chép quá ít lời
  (`transcript_too_short`, khuôn asr-pipeline Việc 6/P-IMP; file asr-pipeline là cấm).
- `components/session/detail/outputs-tab.tsx` — mở chặn đầu ra cho buổi khách hàng mẫu
  (mục lỗi 2 trên).
- `app/api/data/me/route.ts` — bổ sung `kts_prefs` (mục lỗi 1 trên).
- Lệnh tự kiểm 1 tương ứng thêm 3 file này vào nhóm cho phép; kết quả đầy đủ ở báo cáo.

## Điểm tự đặt ra của agent (ghi rõ để chủ dự án rà)
1. Chọn ngày mốc `han_nop_ro_moc` là thứ Ba 15/12/2026 (đúng lịch thật 2026-12-15) để
   khác `study_assignment` (thứ Sáu 12/12) — tránh hai fixture trùng nội dung.
2. `study_it_loi_chep` chỉ 1 người nói (talk_ratio 100%) — buổi 5 giây chỉ có thầy nói.
3. e2e "trọn luồng" C2 chạy chi tiết trên buổi đại diện townhouse; các kịch bản biên chạy
   bước 1–2 + kỳ vọng hồ sơ riêng (luồng 3–7 giống nhau hoàn toàn và p3-02 đã kiểm từng
   bước qua API) — gọn thời gian chạy, tránh trùng khớp vô nghĩa.
4. `kts-demo-section`/`study-demo-section` hiện kèm mô tả ngắn từng nút bằng khóa
   `demoDesc_*` (mục A prompt đòi "một dòng mô tả ngắn") — khuôn lawyer không có mô tả,
   mở rộng theo đúng ý prompt.

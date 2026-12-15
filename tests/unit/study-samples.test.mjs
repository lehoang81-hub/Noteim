/**
 * P2-01 — Unit test 3 buổi mẫu study_*.json: cấu trúc khớp khuôn
 * kts_townhouse.json (cùng tập key, đủ nhân vật bịa) và có câu giao bài/hạn
 * nguyên văn cần cho e2e + validator. Kiểm thủ công để tránh alias "@/lib"
 * (lib/data/types.ts dùng path alias, không chạy được qua node --test trực tiếp).
 * Chạy: node --test --experimental-strip-types tests/unit/study-samples.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const NAMES = ["study_economics", "study_it", "study_assignment"];
const BASE = JSON.parse(readFileSync(new URL("../../fixtures/samples/kts_townhouse.json", import.meta.url), "utf-8"));
const BASE_DETAIL_KEYS = Object.keys(BASE.detail);

function load(name) {
  return JSON.parse(readFileSync(new URL(`../../fixtures/samples/${name}.json`, import.meta.url), "utf-8"));
}

for (const name of NAMES) {
  test(`fixture ${name} khớp cấu trúc khuôn kts_townhouse.json`, () => {
    const fx = load(name);
    const detailKeys = Object.keys(fx.detail);
    assert.deepEqual(
      [...detailKeys].sort(),
      [...BASE_DETAIL_KEYS].sort(),
      `key lệch — thiếu ${BASE_DETAIL_KEYS.filter((k) => !detailKeys.includes(k))}, thừa ${detailKeys.filter((k) => !BASE_DETAIL_KEYS.includes(k))}`,
    );
    assert.equal(fx.detail.is_sample, true);
    assert.equal(fx.detail.template_id, "student_lecture");
    assert.equal(fx.detail.is_privileged, false);
    assert.equal(fx.detail.user_id, "u-hoang");
    assert.equal(fx.transcript.length >= 12, true);
    assert.equal(fx.transcript[0].start_sec, 0);
    assert.equal(fx.detail.duration_sec, fx.transcript[fx.transcript.length - 1].end_sec);
    // Mỗi đoạn đủ ít nhất các key gốc của khuôn (thêm lang/text_clean được — importer đọc được)
    const segKeys = Object.keys(BASE.transcript[0]).sort();
    for (const seg of fx.transcript) {
      const keys = Object.keys(seg).sort();
      for (const k of segKeys) {
        assert.ok(keys.includes(k), `thiếu key đoạn: ${k}`);
      }
    }
    const speakers = fx.detail.speakers.map((s) => s.display_name);
    assert.deepEqual(speakers, ["Giảng viên (mô phỏng)", "Sinh viên (mô phỏng)"]);
    assert.equal(fx.detail.title.includes("mô phỏng (nhân vật bịa)"), true, "tên bịa rõ ràng");
  });
}

test("study_economics: có nhấn mạnh, KHÔNG có bài tập/hạn", () => {
  const fx = load("study_economics");
  const all = fx.transcript.map((s) => s.text).join(" ");
  assert.match(all, /trọng tâm chương này/);
  assert.doesNotMatch(all, /bài tập|nộp/i);
});

test("study_it: có cả hai dấu hiệu nhấn (sẽ thi + trọng tâm)", () => {
  const fx = load("study_it");
  const all = fx.transcript.map((s) => s.text).join(" ");
  assert.match(all, /sẽ thi/);
  assert.match(all, /trọng tâm/);
});

test("study_assignment: câu giao bài + mốc bắt đầu + hạn mơ hồ NGUYÊN VĂN", () => {
  const fx = load("study_assignment");
  const texts = fx.transcript.map((s) => s.text);
  assert.ok(
    texts.some((t) => t.includes("về nhà làm bài tập chương 4, nộp cho mình thứ Hai tuần sau")),
    "câu giao bài nguyên văn",
  );
  assert.ok(
    texts.some((t) => t.includes("hôm nay thứ Sáu, ngày mười hai tháng mười hai")),
    "mốc bắt đầu nói rõ",
  );
  assert.ok(texts.some((t) => t.includes("khi nào làm xong gửi lại cho mình cũng được")), "hạn mơ hồ không ngày");
  const all = texts.join(" ");
  assert.match(all, /lead time|inventory|supply chain/);
});

/* ---------- P-DEMO: 4 buổi học tình huống biên (nhân vật bịa) ---------- */

const DEMO_NAMES = ["study_phu_dinh", "study_han_nop_mo_ho", "study_han_nop_ro_moc", "study_it_loi_chep"];

for (const name of DEMO_NAMES) {
  test(`P-DEMO fixture ${name} khớp cấu trúc khuôn study_economics.json (khuôn học)`, () => {
    const fx = load(name);
    const KEYS = Object.keys(load("study_economics").detail).sort();
    assert.deepEqual(Object.keys(fx.detail).sort(), KEYS, "key detail lệch khuôn study");
    assert.equal(fx.detail.is_sample, true);
    assert.equal(fx.detail.template_id, "student_lecture");
    assert.equal(fx.detail.is_privileged, false);
    assert.equal(fx.detail.user_id, "u-hoang");
    assert.equal(fx.detail.title.includes("mô phỏng (nhân vật bịa)"), true, "tên bịa rõ ràng");
    assert.equal(fx.detail.speaker_spans.length >= 1, true, "speaker_spans phải dựng theo khuôn study");
    assert.equal(fx.detail.duration_sec, fx.transcript[fx.transcript.length - 1].end_sec);
    // Khuôn học bắt buộc: mỗi đoạn có text_clean + lang (như study_economics)
    for (const seg of fx.transcript) {
      assert.equal(typeof seg.text_clean, "string", "thiếu text_clean");
      assert.equal(seg.text_clean.length > 0, true, "text_clean rỗng");
      assert.equal(seg.lang, "vi", "thiếu lang vi");
    }
    // speaker_spans phủ đúng mốc transcript (ghép đoạn liên tiếp cùng người nói)
    const first = fx.detail.speaker_spans[0];
    const last = fx.detail.speaker_spans[fx.detail.speaker_spans.length - 1];
    assert.equal(first.start_sec, fx.transcript[0].start_sec);
    assert.equal(last.end_sec, fx.transcript[fx.transcript.length - 1].end_sec);
  });
}

test("P-DEMO study_phu_dinh: phủ định không mang dấu hiệu nhấn; câu 'sẽ thi' mang dấu hiệu", () => {
  const fx = load("study_phu_dinh");
  const texts = fx.transcript.map((s) => s.text);
  const negatives = texts.filter((t) => /không quan trọng|không cần lưu ý/i.test(t));
  assert.equal(negatives.length >= 2, true, "đủ hai câu phủ định NGUYÊN VĂN");
  const negMarkers = negatives.filter((t) => /sẽ thi|trọng tâm|chú ý|ghi nhớ|nhấn mạnh/i.test(t));
  assert.deepEqual(negMarkers, [], "câu phủ định KHÔNG được chứa dấu hiệu nhấn (bản giả khớp theo regex dấu hiệu)");
  assert.ok(texts.some((t) => /phần này sẽ thi/i.test(t)), "câu thầy nhấn 'sẽ thi' nguyên văn");
});

test("P-DEMO study_han_nop_mo_ho: hạn mơ hồ KHÔNG có mốc ngày hôm nay (bản giả không quy được ngày)", () => {
  const fx = load("study_han_nop_mo_ho");
  const texts = fx.transcript.map((s) => s.text);
  const all = texts.join(" ");
  assert.match(all, /bài tập|nộp/i, "có câu giao bài (dấu hiệu bản giả nhận diện)");
  assert.match(all, /tuần\s*sau/i, "hạn tương đối mơ hồ");
  assert.doesNotMatch(all, /hôm nay thứ|ngày mười|thứ sáu|thứ hai/i, "KHÔNG được có cụm mốc (regex mốc của bản giả sẽ bắt 'thứ Hai' trong chính câu hạn)");
});

test("P-DEMO study_han_nop_ro_moc: mốc ngày hôm nay NGUYÊN VĂN trước câu hạn 'thứ Hai tuần sau'", () => {
  const fx = load("study_han_nop_ro_moc");
  const texts = fx.transcript.map((s) => s.text);
  assert.ok(
    texts.some((t) => /hôm nay thứ Ba, ngày mười lăm tháng mười hai/i.test(t)),
    "mốc hôm nay nguyên văn (khác study_assignment: thứ Ba 15/12)",
  );
  assert.ok(
    texts.some((t) => t.includes("nộp cho mình thứ Hai tuần sau")),
    "câu giao bài + hạn 'thứ Hai tuần sau' nguyên văn (bản giả khớp regex hạn này)",
  );
  assert.ok(
    texts.findIndex((t) => /hôm nay thứ Ba/i.test(t)) < texts.findIndex((t) => t.includes("nộp cho mình thứ Hai tuần sau")),
    "mốc phải NÓI TRƯỚC câu hạn",
  );
});

test("P-DEMO study_it_loi_chep: dưới ngưỡng quá ít lời (60 ký tự / 8 từ)", () => {
  const fx = load("study_it_loi_chep");
  const all = fx.transcript.map((s) => s.text).join(" ");
  assert.equal(all.trim().length < 60, true, `chỉ ${all.trim().length} ký tự — phải dưới 60`);
  assert.equal(all.trim().split(/\s+/).length < 8, true, "dưới 8 từ");
});

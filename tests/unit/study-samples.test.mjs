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

/**
 * P-DEMO — Unit test 7 buổi mẫu kts_*.json (3 cũ của P3-01 + 4 tình huống biên
 * mới): cấu trúc khớp khuôn kts_townhouse.json, nhân vật bịa rõ ràng, KHÔNG có
 * chuỗi giống số điện thoại / email / số tài khoản, KHÔNG có cụm cấm
 * "đã kiểm tra pháp lý" / "bằng chứng pháp lý". Kiểm thủ công để tránh alias
 * "@/lib" (lib/data/types.ts dùng path alias, không chạy được qua node --test
 * trực tiếp — khuôn tests/unit/study-samples.test.mjs của P2-01).
 * Chạy: node --test --experimental-strip-types tests/unit/kts-samples.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const NAMES = [
  "kts_townhouse",
  "kts_kitchen",
  "kts_change",
  "kts_thieu_ngan_sach",
  "kts_ngat_quang_ben_ngoai",
  "kts_mau_thuan_vai_tro",
  "kts_nhac_phap_ly",
];
const BASE = JSON.parse(readFileSync(new URL("../../fixtures/samples/kts_townhouse.json", import.meta.url), "utf-8"));
const BASE_DETAIL_KEYS = Object.keys(BASE.detail).sort();
const BASE_SEG_KEYS = Object.keys(BASE.transcript[0]).sort();

// Chuỗi giống dữ liệu nhạy cảm của người thật: số điện thoại VN, +84, email,
// dãy 9–16 chữ số liên tiếp (số tài khoản/thẻ)
const LIKE_CONTACT = /\b(?:\+84|0)\d{8,10}\b|[\w.+-]+@[\w-]+\.\w+|\b\d{9,16}\b/;
// Cụm cấm theo luật P-DEMO mục 2 — KHÔNG được xuất hiện ở bất kỳ chuỗi nào
const FORBIDDEN = /đã kiểm tra pháp lý|bằng chứng pháp lý/i;

function load(name) {
  return JSON.parse(readFileSync(new URL(`../../fixtures/samples/${name}.json`, import.meta.url), "utf-8"));
}

function assertCleanStrings(value, path) {
  if (typeof value === "string") {
    assert.doesNotMatch(value, LIKE_CONTACT, `${path} chứa chuỗi giống số điện thoại/email/số tài khoản: ${value}`);
    assert.doesNotMatch(value, FORBIDDEN, `${path} chứa cụm cấm`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((v, i) => assertCleanStrings(v, `${path}[${i}]`));
    return;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) assertCleanStrings(v, `${path}.${k}`);
  }
}

for (const name of NAMES) {
  test(`fixture ${name} khớp cấu trúc khuôn kts_townhouse.json`, () => {
    const fx = load(name);
    assert.deepEqual(Object.keys(fx.detail).sort(), BASE_DETAIL_KEYS, "key detail lệch khuôn KTS");
    assert.equal(fx.detail.is_sample, true);
    assert.equal(fx.detail.template_id, "tpl-realestate");
    assert.equal(fx.detail.is_privileged, false);
    assert.equal(fx.detail.user_id, "u-hoang");
    assert.equal(fx.detail.title.includes("mô phỏng (nhân vật bịa)"), true, "tên bịa rõ ràng");
    assert.equal(fx.transcript[0].start_sec, 0);
    // Khuôn KTS cũ (P3-01) duration_sec có thể lớn hơn mốc cuối (khoảng lặng cuối);
    // điều kiện mềm: duration không NHỎ hơn mốc cuối
    assert.ok(
      fx.detail.duration_sec >= fx.transcript[fx.transcript.length - 1].end_sec,
      "duration_sec phải >= mốc giây cuối",
    );
    // Khuôn KTS KHÔNG có lang/text_clean ở đoạn (khác khuôn học — thấy study_economics)
    for (const seg of fx.transcript) {
      assert.deepEqual(Object.keys(seg).sort(), BASE_SEG_KEYS, "key đoạn lệch khuôn KTS");
      assert.ok(seg.text.length > 0, "đoạn rỗng");
    }
    // speaker_spans của khuôn KTS để mảng rỗng (khác khuôn học); spans nếu có phải khớp mốc đầu/cuối
    const spans = fx.detail.speaker_spans;
    assert.ok(Array.isArray(spans), "speaker_spans phải là mảng");
    if (spans.length > 0) {
      assert.equal(spans[0].start_sec, fx.transcript[0].start_sec);
      assert.equal(spans[spans.length - 1].end_sec, fx.transcript[fx.transcript.length - 1].end_sec);
    }
    // Nhãn người nói có dấu hiệu bịa; id KTS là SPK_01 nói trước (is_me có khi là KTS)
    const speakers = fx.detail.speakers;
    assert.ok(speakers.length >= 1, "phải có người nói");
    for (const sp of speakers) {
      const label = sp.display_name ?? null;
      if (label !== null) {
        assert.ok(
          label.includes("mô phỏng") || label.includes("nhân vật bịa") || label.includes("bịa"),
          `nhãn người nói chưa đánh dấu bịa: ${label}`,
        );
      }
    }
    assertCleanStrings(fx, name);
  });
}

test("P-DEMO kts_thieu_ngan_sach: không có số tiền lớn (budget rỗng) + ngân sách nói mơ hồ + có cụm ngoài bảng khóa", () => {
  const fx = load("kts_thieu_ngan_sach");
  const all = fx.transcript.map((s) => s.text).join(" ");
  // Bản giả extractMentionedAmountsVnd chỉ bắt số + đơn vị tiền — fixture KHÔNG được có số tiền nào
  assert.doesNotMatch(all, /\d+\s*(triệu|tr\b|tỷ|đồng|đ\b|vnd)/i, "KHÔNG được có số tiền (bản giả sẽ trống budget)");
  assert.doesNotMatch(all, /\d[\d.,]*\s*(triệu|tỷ)/i);
  assert.match(all, /chuyện tiền|chưa nói rõ|bao nhiêu/i, "ngân sách chỉ nói mơ hồ");
  assert.match(all, /góc làm việc|bé học bài/i, "cụm nhu cầu riêng không thuộc bảng khóa Archi-Flow (khóa ngoài bảng → key null)");
});

test("P-DEMO kts_ngat_quang_ben_ngoai: có người nói chưa đặt tên + có đoạn chồng mốc + bản chép ngắn", () => {
  const fx = load("kts_ngat_quang_ben_ngoai");
  const unnamed = fx.detail.speakers.filter((s) => s.display_name === null || s.display_name === "");
  assert.ok(unnamed.length >= 1, "phải có ít nhất một người nói CHƯA đặt tên");
  assert.ok(fx.transcript.length >= 6, "nhiều đoạn ngắn");
  // Đoạn chồng giọng: tồn tại hai đoạn giao nhau về mốc giây
  const overlap = fx.transcript.some((a, i) =>
    fx.transcript.some((b, j) => j > i && a.start_sec < b.end_sec && b.start_sec < a.end_sec),
  );
  assert.equal(overlap, true, "phải có đoạn chồng mốc giây (ngắt quãng thật)");
});

test("P-DEMO kts_mau_thuan_vai_tro: đủ 'quyết' + 'góp ý' + 'bếp kín' + 'bếp mở' (bản giả sinh vai trò và mâu thuẫn để kiểm thư Zalo)", () => {
  const fx = load("kts_mau_thuan_vai_tro");
  const all = fx.transcript.map((s) => s.text).join(" ");
  assert.match(all, /quyết/i, "người quyết");
  assert.match(all, /góp ý/i, "người góp ý");
  assert.match(all, /bếp kín/i);
  assert.match(all, /bếp mở/i);
  assert.ok(fx.transcript.some((s) => s.text.includes("chưa đồng ý")), "KTS ghi rõ hai người chưa chốt ý nào");
});

test("P-DEMO kts_nhac_phap_ly: khách tuyên bố pháp lý chỉ được GHI LẠI như lời nói, không cụm cấm", () => {
  const fx = load("kts_nhac_phap_ly");
  const texts = fx.transcript.map((s) => s.text);
  const all = texts.join(" ");
  assert.match(all, /sổ đỏ|chắc chắn hợp pháp/i, "câu tuyên bố của khách nguyên văn (bản giả khớp 'sổ đỏ' để site.stated_facts có nguồn)");
  // KTS ghi lại đúng kiểu "gia đình nói", không khẳng định thay khách
  assert.ok(texts.some((t) => /ghi lại đúng như (gia đình|anh) vừa nói|ghi lại/.test(t)), "KTS ghi lại như lời khách nói");
  assertCleanStrings(fx, "kts_nhac_phap_ly");
});

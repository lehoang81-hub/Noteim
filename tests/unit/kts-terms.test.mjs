import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  buildSonioxKtsContext,
  KTS_TERMS_CATALOG,
  KTS_TERMS_LIST,
  MAX_CUSTOM_KTS_TERMS,
  MAX_CUSTOM_KTS_TERM_LENGTH,
  sanitizeCustomKtsTerm,
  sanitizeCustomKtsTerms,
  SONIOX_CONTEXT_MAX_CHARS,
} from "../../lib/vi/kts-terms.ts";

/** Bỏ dấu + lowercase: kiểm "có cả dạng không dấu" và "không trùng khi bỏ dấu". */
function unaccent(s) {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLocaleLowerCase("vi");
}

describe("Từ điển ngành xây dựng/kiến trúc (P3-01 bước 3)", () => {
  it("có quy mô khoảng 300–400 từ gốc, đủ 4 nhóm đã duyệt, không rỗng", () => {
    assert.ok(
      KTS_TERMS_LIST.length >= 300 && KTS_TERMS_LIST.length <= 400,
      `Số lượng từ hiện tại là ${KTS_TERMS_LIST.length}, ngoài khoảng 300–400 của đặc tả P3 mục 12`,
    );
    for (const group of ["materials", "items", "site", "units"]) {
      assert.ok(KTS_TERMS_CATALOG[group].length > 0, `Nhóm ${group} không được rỗng`);
    }
  });

  it("không trùng kể cả bỏ dấu, không khoảng trắng thừa, không mục rỗng", () => {
    const seenAcc = new Set();
    const seenUnacc = new Set();
    for (const [group, list] of Object.entries(KTS_TERMS_CATALOG)) {
      for (const raw of list) {
        const trimmed = raw.trim();
        assert.ok(trimmed.length > 0, `Mục rỗng trong nhóm ${group}`);
        assert.equal(trimmed, raw, `Khoảng trắng thừa ở "${raw}" (nhóm ${group})`);
        const kAcc = trimmed.toLocaleLowerCase("vi");
        const kUnacc = unaccent(trimmed);
        assert.ok(!seenAcc.has(kAcc), `Trùng "${raw}" (có dấu)`);
        assert.ok(!seenUnacc.has(kUnacc), `Trùng dạng không dấu "${raw}"`);
        seenAcc.add(kAcc);
        seenUnacc.add(kUnacc);
      }
    }
  });

  it("đủ mục bắt buộc theo đặc tả P3 mục 12 (vật liệu, hạng mục, lô đất/nghiệp vụ, đơn vị gồm mét dài/md/tỷ/trệu)", () => {
    const mustHave = [
      "bê tông cốt thép",
      "gạch ốp lát",
      "sàn vinyl giả gỗ",
      "kính cường lực",
      "xây phần thô",
      "hoàn thiện cao cấp",
      "trần thạch cao",
      "bếp chữ L",
      "sổ đỏ",
      "quy hoạch 1/500",
      "tách thửa",
      "phong thủy nhà ở",
      "chi phí phần thô",
      "mét dài",
      "md",
      "tỷ",
      "trệu",
    ];
    const flat = KTS_TERMS_LIST.map((t) => unaccent(t));
    for (const term of mustHave) {
      assert.ok(flat.includes(unaccent(term)), `Thiếu mục bắt buộc "${term}"`);
    }
  });

  it("KHÔNG có tên thương hiệu vật liệu (quyết định P3-0b)", () => {
    const forbidden = ["xingfa", "cadivi", "dulux", "mykolor", "jotun", "toilet", "american standard", "toto", "panasonic", "daikin", "samsung", "lg", "catalan", "prime", "viglacera"];
    const flatUnacc = KTS_TERMS_LIST.map((t) => unaccent(t));
    for (const brand of forbidden) {
      const hit = flatUnacc.find((t) => t.includes(brand));
      assert.ok(!hit, `Có tên thương hiệu "${brand}" trong từ điển: "${hit}"`);
    }
  });

  it("buildSonioxKtsContext: từ riêng studio ưu tiên trước catalog, không vượt trần 8.000 ký tự, không ném lỗi", () => {
    const ctx = buildSonioxKtsContext(["sàn vinyl giả gỗ độ dày 8mm", "tường gạch block 200"]);
    assert.ok(ctx.terms[0].includes("sàn vinyl giả gỗ độ dày 8mm"), "Từ riêng studio phải đứng đầu");
    assert.ok(JSON.stringify(ctx).length <= SONIOX_CONTEXT_MAX_CHARS);
    assert.ok(ctx.terms.length > 100, "Catalog phải được nạp phần lớn vào ngữ cảnh");
    // Trần nhỏ: cắt catalog mà không ném lỗi, vẫn đủ general
    const tiny = buildSonioxKtsContext([], 400);
    assert.ok(JSON.stringify(tiny).length <= 400 + 100);
    assert.deepEqual(tiny.general.length, 2);
    // Đầu vào bất kỳ: không ném lỗi
    assert.doesNotThrow(() => buildSonioxKtsContext(null));
    assert.doesNotThrow(() => buildSonioxKtsContext(undefined, NaN));
    assert.doesNotThrow(() => buildSonioxKtsContext("chuỗi sai"));
    assert.deepEqual(buildSonioxKtsContext(undefined, NaN).terms.length > 0, true);
    // sanitize vẫn gắn với từ điển
    assert.equal(sanitizeCustomKtsTerm("<script>x</script>"), "script x /script");
    assert.deepEqual(sanitizeCustomKtsTerms(["a", "A", "", 42]).join("|"), "a");
    assert.equal(MAX_CUSTOM_KTS_TERMS, 200);
    assert.equal(MAX_CUSTOM_KTS_TERM_LENGTH, 60);
  });
});

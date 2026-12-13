import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  buildSonioxLegalContext,
  LEGAL_TERMS_CATALOG,
  LEGAL_TERMS_LIST,
  MAX_CUSTOM_LEGAL_TERMS,
  MAX_CUSTOM_TERM_LENGTH,
  sanitizeCustomLegalTerm,
  sanitizeCustomLegalTerms,
  SONIOX_CONTEXT_MAX_CHARS,
} from "../../lib/vi/legal-terms.ts";

/** Bỏ dấu + lowercase: dùng để kiểm "có cả dạng không dấu" không trùng nhau. */
function unaccent(s) {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLocaleLowerCase("vi");
}

describe("Từ điển thuật ngữ pháp lý Việt Nam (Phase 1.7b)", () => {
  it("có quy mô khoảng 300 mục, không rỗng, không trùng kể cả khi bỏ dấu", () => {
    assert.ok(
      LEGAL_TERMS_LIST.length >= 300 && LEGAL_TERMS_LIST.length <= 600,
      `Số lượng từ hiện tại là ${LEGAL_TERMS_LIST.length}, ngoài khoảng 300–600`,
    );
    const seenAccented = new Set();
    const seenUnaccented = new Set();
    for (const [group, list] of Object.entries(LEGAL_TERMS_CATALOG)) {
      assert.ok(list.length > 0, `Nhóm ${group} không được rỗng`);
      for (const raw of list) {
        const trimmed = raw.trim();
        assert.ok(trimmed.length > 0, `Có mục rỗng trong nhóm ${group}`);
        assert.equal(trimmed, raw, `Có khoảng trắng thừa ở "${raw}"`);
        const keyAcc = trimmed.toLocaleLowerCase("vi");
        const keyUnacc = unaccent(trimmed);
        assert.ok(!seenAccented.has(keyAcc), `Trùng thuật ngữ "${raw}" (có dấu)`);
        assert.ok(
          !seenUnaccented.has(keyUnacc),
          `Trùng thuật ngữ dạng không dấu "${raw}" (đã có mục khác chỉ khác dấu)`,
        );
        seenAccented.add(keyAcc);
        seenUnaccented.add(keyUnacc);
      }
    }
    // Phủ đủ các nhóm nghề bắt buộc theo đặc tả P1-7b
    for (const group of ["civil", "contract", "land", "business", "labor", "family", "litigation", "documents"]) {
      assert.ok(LEGAL_TERMS_CATALOG[group].length > 0, `Thiếu nhóm bắt buộc ${group}`);
    }
    // Có tên văn bản và tên cơ quan theo đặc tả
    for (const name of ["Bộ luật Dân sự", "Luật Đất đai", "Luật Doanh nghiệp", "Tòa án nhân dân", "Văn phòng đăng ký đất đai"]) {
      assert.ok(
        LEGAL_TERMS_LIST.some((t) => t.toLocaleLowerCase("vi") === name.toLocaleLowerCase("vi")),
        `Thiếu mục bắt buộc "${name}"`,
      );
    }
  });

  it("làm sạch từ riêng của luật sư: bỏ ký tự lạ, giới hạn 60 ký tự, không ném lỗi", () => {
    assert.equal(sanitizeCustomLegalTerm("  thời hiệu  khởi kiện \n"), "thời hiệu khởi kiện");
    assert.equal(sanitizeCustomLegalTerm("<script>hợp đồng</script>"), "script hợp đồng /script");
    assert.equal(sanitizeCustomLegalTerm("   ...---   "), null);
    assert.equal(sanitizeCustomLegalTerm(""), null);
    assert.equal(sanitizeCustomLegalTerm(null), null);
    assert.equal(sanitizeCustomLegalTerm(12345), null);
    assert.equal(sanitizeCustomLegalTerm({ bad: true }), null);

    const longTerm = "A".repeat(120);
    const cleanedLong = sanitizeCustomLegalTerm(longTerm);
    assert.equal(cleanedLong?.length, MAX_CUSTOM_TERM_LENGTH);
  });

  it("khử trùng và giới hạn tối đa 200 từ riêng", () => {
    const raw = Array.from({ length: 250 }, (_, i) => `Hội đồng thử ${i}`);
    raw.unshift("hội đồng thử 0", "HỘI ĐỒNG THỬ 0", "   ", "<<<>>>");
    const cleaned = sanitizeCustomLegalTerms(raw);
    assert.equal(cleaned.length, MAX_CUSTOM_LEGAL_TERMS);
    assert.equal(cleaned[0], "hội đồng thử 0");
    assert.deepEqual(sanitizeCustomLegalTerms(null), []);
    assert.deepEqual(sanitizeCustomLegalTerms("not-an-array"), []);
  });

  it("buildSonioxLegalContext ưu tiên từ riêng, không vượt trần 8.000 ký tự và không ném lỗi", () => {
    const custom = ["Trung tâm Phát triển Quỹ đất Hà Nội", "LS. Lê Hoàng", "thời hiệu"];
    const ctx = buildSonioxLegalContext(custom);
    assert.ok(ctx.general.length >= 2);
    assert.equal(ctx.terms[0], "Trung tâm Phát triển Quỹ đất Hà Nội");
    assert.equal(ctx.terms[1], "LS. Lê Hoàng");
    assert.equal(ctx.terms[2], "thời hiệu");
    // Không trùng "thời hiệu" khi ghép với danh mục chuẩn
    const count = ctx.terms.filter((t) => t.toLocaleLowerCase("vi") === "thời hiệu").length;
    assert.equal(count, 1);

    const serializedLen = JSON.stringify(ctx).length;
    assert.ok(
      serializedLen <= SONIOX_CONTEXT_MAX_CHARS,
      `Độ dài JSON context (${serializedLen}) vượt trần ${SONIOX_CONTEXT_MAX_CHARS}`,
    );

    // Trần nhỏ vẫn an toàn, không ném lỗi với đầu vào kỳ lạ
    const tiny = buildSonioxLegalContext(undefined, 500);
    assert.ok(JSON.stringify(tiny).length <= 500);
    assert.doesNotThrow(() => buildSonioxLegalContext({ broken: true }, Number.NaN));
  });
});

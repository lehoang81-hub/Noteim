import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  buildSonioxMedicalContext,
  MAX_CUSTOM_MEDICAL_TERMS,
  MAX_CUSTOM_TERM_LENGTH,
  MEDICAL_DRUG_NAMES,
  MEDICAL_TERMS_CATALOG,
  MEDICAL_TERMS_LIST,
  sanitizeCustomMedicalTerm,
  sanitizeCustomMedicalTerms,
  SONIOX_CONTEXT_MAX_CHARS,
} from "../../lib/vi/medical-terms.ts";

describe("Từ điển thuật ngữ y khoa Việt Nam (Phase 1.7a)", () => {
  it("có quy mô 300–500 mục, không rỗng và không trùng lặp", () => {
    assert.ok(
      MEDICAL_TERMS_LIST.length >= 300 && MEDICAL_TERMS_LIST.length <= 500,
      `Số lượng từ hiện tại là ${MEDICAL_TERMS_LIST.length}, ngoài khoảng 300–500`,
    );
    const seen = new Set();
    for (const [group, list] of Object.entries(MEDICAL_TERMS_CATALOG)) {
      assert.ok(list.length > 0, `Nhóm ${group} không được rỗng`);
      for (const raw of list) {
        const trimmed = raw.trim();
        assert.ok(trimmed.length > 0, `Có mục rỗng trong nhóm ${group}`);
        assert.equal(trimmed, raw, `Có khoảng trắng thừa ở "${raw}"`);
        const key = trimmed.toLocaleLowerCase("vi");
        assert.ok(!seen.has(key), `Trùng thuật ngữ "${raw}" trong từ điển`);
        seen.add(key);
      }
    }
    assert.ok(MEDICAL_DRUG_NAMES.length >= 200, "Danh sách thuốc phải đủ tên gốc + biệt dược");
  });

  it("làm sạch từ riêng của bác sĩ: bỏ ký tự lạ, giới hạn 60 ký tự, không ném lỗi", () => {
    assert.equal(sanitizeCustomMedicalTerm("  Augmentin   625mg \n"), "Augmentin 625mg");
    assert.equal(sanitizeCustomMedicalTerm("<script>Paracetamol</script>"), "script Paracetamol /script");
    assert.equal(sanitizeCustomMedicalTerm("   ...---   "), null);
    assert.equal(sanitizeCustomMedicalTerm(""), null);
    assert.equal(sanitizeCustomMedicalTerm(null), null);
    assert.equal(sanitizeCustomMedicalTerm(12345), null);
    assert.equal(sanitizeCustomMedicalTerm({ bad: true }), null);

    const longTerm = "A".repeat(120);
    const cleanedLong = sanitizeCustomMedicalTerm(longTerm);
    assert.equal(cleanedLong?.length, MAX_CUSTOM_TERM_LENGTH);
  });

  it("khử trùng và giới hạn tối đa 200 từ riêng", () => {
    const raw = Array.from({ length: 250 }, (_, i) => `Thuốc thử ${i}`);
    raw.unshift("thuốc thử 0", "THUỐC THỬ 0", "   ", "<<<>>>");
    const cleaned = sanitizeCustomMedicalTerms(raw);
    assert.equal(cleaned.length, MAX_CUSTOM_MEDICAL_TERMS);
    assert.equal(cleaned[0], "thuốc thử 0");
    assert.deepEqual(sanitizeCustomMedicalTerms(null), []);
    assert.deepEqual(sanitizeCustomMedicalTerms("not-an-array"), []);
  });

  it("buildSonioxMedicalContext ưu tiên từ riêng, không vượt trần 8.000 ký tự và không ném lỗi", () => {
    const custom = ["Bệnh viện Chợ Rẫy", "BS. Nguyễn Văn An", "Augmentin"];
    const ctx = buildSonioxMedicalContext(custom);
    assert.ok(ctx.general.length >= 2);
    assert.equal(ctx.terms[0], "Bệnh viện Chợ Rẫy");
    assert.equal(ctx.terms[1], "BS. Nguyễn Văn An");
    assert.equal(ctx.terms[2], "Augmentin");
    // Không trùng Augmentin khi ghép với danh mục chuẩn
    const augCount = ctx.terms.filter((t) => t.toLocaleLowerCase("vi") === "augmentin").length;
    assert.equal(augCount, 1);

    const serializedLen = JSON.stringify(ctx).length;
    assert.ok(
      serializedLen <= SONIOX_CONTEXT_MAX_CHARS,
      `Độ dài JSON context (${serializedLen}) vượt trần ${SONIOX_CONTEXT_MAX_CHARS}`,
    );

    // Trần nhỏ vẫn an toàn, không ném lỗi với đầu vào kỳ lạ
    const tiny = buildSonioxMedicalContext(undefined, 500);
    assert.ok(JSON.stringify(tiny).length <= 500);
    assert.doesNotThrow(() => buildSonioxMedicalContext({ broken: true }, Number.NaN));
  });
});

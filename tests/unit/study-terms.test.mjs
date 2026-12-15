/**
 * P2-01 — Unit test từ điển Buổi học (`lib/vi/study-terms.ts`) — khuôn kts-terms test.
 * Chạy: node --test --experimental-strip-types tests/unit/study-terms.test.mjs
 *
 * Bắt buộc: ngữ cảnh Soniox KHÔNG vượt 8.000 ký tự; từ riêng được ưu tiên trước
 * catalog; ≤200 từ riêng; ba nhóm đã duyệt (tiếng Anh học thuật, kinh tế/quản
 * trị, CNTT); tái dùng y/luật (không khai báo lại ở đây).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildSonioxStudyContext,
  SONIOX_CONTEXT_MAX_CHARS,
  STUDY_TERMS_CATALOG,
  STUDY_TERMS_LIST,
} from "../../lib/vi/study-terms.ts";
import { MAX_CUSTOM_STUDENT_TERMS } from "../../lib/study/types.ts";

test("ba nhóm đã duyệt có đủ và không trùng nhau", () => {
  assert.ok(STUDY_TERMS_CATALOG.academicEnglish.length >= 40);
  assert.ok(STUDY_TERMS_CATALOG.business.length >= 40);
  assert.ok(STUDY_TERMS_CATALOG.it.length >= 40);
  const all = [...STUDY_TERMS_LIST];
  assert.equal(new Set(all.map((t) => t.toLocaleLowerCase("vi"))).size, all.length, "không trùng (kể cả không dấu)");
  assert.equal(all.length, STUDY_TERMS_CATALOG.academicEnglish.length + STUDY_TERMS_CATALOG.business.length + STUDY_TERMS_CATALOG.it.length);
});

test("trần 8.000 ký tự đúng như khuôn pháp lý/khoa", () => {
  assert.equal(SONIOX_CONTEXT_MAX_CHARS, 8_000);
});

test("từ riêng được ưu tiên TRƯỚC catalog", () => {
  const ctx = buildSonioxStudyContext(["thuật ngữ riêng của tôi"]);
  assert.equal(ctx.terms[0], "thuật ngữ riêng của tôi");
  assert.ok(ctx.terms.includes(STUDY_TERMS_LIST[0]), "catalog vẫn được thêm sau từ riêng");
});

test("không bao giờ vượt trần kể cả 250 từ riêng", () => {
  const custom = Array.from({ length: 250 }, (_, i) => `từ riêng ${i}`);
  const ctx = buildSonioxStudyContext(custom);
  const size = JSON.stringify(ctx).length;
  assert.ok(size <= SONIOX_CONTEXT_MAX_CHARS, `size=${size} phải ≤ 8000`);
  assert.equal(ctx.terms[0], "từ riêng 0");
  assert.ok(ctx.terms.length <= MAX_CUSTOM_STUDENT_TERMS + STUDY_TERMS_LIST.length);
});

test("không ném lỗi với đầu vào rác", () => {
  assert.doesNotThrow(() => buildSonioxStudyContext(null));
  assert.doesNotThrow(() => buildSonioxStudyContext(42));
  assert.doesNotThrow(() => buildSonioxStudyContext(["", "   ", 123]));
  assert.doesNotThrow(() => buildSonioxStudyContext(undefined, 10));
});

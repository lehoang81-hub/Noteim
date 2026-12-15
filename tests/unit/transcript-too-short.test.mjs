import assert from "node:assert/strict";
import test from "node:test";

import {
  isTranscriptTooShort,
  normalizeTranscriptText,
  SUMMARY_MIN_CHARS,
  SUMMARY_MIN_WORDS,
  transcriptStats,
} from "../../lib/transcript/too-short.ts";

test("1. Bản ghi 19:01 thực tế (31 ký tự, 'Trong dung nhập' hai lần) -> quá ít, không gọi Gemini", () => {
  const texts = ["Trong dung nhập", "Trong dung nhập"];
  assert.deepEqual(transcriptStats(texts), { chars: 31, words: 6 });
  assert.equal(isTranscriptTooShort(texts), true);
});

test("2. Chuỗi rỗng hoặc toàn khoảng trắng -> quá ít", () => {
  assert.equal(isTranscriptTooShort([]), true);
  assert.equal(isTranscriptTooShort(["   ", ""]), true);
  assert.equal(isTranscriptTooShort([""]), true);
});

test("3. Đủ 60 ký tự nhưng dưới 8 từ -> vẫn quá ít (hoặc giữa hai ngưỡng)", () => {
  // 7 từ x 9 ký tự = 63 + 6 dấu cách = 69 ký tự, nhưng chỉ 7 từ
  const longButFewWords = "abcdefghi jklmnopqr stuvwxyz9 abcdefghi jklmnopqr stuvwxyz9 abcdefghi";
  const { chars, words } = transcriptStats([longButFewWords]);
  assert.equal(chars >= SUMMARY_MIN_CHARS, true);
  assert.equal(words < SUMMARY_MIN_WORDS, true);
  assert.equal(isTranscriptTooShort([longButFewWords]), true);
});

test("4. Đủ 8 từ nhưng dưới 60 ký tự -> vẫn quá ít", () => {
  // 8 từ, 45 ký tự
  const eightShortWords = "one two three four five six seven eight";
  assert.equal(transcriptStats([eightShortWords]).words, 8);
  assert.equal(transcriptStats([eightShortWords]).chars < SUMMARY_MIN_CHARS, true);
  assert.equal(isTranscriptTooShort([eightShortWords]), true);
});

test("5. Đủ cả hai ngưỡng (≥60 ký tự VÀ ≥8 từ) -> không quá ít, tóm tắt bình thường", () => {
  const enough = "Khách muốn nhà thông thoáng, có nhiều cây xanh và riêng tư cho gia đình";
  const { chars, words } = transcriptStats([enough]);
  assert.equal(chars >= SUMMARY_MIN_CHARS, true);
  assert.equal(words >= SUMMARY_MIN_WORDS, true);
  assert.equal(isTranscriptTooShort([enough]), false);
});

test("6. Nhiều đoạn gộp lại: từng đoạn ngắn nhưng tổng đủ -> không quá ít", () => {
  const texts = ["Khách muốn phòng khách", "sáng và thoáng", "nhiều cây xanh trong nhà", "khu vực nấu ăn gọn"];
  const { chars } = transcriptStats(texts);
  assert.equal(chars >= SUMMARY_MIN_CHARS, true);
  assert.equal(isTranscriptTooShort(texts), false);
});

test("7. Chuẩn hóa gom khoảng trắng: tab, xuống dòng, khoảng trắng kép", () => {
  assert.equal(normalizeTranscriptText(["a  b\tc", " d\ne"]), "a b c d e");
  assert.deepEqual(transcriptStats(["a  b\tc", " d\ne"]), { chars: 9, words: 5 });
});

test("8. Ranh giới đúng ngưỡng: 60 ký tự 8 từ -> đạt; dưới cả hai ngưỡng -> quá ít", () => {
  // 7 từ x 7 ký tự + 1 từ 4 ký tự = 53 + 7 dấu cách = đúng 60 ký tự, 8 từ
  const atLimit = ["kitchen", "windows", "sunroom", "storage", "terrace", "hallway", "bedroom", "yard"].join(" ");
  const { chars, words } = transcriptStats([atLimit]);
  assert.equal(chars, SUMMARY_MIN_CHARS);
  assert.equal(words, SUMMARY_MIN_WORDS);
  assert.equal(isTranscriptTooShort([atLimit]), false);

  // 6 từ x 7 ký tự + 1 từ 4 ký tự = 46 + 6 dấu cách = 52 ký tự, 7 từ
  const below = ["kitchen", "windows", "sunroom", "storage", "terrace", "hallway", "yard"].join(" ");
  const belowStats = transcriptStats([below]);
  assert.equal(belowStats.chars < SUMMARY_MIN_CHARS, true);
  assert.equal(belowStats.words < SUMMARY_MIN_WORDS, true);
  assert.equal(isTranscriptTooShort([below]), true);
});

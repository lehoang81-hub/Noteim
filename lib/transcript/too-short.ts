/**
 * Ngưỡng "lời chép quá ít để tóm tắt" — hoàn toàn xác định, không gọi AI
 * (việc 6, 14/12).
 *
 * Bản ghi 19:01 (76 giây) chỉ chép được 31 ký tự ("Trong dung nhập" hai lần)
 * nhưng Gemini vẫn bịa ra tóm tắt nghe như thật. Quyết định: tổng lời chép
 * SAU KHI CHUẨN HÓA (gom khoảng trắng) dưới một trong hai ngưỡng thì BỎ QUA
 * bước tóm tắt, không gọi Gemini, không tính phí AI:
 * - dưới SUMMARY_MIN_CHARS ký tự, HOẶC
 * - dưới SUMMARY_MIN_WORDS từ.
 *
 * Ngưỡng đặt tập trung một chỗ để dễ chỉnh (khuôn `speaker-confidence.ts`).
 */

export const SUMMARY_MIN_CHARS = 60;
export const SUMMARY_MIN_WORDS = 8;

export interface TranscriptStats {
  /** Tổng số ký tự lời chép sau khi gom khoảng trắng (không đếm khoảng trắng đầu/cuối). */
  chars: number;
  /** Số từ của lời chép sau khi gom khoảng trắng. */
  words: number;
}

/** Gom dãy khoảng trắng thành một dấu cách và cắt đầu/cuối. */
export function normalizeTranscriptText(texts: readonly string[]): string {
  return texts.join(" ").replace(/\s+/g, " ").trim();
}

/** Đếm ký tự và từ của lời chép (một hoặc nhiều đoạn) sau khi chuẩn hóa. */
export function transcriptStats(texts: readonly string[]): TranscriptStats {
  const text = normalizeTranscriptText(texts);
  return {
    chars: text.length,
    words: text ? text.split(/\s+/).length : 0,
  };
}

/**
 * Lời chép có quá ít nội dung để tóm tắt không?
 * Chuỗi chỉ toàn khoảng trắng (hoặc rỗng) cũng đếm là quá ít.
 */
export function isTranscriptTooShort(texts: readonly string[]): boolean {
  const { chars, words } = transcriptStats(texts);
  return chars < SUMMARY_MIN_CHARS || words < SUMMARY_MIN_WORDS;
}

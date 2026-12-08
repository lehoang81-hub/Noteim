/**
 * Bộ kiểm tra xác định (deterministic validator) cho Bản gọn (`text_clean`) — P0-04.
 *
 * Nguyên tắc: KHÔNG tin mô hình AI.
 * 1. Mọi con số (số nguyên, thập phân kiểu VN/EN, phần trăm, ngày tháng, mã có số)
 *    xuất hiện trong bản gọn PHẢI có mặt trong bản gốc của chính đoạn đó.
 * 2. Mọi tên riêng / viết tắt in hoa xuất hiện trong bản gọn PHẢI có mặt trong
 *    bản gốc của chính đoạn đó.
 * 3. Bản gọn không được rỗng và không được phình dài hơn bản gốc đáng kể.
 *
 * Sai dù chỉ MỘT điểm → từ chối bản gọn, trả về nguyên văn bản gốc của đoạn đó.
 */

const NUMBER_RE = /\d+(?:[.,/:-]\d+)*%?/g;

/** Chuẩn hóa nhẹ chuỗi số để so khớp (bỏ khoảng trắng, giữ nguyên chữ số và dấu ngăn). */
function normalizeToken(s: string): string {
  return s.normalize("NFC").trim().toLocaleLowerCase("vi");
}

/** Trích mọi chuỗi số xuất hiện trong văn bản (ví dụ: 4,2 / 18.06 / 15/11 / 50% / 7). */
export function extractNumbers(text: string): string[] {
  const matches = text.normalize("NFC").match(NUMBER_RE);
  if (!matches) return [];
  return [...new Set(matches.map((m) => m.replace(/[.,:/-]+$/, "")).filter(Boolean))];
}

/**
 * Trích các tên riêng / từ viết tắt in hoa trong văn bản:
 * - Từ viết tắt in hoa >= 2 ký tự (ví dụ: CCCD, BĐS, SOAP, VND, AI).
 * - Từ bắt đầu bằng chữ hoa (Unicode `\p{Lu}`) KHÔNG nằm ở vị trí đầu câu
 *   (sau đầu chuỗi hoặc sau `. ! ? : \n`), ví dụ "Imperia", "Lê", "Chân", "Hà", "Nội".
 */
export function extractProperNouns(text: string): string[] {
  const nfc = text.normalize("NFC");
  const found = new Set<string>();

  // 1. Từ viết tắt in hoa >= 2 chữ cái (kể cả đầu câu)
  const acronymRe = /(?<![\p{L}\p{N}])\p{Lu}{2,}(?![\p{L}\p{N}])/gu;
  for (const m of nfc.matchAll(acronymRe)) {
    found.add(normalizeToken(m[0]));
  }

  // 2. Từ viết hoa chữ cái đầu KHÔNG ở đầu câu
  const wordRe = /(?<![\p{L}\p{N}])(\p{Lu}\p{Ll}+)(?![\p{L}\p{N}])/gu;
  for (const m of nfc.matchAll(wordRe)) {
    const idx = m.index ?? 0;
    const before = nfc.slice(0, idx);
    // Đầu chuỗi hoặc ngay sau dấu kết thúc câu / mở ngoặc kép đầu câu → bỏ qua
    const atSentenceStart =
      before.trim().length === 0 ||
      /(?:[.!?\n…])\s*["“'‘(\[]*\s*$/u.test(before);
    if (!atSentenceStart) {
      found.add(normalizeToken(m[1]));
    }
  }

  return [...found];
}

export type CleanValidationResult =
  | { ok: true; text: string }
  | { ok: false; text: string; reason: "empty" | "too_long" | "number_mismatch" | "proper_noun_mismatch" };

/**
 * Kiểm tra bản gọn ứng viên so với bản gốc của đoạn.
 * Trả `{ ok: true, text }` nếu vượt qua mọi quy tắc; ngược lại trả `{ ok: false, text: original, reason }`.
 */
export function validateCleanSegment(original: string, candidate: string): CleanValidationResult {
  const orig = original.normalize("NFC").trim();
  const cand = candidate.normalize("NFC").trim();

  if (!cand) {
    return { ok: false, text: orig, reason: "empty" };
  }

  // Bản gọn là bản rút gọn tiếng đệm/lặp — không được dài hơn bản gốc quá ngưỡng nhỏ
  if (cand.length > Math.ceil(orig.length * 1.25) + 20) {
    return { ok: false, text: orig, reason: "too_long" };
  }

  // 1. Kiểm mọi con số trong bản gọn đều có mặt trong bản gốc
  const origNums = new Set(extractNumbers(orig));
  const candNums = extractNumbers(cand);
  for (const num of candNums) {
    if (origNums.has(num)) continue;
    // Cho phép trường hợp bản gốc viết "50%" còn bản gọn viết "50" (hoặc nằm trọn trong token số gốc)
    const stripped = num.replace(/%$/, "");
    const foundInOrig = [...origNums].some((o) => o === stripped || o.replace(/%$/, "") === stripped);
    if (!foundInOrig) {
      return { ok: false, text: orig, reason: "number_mismatch" };
    }
  }

  // 2. Kiểm mọi tên riêng / viết tắt trong bản gọn đều xuất hiện trong bản gốc
  const origLower = orig.toLocaleLowerCase("vi");
  const candNames = extractProperNouns(cand);
  for (const name of candNames) {
    // Khớp theo ranh giới từ (không khớp nhầm chuỗi con nằm giữa từ khác)
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const boundaryRe = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "iu");
    if (!boundaryRe.test(origLower)) {
      return { ok: false, text: orig, reason: "proper_noun_mismatch" };
    }
  }

  return { ok: true, text: cand };
}

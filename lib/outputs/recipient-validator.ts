/**
 * P1 Phase 1.13 (Việc 1) — Bộ kiểm tra xác định chống AI tự đổi người nhận sang từ khái quát.
 *
 * Luật:
 * - Nếu `task` chứa cụm `"cho <người nhận khái quát>"` (ví dụ: mọi người, cả nhóm, các bạn,
 *   tất cả, team, khách hàng, khách) nhưng cụm khái quát đó KHÔNG xuất hiện trong `sourceQuote`
 *   (so khớp bỏ dấu, không phân biệt hoa thường), thì bỏ cụm `"cho <người nhận khái quát>"` khỏi `task`.
 * - Nếu không có `sourceQuote` (null/rỗng) -> giữ nguyên `task`, không đoán.
 * - Module thuần, không chạm DB, không bao giờ ném lỗi với đầu vào bất kỳ.
 */

/** Danh sách nhỏ, dễ chỉnh — đặt cụm dài hơn trước để tránh cắt dở ("khách hàng" trước "khách"). */
export const GENERIC_RECIPIENT_PHRASES = [
  "mọi người",
  "cả nhóm",
  "các bạn",
  "tất cả",
  "khách hàng",
  "team",
  "khách",
] as const;

export function normalizeForMatch(input: string): string {
  return input
    .toLowerCase()
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export type RecipientSanitizeResult = {
  task: string;
  stripped: boolean;
  removedPhrase: string | null;
};

/**
 * Xây dựng mảng ánh xạ từng ký tự của chuỗi đã bỏ dấu về chỉ số gốc trong chuỗi ban đầu
 * (giữ nguyên chữ hoa/thường và dấu tiếng Việt của phần còn lại trong `task`).
 */
function foldWithIndexMap(input: string): { folded: string; origStart: number[]; origEnd: number[] } {
  const chars: string[] = [];
  const origStart: number[] = [];
  const origEnd: number[] = [];

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    const replaced = ch
      .toLowerCase()
      .replace(/đ/g, "d")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
    for (let k = 0; k < replaced.length; k += 1) {
      chars.push(replaced[k]!);
      origStart.push(i);
      origEnd.push(i + 1);
    }
  }
  return { folded: chars.join(""), origStart, origEnd };
}

function isWordBoundaryChar(ch: string | undefined): boolean {
  if (!ch) return true;
  return !/[\p{L}\p{N}]/u.test(ch);
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function cleanupTaskSpacing(text: string): string {
  return text
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .replace(/[,;:\-–—]+\s*$/g, "")
    .trim();
}

/**
 * Loại bỏ cụm `"cho <khái quát>"` khỏi `task` nếu từ khái quát đó không có trong `sourceQuote`.
 * Giữ nguyên `task` nếu `sourceQuote` rỗng/null hoặc nếu từ khái quát thực sự xuất hiện trong lời gốc.
 */
export function sanitizeActionRecipient(
  task: string,
  sourceQuote: string | null | undefined,
): RecipientSanitizeResult {
  if (typeof task !== "string") {
    return { task: "", stripped: false, removedPhrase: null };
  }
  const trimmedTask = task.trim();
  if (!trimmedTask) {
    return { task: "", stripped: false, removedPhrase: null };
  }
  if (typeof sourceQuote !== "string" || !sourceQuote.trim()) {
    return { task: trimmedTask, stripped: false, removedPhrase: null };
  }

  const normalizedQuote = normalizeForMatch(sourceQuote);
  let current = trimmedTask;
  let stripped = false;
  let firstRemoved: string | null = null;

  for (const phrase of GENERIC_RECIPIENT_PHRASES) {
    const normPhrase = normalizeForMatch(phrase);
    // Nếu lời nói gốc thực sự có nhắc tới cụm này (theo ranh giới từ) -> không cắt!
    const quotePattern = new RegExp(`(^|[^a-z0-9])${escapeRegex(normPhrase)}($|[^a-z0-9])`);
    if (quotePattern.test(normalizedQuote)) {
      continue;
    }

    const { folded, origStart, origEnd } = foldWithIndexMap(current);
    const targetPattern = new RegExp(`cho\\s+${escapeRegex(normPhrase).replace(/ /g, "\\s+")}`, "g");

    let match: RegExpExecArray | null;
    const rangesToRemove: Array<[number, number]> = [];
    while ((match = targetPattern.exec(folded)) !== null) {
      const matchStart = match.index;
      const matchEnd = matchStart + match[0].length;
      const beforeChar = matchStart > 0 ? folded[matchStart - 1] : undefined;
      const afterChar = matchEnd < folded.length ? folded[matchEnd] : undefined;
      // Tránh cắt nhầm từ ghép tiếng Việt không chỉ người nhận ("khách sạn", "khách quan")
      if (normPhrase === "khach" && /^\s+(?:san|quan)(?=$|[^a-z0-9])/.test(folded.slice(matchEnd))) {
        continue;
      }
      if (isWordBoundaryChar(beforeChar) && isWordBoundaryChar(afterChar)) {
        const s = origStart[matchStart]!;
        const e = origEnd[matchEnd - 1]!;
        rangesToRemove.push([s, e]);
      }
    }

    if (rangesToRemove.length > 0) {
      // Xóa từ cuối về đầu để không lệch chỉ số
      let updated = current;
      for (let i = rangesToRemove.length - 1; i >= 0; i -= 1) {
        const [s, e] = rangesToRemove[i]!;
        updated = `${updated.slice(0, s)} ${updated.slice(e)}`;
      }
      const cleaned = cleanupTaskSpacing(updated);
      if (cleaned.length > 0) {
        current = cleaned;
        stripped = true;
        if (!firstRemoved) firstRemoved = `cho ${phrase}`;
      }
    }
  }

  return {
    task: current,
    stripped,
    removedPhrase: firstRemoved,
  };
}

/**
 * P1 Phase 1.11 — Bộ phân tích tiền tiếng Việt thuần (xác định, không AI, không DB).
 *
 * Quy tắc:
 * - Thà hỏi lại còn hơn đoán sai: mọi cụm mơ hồ ("vài củ", "một cọc", "khoảng hai ba triệu",
 *   "hai lít nước", số đứng một mình không ngữ cảnh tiền) -> `amount_vnd: null, ambiguous: true`.
 * - Không ném lỗi với chuỗi bất kỳ, không trả số âm, không vượt `MAX_AMOUNT_VND` (1 nghìn tỷ).
 * - Dùng chung cho `intents-ai.ts` và các bộ kiểm tra tiền.
 */

export const MAX_AMOUNT_VND = 1_000_000_000_000;
export const MAX_MONEY_PHRASE_LEN = 200;

/** Bảng quy đổi đơn vị tiền tiếng Việt (không dấu, chữ thường). */
export const VI_MONEY_UNITS: Readonly<Record<string, number>> = {
  ty: 1_000_000_000,
  ti: 1_000_000_000,
  trieu: 1_000_000,
  tr: 1_000_000,
  cu: 1_000_000,
  tram: 100_000,
  lit: 100_000,
  chuc: 10_000,
  nghin: 1_000,
  ngan: 1_000,
  k: 1_000,
  dong: 1,
  vnd: 1,
  d: 1,
};

const WORD_DIGITS: Readonly<Record<string, number>> = {
  khong: 0,
  mot: 1,
  hai: 2,
  ba: 3,
  bon: 4,
  tu: 4,
  nam: 5,
  lam: 5,
  sau: 6,
  bay: 7,
  tam: 8,
  chin: 9,
};

/** Từ khóa ngữ cảnh tiền (để phân biệt "ba lít" / "trả hai lít" với "hai lít nước"). */
const MONEY_CONTEXT_RE =
  /\b(?:mua|tra|chuyen|thu|chi|tien|dong|vnd|gia|het|mat|ton|bao nhieu|no|vay|ung|coc|phi|bill|hoa don|thanh toan|gop|chia|an|uong|ship|grab|taxi|cuoc|ve|luong|thuong)\b/;

/** Danh từ chất lỏng / thể tích đứng sau "lít" -> KHÔNG phải tiền. */
const LIQUID_NOUN_RE =
  /\blit\s+(?:nuoc|xang|dau|sua|ruou|bia|mat|nhot|con|son|tra|ca phe|kem|dung dich|nhien lieu|can|chai|binh)\b/;

/** Từ khóa mơ hồ -> KHÔNG đoán, trả ambiguous = true. */
const AMBIGUOUS_PREFIX_RE =
  /\b(?:khoang|gan|hon|chung|do|vai|may|doi|dăm|dam|it nhat|toi thieu|loanh quanh|xap xi|uoc chung)\b/;

const AMBIGUOUS_SLANG_RE = /\b(?:mot coc|vai coc|may coc|xap tien|bo tien)\b/;

/** Dạng khoảng số như "hai ba triệu", "ba bốn trăm", "1-2 triệu", "2~3 củ". */
const RANGE_APPROX_RE =
  /\b(?:(?:mot|hai|ba|bon|tu|nam|sau|bay|tam|chin)\s+(?:hai|ba|bon|tu|nam|sau|bay|tam|chin)\s*(?:ty|ti|trieu|tr|cu|tram|lit|chuc|nghin|ngan|k)|\d+\s*[-~–]\s*\d+\s*(?:ty|ti|trieu|tr|cu|tram|lit|chuc|nghin|ngan|k))\b/;

/** Tiền ngoại tệ: giữ nguyên hành vi cũ, không đổi sang VND. */
const FOREIGN_CURRENCY_RE = /\b(?:usd|eur|euro|won|krw|jpy|yen|gbp|aud|sgd|do la|do my|do)\b|\$|€|₩|¥/;

export type MoneyParseResult = {
  amount_vnd: number | null;
  ambiguous: boolean;
  reason?: string;
};

export function foldViMoney(input: string): string {
  return input
    .toLowerCase()
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function clampVnd(val: number): MoneyParseResult {
  if (!Number.isFinite(val) || val <= 0) {
    return { amount_vnd: null, ambiguous: true, reason: "non_positive" };
  }
  const rounded = Math.round(val);
  if (rounded > MAX_AMOUNT_VND) {
    return { amount_vnd: null, ambiguous: true, reason: "exceeds_max" };
  }
  return { amount_vnd: rounded, ambiguous: false };
}

/**
 * Đọc số tiếng Việt dạng chữ từ 0..999 (vd: "hai muoi lam" = 25, "mot tram linh nam" = 105,
 * "muoi" = 10, "hai" = 2, "bon muoi tu" = 44, "hai muoi mot" = 21).
 */
export function parseVietnameseSmallNumber(rawWords: string): number | null {
  const s = rawWords.trim();
  if (!s) return null;

  // Số Ả Rập trực tiếp (kể cả 1,5 hoặc 1.5)
  if (/^\d+(?:[.,]\d+)?$/.test(s)) {
    const n = Number(s.replace(",", "."));
    return Number.isFinite(n) && n >= 0 ? n : null;
  }

  const tokens = s.split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens.length > 6) return null;

  let total = 0;
  let i = 0;

  // Hàng trăm: "<digit> tram ..."
  if (tokens.length >= 2 && tokens[1] === "tram") {
    const h = WORD_DIGITS[tokens[0]];
    if (h === undefined) return null;
    total += h * 100;
    i = 2;
    if (i < tokens.length && (tokens[i] === "linh" || tokens[i] === "le")) {
      i += 1;
      if (i >= tokens.length) return null;
      const u = WORD_DIGITS[tokens[i]];
      if (u === undefined || i !== tokens.length - 1) return null;
      return total + u;
    }
    if (i === tokens.length) return total;
  }

  // Hàng chục: "muoi ..." (10..19) hoặc "<digit> muoi ..." (20..99)
  if (i < tokens.length) {
    if (tokens[i] === "muoi") {
      total += 10;
      i += 1;
      if (i < tokens.length) {
        const u = WORD_DIGITS[tokens[i]];
        if (u === undefined || i !== tokens.length - 1) return null;
        total += u;
      }
      return total;
    }

    const first = WORD_DIGITS[tokens[i]];
    if (first === undefined) return null;

    if (i + 1 < tokens.length && tokens[i + 1] === "muoi") {
      total += first * 10;
      i += 2;
      if (i < tokens.length) {
        const u = WORD_DIGITS[tokens[i]];
        if (u === undefined || i !== tokens.length - 1) return null;
        total += u;
      }
      return total;
    }

    // Dạng ngắn sau hàng trăm: "mot tram hai" = 120, hoặc đơn lẻ "hai" = 2
    if (i === tokens.length - 1) {
      if (total > 0 && total % 100 === 0 && first >= 1 && first <= 9) {
        return total + first * 10;
      }
      return total + first;
    }

    // Dạng "hai lam" (25) không có "muoi"
    if (i + 1 === tokens.length - 1) {
      const second = WORD_DIGITS[tokens[i + 1]];
      if (second !== undefined && first >= 2 && first <= 9 && tokens[i + 1] === "lam") {
        return total + first * 10 + second;
      }
    }
    return null;
  }

  return total;
}

const NUM_WORD =
  "(?:\\d+(?:[.,]\\d+)?|(?:(?:mot|hai|ba|bon|tu|nam|sau|bay|tam|chin)\\s+tram(?:\\s+(?:linh|le)\\s+(?:mot|hai|ba|bon|tu|nam|sau|bay|tam|chin)|\\s+(?:muoi|(?:mot|hai|ba|bon|tu|nam|sau|bay|tam|chin)\\s+muoi)(?:\\s+(?:mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin))?|\\s+(?:mot|hai|ba|bon|tu|nam|sau|bay|tam|chin))?)|(?:(?:mot|hai|ba|bon|tu|nam|sau|bay|tam|chin)\\s+muoi(?:\\s+(?:mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin))?)|(?:muoi(?:\\s+(?:mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin))?)|(?:mot|hai|ba|bon|tu|nam|sau|bay|tam|chin))";

const SINGLE_DIGIT_WORD = "(?:\\d|mot|hai|ba|bon|tu|nam|sau|bay|tam|chin)";

function parseTailFraction(
  tail: string | undefined,
  unitValue: number,
): number | null {
  if (!tail || !tail.trim()) return 0;
  const t = tail.trim();
  if (t === "ruoi") return unitValue * 0.5;

  // Dạng "hai tram" sau "trieu" (vd: "hai trieu hai tram" = 2.200.000)
  const tramSub = /^(\d|mot|hai|ba|bon|tu|nam|sau|bay|tam|chin)\s+tram(?:\s+(ruoi))?$/.exec(t);
  if (tramSub && unitValue >= 1_000_000) {
    const d = parseVietnameseSmallNumber(tramSub[1]);
    if (d === null) return null;
    const extra = tramSub[2] ? 0.5 : 0;
    return (d + extra) * (unitValue / 10);
  }

  // Dạng "hai muoi" hoặc "nam muoi" sau "trieu" (vd: "mot trieu nam muoi nghin")
  const subNghin = new RegExp(`^(${NUM_WORD})\\s*(?:nghin|ngan|k)$`).exec(t);
  if (subNghin && unitValue >= 1_000_000) {
    const subVal = parseVietnameseSmallNumber(subNghin[1]);
    return subVal !== null ? subVal * 1_000 : null;
  }

  // Dạng ngắn 1 chữ số: "mot trieu hai" = 1.200.000, "1tr2" = 1.200.000, "mot ty ruoi"
  const single = parseVietnameseSmallNumber(t);
  if (single !== null && single >= 1 && single <= 9) {
    return single * (unitValue / 10);
  }
  return null;
}

/**
 * Phân tích một cụm tiền tiếng Việt thành số VND nguyên dương hoặc trả `ambiguous: true`.
 * Không bao giờ ném lỗi.
 */
export function parseVietnameseMoney(rawPhrase: string): MoneyParseResult {
  try {
    if (typeof rawPhrase !== "string") {
      return { amount_vnd: null, ambiguous: true, reason: "invalid_input" };
    }
    const trimmed = rawPhrase.trim();
    if (!trimmed || trimmed.length > MAX_MONEY_PHRASE_LEN) {
      return {
        amount_vnd: null,
        ambiguous: true,
        reason: trimmed ? "phrase_too_long" : "empty",
      };
    }

    // Từ chối số âm rõ ràng
    if (/(?:^|\s)-\s*\d/.test(trimmed)) {
      return { amount_vnd: null, ambiguous: true, reason: "negative_amount" };
    }

    const norm = foldViMoney(trimmed);
    if (!norm) {
      return { amount_vnd: null, ambiguous: true, reason: "empty" };
    }
    // "tầm" (khoảng) và "tám" (8) trùng nhau khi bỏ dấu. Phân biệt trên bản còn dấu;
    // văn bản không dấu thì chỉ coi là "khoảng" khi liền sau là chữ số ("tam 2 trieu").
    const lowerOriginal = trimmed.toLowerCase().normalize("NFC");
    const approxTam =
      /(?:^|\s)tầm(?:\s|$)/.test(lowerOriginal) ||
      (/^[\x00-\x7f]*$/.test(trimmed) && /\btam\s+\d/.test(lowerOriginal));

    // Ngoại tệ: giữ nguyên hành vi hiện tại (không tự đổi sang VND)
    if (FOREIGN_CURRENCY_RE.test(norm)) {
      return { amount_vnd: null, ambiguous: false, reason: "foreign_currency" };
    }

    // Cụm mơ hồ -> tuyệt đối không đoán
    if (
      approxTam ||
      AMBIGUOUS_SLANG_RE.test(norm) ||
      AMBIGUOUS_PREFIX_RE.test(norm) ||
      RANGE_APPROX_RE.test(norm)
    ) {
      return { amount_vnd: null, ambiguous: true, reason: "ambiguous_phrase" };
    }

    // "lít" đi kèm danh từ chất lỏng/thể tích -> KHÔNG phải tiền
    if (LIQUID_NOUN_RE.test(norm)) {
      return { amount_vnd: null, ambiguous: false, reason: "not_money_volume" };
    }

    // 1. Dạng viết tắt dính liền: "1tr2", "2tr5", "1,5tr", "2.5tr", "25k", "1,5k", "2ty5"
    const compactTy = /\b(\d+(?:[.,]\d+)?)\s*(?:ty|ti)(\d)?\b/.exec(norm);
    // Còn số ở phía sau ("1 ty 2", "2 ty ruoi") thì để bước 2 xử lý phần đuôi, KHÔNG bỏ rơi chữ số.
    const compactTyHasTail =
      !!compactTy &&
      !compactTy[2] &&
      /\b(?:\d+|mot|hai|ba|bon|tu|nam|sau|bay|tam|chin|muoi|tram|ruoi)\b/.test(
        norm.slice(compactTy.index + compactTy[0].length),
      );
    if (compactTy && !compactTyHasTail && (compactTy[2] || /^\d+(?:[.,]\d+)?$/.test(compactTy[1]))) {
      const base = Number(compactTy[1].replace(",", "."));
      const frac = compactTy[2] ? Number(compactTy[2]) * 100_000_000 : 0;
      if (Number.isFinite(base)) {
        const tailRuoi = new RegExp(`${compactTy[0]}\\s+ruoi\\b`).test(norm) ? 500_000_000 : 0;
        return clampVnd(base * 1_000_000_000 + frac + tailRuoi);
      }
    }

    const compactTr = /\b(\d+(?:[.,]\d+)?)\s*(?:tr|trieu)(\d)?\b/.exec(norm);
    if (compactTr && compactTr[2]) {
      const base = Number(compactTr[1].replace(",", "."));
      const frac = Number(compactTr[2]) * 100_000;
      if (Number.isFinite(base)) {
        return clampVnd(base * 1_000_000 + frac);
      }
    }

    // 2. Dạng tỷ / tỉ (chữ hoặc số): "một tỷ rưỡi", "2 tỷ 5", "một tỷ hai trăm triệu"
    const tyRe = new RegExp(
      `\\b(${NUM_WORD})\\s*(?:ty|ti)(?:\\s+(ruoi|${SINGLE_DIGIT_WORD}\\s+tram(?:\\s+trieu)?|${SINGLE_DIGIT_WORD}))?\\b`,
    );
    const tyM = tyRe.exec(norm);
    if (tyM) {
      const base = parseVietnameseSmallNumber(tyM[1]);
      if (base !== null) {
        const cleanedTail = tyM[2]?.replace(/\s+trieu$/, "");
        const frac = parseTailFraction(cleanedTail, 1_000_000_000);
        if (frac !== null) return clampVnd(base * 1_000_000_000 + frac);
      }
    }

    // 2b. "<n> chục triệu/củ": "hai chục triệu" = 20.000.000, "ba chục củ rưỡi" = 35.000.000
    const chucBig = new RegExp(
      `\\b(${SINGLE_DIGIT_WORD})\\s+chuc\\s+(?:trieu|tr|cu)(?:\\s+(ruoi))?\\b`,
    ).exec(norm);
    if (chucBig) {
      const n = parseVietnameseSmallNumber(chucBig[1]);
      if (n !== null && n >= 1 && n <= 9) {
        return clampVnd(n * 10_000_000 + (chucBig[2] ? 5_000_000 : 0));
      }
    }

    // 3. Dạng triệu / tr / củ: "hai củ rưỡi", "một triệu hai", "hai triệu hai trăm", "1,5 triệu"
    const trRe = new RegExp(
      `\\b(${NUM_WORD})\\s*(?:trieu|tr|cu)(?:\\s+(ruoi|${SINGLE_DIGIT_WORD}\\s+tram(?:\\s+ruoi)?(?:\\s*(?:nghin|ngan|k))?|${NUM_WORD}\\s*(?:nghin|ngan|k)|${SINGLE_DIGIT_WORD}))?\\b`,
    );
    const trM = trRe.exec(norm);
    if (trM) {
      const base = parseVietnameseSmallNumber(trM[1]);
      if (base !== null) {
        const cleanedTail = trM[2]?.replace(/\s*(?:nghin|ngan|k)$/, (m) =>
          /tram/.test(trM[2] ?? "") ? "" : m,
        );
        const frac = parseTailFraction(cleanedTail, 1_000_000);
        if (frac !== null) return clampVnd(base * 1_000_000 + frac);
      }
    }

    // 4. Dạng nghìn / ngàn / k: "hai mươi lăm nghìn", "một trăm linh năm nghìn", "25k", "50,5k", "2 trăm k", "hai trăm nghìn"
    const nghinRe = new RegExp(`\\b(${NUM_WORD})\\s*(?:nghin|ngan|k)(?:\\s+(ruoi))?\\b`);
    const nghinM = nghinRe.exec(norm);
    if (nghinM) {
      const base = parseVietnameseSmallNumber(nghinM[1]);
      const nghinRest = norm.slice(nghinM.index + nghinM[0].length);
      if (
        base !== null &&
        !nghinM[2] &&
        /^\s*(?:linh|le|\d|mot|hai|ba|bon|tu|nam|sau|bay|tam|chin|muoi|lam)\b/.test(nghinRest)
      ) {
        return { amount_vnd: null, ambiguous: true, reason: "trailing_number" };
      }
      if (base !== null) {
        const extra = nghinM[2] ? 500 : 0;
        return clampVnd(base * 1_000 + extra);
      }
    }

    // 5. Dạng "lít" (= 100.000): "ba lít", "ba lít rưỡi", "trả 5 lít"
    // Chỉ nhận khi là cụm tiền (có ngữ cảnh tiền HOẶC cụm ngắn thuần "<số> lít [rưỡi]")
    const litRe = new RegExp(`\\b(${NUM_WORD})\\s*lit(?:\\s+(ruoi))?\\b`);
    const litM = litRe.exec(norm);
    if (litM) {
      const hasMoneyCtx = MONEY_CONTEXT_RE.test(norm);
      const isShortStandalone =
        norm.replace(litM[0], "").replace(/\b(?:het|la|roi|nhe|nha|a)\b/g, "").trim().length === 0;
      if (hasMoneyCtx || isShortStandalone) {
        const base = parseVietnameseSmallNumber(litM[1]);
        if (base !== null) {
          const extra = litM[2] ? 50_000 : 0;
          return clampVnd(base * 100_000 + extra);
        }
      }
      return { amount_vnd: null, ambiguous: false, reason: "lit_without_money_context" };
    }

    // 6. Dạng "trăm" ngầm hiểu trăm nghìn (vd: "ba trăm rưỡi" = 350.000, "hai trăm" = 200.000)
    const tramRe = new RegExp(`\\b(${SINGLE_DIGIT_WORD})\\s+tram(?:\\s+(ruoi|${SINGLE_DIGIT_WORD}\\s+chuc))?\\b`);
    const tramM = tramRe.exec(norm);
    if (tramM) {
      const base = parseVietnameseSmallNumber(tramM[1]);
      if (base !== null && base >= 1 && base <= 9) {
        let extra = 0;
        if (tramM[2] === "ruoi") {
          extra = 50_000;
        } else if (tramM[2]) {
          const d = parseVietnameseSmallNumber(tramM[2].replace(/\s+chuc$/, ""));
          if (d !== null) extra = d * 10_000;
        }
        return clampVnd(base * 100_000 + extra);
      }
    }

    // 7. Dạng "chục" (= 10.000, vd: "năm chục" = 50.000, "hai chục rưỡi" = 25.000)
    const chucRe = new RegExp(`\\b(${SINGLE_DIGIT_WORD})\\s+chuc(?:\\s+(ruoi))?\\b`);
    const chucM = chucRe.exec(norm);
    if (chucM) {
      const base = parseVietnameseSmallNumber(chucM[1]);
      if (base !== null && base >= 1 && base <= 9) {
        const extra = chucM[2] ? 5_000 : 0;
        return clampVnd(base * 10_000 + extra);
      }
    }

    // 8. Dạng số đầy đủ có phân cách nghìn hoặc kèm "đồng" / "vnd" / "đ" (vd: "1.500.000", "1,500,000đ", "850.000đ")
    const formattedWithUnit = /\b(\d{1,3}(?:[.,]\d{3})+|\d{4,})\s*(?:dong|vnd|d)?\b/.exec(norm);
    if (formattedWithUnit) {
      const digits = formattedWithUnit[1].replace(/[.,]/g, "");
      const val = Number.parseInt(digits, 10);
      // Nếu là số trơn >= 4 chữ số không có phân cách và không có đơn vị, chỉ nhận khi có ngữ cảnh tiền hoặc >= 10000
      const hasSep = /[.,]/.test(formattedWithUnit[1]);
      const hasUnit = /(?:dong|vnd|d)\b/.test(formattedWithUnit[0]);
      if (hasSep || hasUnit || MONEY_CONTEXT_RE.test(norm)) {
        return clampVnd(val);
      }
      return { amount_vnd: null, ambiguous: true, reason: "bare_number_no_context" };
    }

    const smallWithUnit = /\b(\d+)\s*(?:dong|vnd)\b/.exec(norm);
    if (smallWithUnit) {
      return clampVnd(Number.parseInt(smallWithUnit[1], 10));
    }

    // Số đứng một mình không có đơn vị và không có ngữ cảnh tiền -> mơ hồ
    if (/\b\d+\b/.test(norm)) {
      return { amount_vnd: null, ambiguous: true, reason: "bare_number_no_unit" };
    }

    return { amount_vnd: null, ambiguous: true, reason: "unrecognized" };
  } catch {
    return { amount_vnd: null, ambiguous: true, reason: "parse_error" };
  }
}

/**
 * Quét toàn bộ đoạn bản chữ để trích tập hợp các số tiền VND có căn cứ.
 * Dùng cho validator của `intents-ai.ts` (giữ tương thích 100% với bộ test cũ và mở rộng sang củ/lít/chục/rưỡi/tỷ).
 */
export function extractMentionedAmountsVnd(rawText: string): Set<number> {
  const amounts = new Set<number>();
  if (typeof rawText !== "string" || !rawText.trim()) return amounts;

  const norm = foldViMoney(rawText);
  const found: Array<{ index: number; value: number }> = [];
  const addCandidate = (chunk: string, index: number) => {
    const parsed = parseVietnameseMoney(chunk);
    if (parsed.amount_vnd !== null && !parsed.ambiguous) {
      found.push({ index, value: parsed.amount_vnd });
    }
  };

  // Quét các cụm ứng viên bằng regex rộng theo từng đơn vị
  const patterns: RegExp[] = [
    new RegExp(
      `\\b${NUM_WORD}\\s*(?:ty|ti)(?:\\s+(?:ruoi|${SINGLE_DIGIT_WORD}\\s+tram(?:\\s+trieu)?|${SINGLE_DIGIT_WORD}))?\\b`,
      "g",
    ),
    /\b\d+(?:[.,]\d+)?\s*(?:ty|ti)\d?\b/g,
    new RegExp(
      `\\b${NUM_WORD}\\s*(?:trieu|tr|cu)(?:\\s+(?:ruoi|${SINGLE_DIGIT_WORD}\\s+tram(?:\\s+ruoi)?(?:\\s*(?:nghin|ngan|k))?|${NUM_WORD}\\s*(?:nghin|ngan|k)|${SINGLE_DIGIT_WORD}))?\\b`,
      "g",
    ),
    /\b\d+(?:[.,]\d+)?\s*(?:tr|trieu)\d\b/g,
    new RegExp(`\\b${NUM_WORD}\\s*(?:nghin|ngan|k)(?:\\s+ruoi)?\\b`, "g"),
    new RegExp(`\\b${NUM_WORD}\\s*lit(?:\\s+ruoi)?(?:\\s+[a-z]+)?\\b`, "g"),
    new RegExp(`\\b${SINGLE_DIGIT_WORD}\\s+tram(?:\\s+(?:ruoi|${SINGLE_DIGIT_WORD}\\s+chuc))?\\b`, "g"),
    new RegExp(`\\b${SINGLE_DIGIT_WORD}\\s+chuc(?:\\s+ruoi)?\\b`, "g"),
    /\b\d{1,3}(?:[.,]\d{3})+(?:\s*(?:dong|vnd|d))?\b/g,
    /\b\d{4,}(?:\s*(?:dong|vnd|d))?\b/g,
    /\b\d+\s*(?:dong|vnd)\b/g,
  ];

  for (const re of patterns) {
    for (const m of norm.matchAll(re)) {
      const span = m[0];
      const matchIndex = m.index ?? 0;
      // Kiểm tra 2 từ ngay trước cụm để loại cụm có tiền tố mơ hồ ("khoảng 2 triệu", "vài củ")
      const start = Math.max(0, matchIndex - 24);
      const before = norm.slice(start, matchIndex);
      const lastTwoWords = before.trim().split(/\s+/).slice(-2).join(" ");
      if (AMBIGUOUS_PREFIX_RE.test(lastTwoWords) || RANGE_APPROX_RE.test(`${lastTwoWords} ${span}`)) {
        continue;
      }
      if (/^\d{4,}$/.test(span)) {
        const val = Number.parseInt(span, 10);
        if (val > 0 && val <= MAX_AMOUNT_VND) found.push({ index: matchIndex, value: val });
        continue;
      }
      addCandidate(span, matchIndex);
    }
  }

  found.sort((a, b) => a.index - b.index);
  for (const item of found) {
    amounts.add(item.value);
  }

  return amounts;
}

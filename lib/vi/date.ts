/**
 * P1 Phase 1.11 — Bộ giải mã ngày kiểu Việt Nam thuần (tuyệt đối, tương đối, âm lịch).
 *
 * Quy tắc cứng:
 * - Mốc tham chiếu luôn quy về NGÀY VIỆT NAM (UTC+7), không dùng UTC của máy chủ.
 * - Mọi ngày suy ra từ cụm tương đối hoặc âm lịch đều gắn `needsConfirmation: true`
 *   để người dùng xác nhận trước khi xuất lịch (.ics / Google Calendar).
 * - Cụm mơ hồ ("tuần sau", "cuối tuần", "trước Tết", "sau Tết", ngày không tồn tại 31/04, 30/02)
 *   -> `date: null, ambiguous: true, needsConfirmation: true`.
 * - Không bao giờ ném lỗi với chuỗi bất kỳ.
 */
import {
  getTetEveSolarDateVN,
  getTetSolarDateVN,
  lunarToSolarVN,
  solarToLunarVN,
} from "./lunar.ts";

export const MAX_DATE_PHRASE_LEN = 200;

export type ResolvedDateKind = "absolute" | "relative" | "lunar";

export type VietnameseDateResolution = {
  date: string | null;
  kind: ResolvedDateKind;
  ambiguous: boolean;
  needsConfirmation: boolean;
  reason?: string;
};

export type VnDateParts = {
  year: number;
  month: number;
  day: number;
};

function foldViDate(input: string): string {
  return input
    .toLowerCase()
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatIso(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, "0")}-${pad2(m)}-${pad2(d)}`;
}

export function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * Chuyển mốc thời gian bất kỳ (Date, ISO UTC, hoặc "YYYY-MM-DD") sang ngày lịch Việt Nam (UTC+7).
 * Ví dụ: `2026-12-10T17:30:00Z` (= 00:30 ngày 11/12 giờ VN) -> `{ year: 2026, month: 12, day: 11 }`.
 */
export function toVnDateParts(ref: Date | string): VnDateParts | null {
  if (typeof ref === "string") {
    const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ref.trim());
    if (plain) {
      const y = Number(plain[1]);
      const m = Number(plain[2]);
      const d = Number(plain[3]);
      return isValidCalendarDate(y, m, d) ? { year: y, month: m, day: d } : null;
    }
    const parsed = new Date(ref);
    if (!Number.isFinite(parsed.getTime())) return null;
    const vn = new Date(parsed.getTime() + 7 * 60 * 60 * 1000);
    return {
      year: vn.getUTCFullYear(),
      month: vn.getUTCMonth() + 1,
      day: vn.getUTCDate(),
    };
  }
  if (!(ref instanceof Date) || !Number.isFinite(ref.getTime())) return null;
  const vn = new Date(ref.getTime() + 7 * 60 * 60 * 1000);
  return {
    year: vn.getUTCFullYear(),
    month: vn.getUTCMonth() + 1,
    day: vn.getUTCDate(),
  };
}

function addDays(base: VnDateParts, days: number): VnDateParts {
  const dt = new Date(Date.UTC(base.year, base.month - 1, base.day + days));
  return {
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth() + 1,
    day: dt.getUTCDate(),
  };
}

/** Thứ trong tuần theo chuẩn ISO (Thứ Hai = 1 ... Chủ nhật = 7). */
function isoDayOfWeek(parts: VnDateParts): number {
  const dow = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  return dow === 0 ? 7 : dow;
}

function compareParts(a: VnDateParts, b: VnDateParts): number {
  if (a.year !== b.year) return a.year - b.year;
  if (a.month !== b.month) return a.month - b.month;
  return a.day - b.day;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

const VI_DAY_WORDS: Readonly<Record<string, number>> = {
  mot: 1,
  hai: 2,
  ba: 3,
  bon: 4,
  tu: 4,
  nam: 5,
  sau: 6,
  bay: 7,
  tam: 8,
  chin: 9,
  muoi: 10,
};

const VI_MONTH_WORDS: Readonly<Record<string, number>> = {
  gieng: 1,
  mot: 1,
  hai: 2,
  ba: 3,
  bon: 4,
  tu: 4,
  nam: 5,
  sau: 6,
  bay: 7,
  tam: 8,
  chin: 9,
  muoi: 10,
  "muoi mot": 11,
  chap: 12,
  "muoi hai": 12,
};

function parseDayToken(tok: string): number | null {
  if (/^\d{1,2}$/.test(tok)) return Number(tok);
  return VI_DAY_WORDS[tok] ?? null;
}

function parseMonthToken(tok: string): number | null {
  const clean = tok.trim();
  if (/^\d{1,2}$/.test(clean)) return Number(clean);
  return VI_MONTH_WORDS[clean] ?? null;
}

function parseWeekday(norm: string): number | null {
  if (/\b(?:chu nhat|cn)\b/.test(norm)) return 7;
  const m = /\b(?:thu\s*(hai|ba|tu|bon|nam|sau|bay|[2-7])|t([2-7]))\b/.exec(norm);
  if (!m) return null;
  const tok = m[1] || m[2];
  switch (tok) {
    case "2":
    case "hai":
      return 1;
    case "3":
    case "ba":
      return 2;
    case "4":
    case "tu":
    case "bon":
      return 3;
    case "5":
    case "nam":
      return 4;
    case "6":
    case "sau":
      return 5;
    case "7":
    case "bay":
      return 6;
    default:
      return null;
  }
}

/** Tìm ngày dương lịch sắp tới (>= ref) cho ngày âm (lunarDay, lunarMonth, isLeap). */
function findUpcomingLunarDate(
  ref: VnDateParts,
  lunarDay: number,
  lunarMonth: number,
  isLeapMonth: boolean,
  explicitLunarYear?: number,
): VnDateParts | null {
  if (explicitLunarYear !== undefined) {
    return lunarToSolarVN(explicitLunarYear, lunarMonth, lunarDay, isLeapMonth);
  }
  const refLunar = solarToLunarVN(ref.year, ref.month, ref.day);
  for (const candYear of [refLunar.lunarYear, refLunar.lunarYear + 1, refLunar.lunarYear + 2]) {
    const solar = lunarToSolarVN(candYear, lunarMonth, lunarDay, isLeapMonth);
    if (solar && compareParts(solar, ref) >= 0) {
      return solar;
    }
  }
  return null;
}

/**
 * Giải mã cụm ngày tiếng Việt so với ngày tham chiếu của buổi ghi âm (giờ Việt Nam UTC+7).
 * Không bao giờ ném lỗi.
 */
export function resolveVietnameseDate(
  rawPhrase: string,
  referenceDateVN: Date | string,
): VietnameseDateResolution {
  try {
    if (typeof rawPhrase !== "string") {
      return { date: null, kind: "relative", ambiguous: true, needsConfirmation: true, reason: "invalid_input" };
    }
    const trimmed = rawPhrase.trim();
    if (!trimmed || trimmed.length > MAX_DATE_PHRASE_LEN) {
      return {
        date: null,
        kind: "relative",
        ambiguous: true,
        needsConfirmation: true,
        reason: trimmed ? "phrase_too_long" : "empty",
      };
    }

    const ref = toVnDateParts(referenceDateVN);
    if (!ref) {
      return { date: null, kind: "relative", ambiguous: true, needsConfirmation: true, reason: "invalid_reference" };
    }

    const norm = foldViDate(trimmed);
    if (!norm) {
      return { date: null, kind: "relative", ambiguous: true, needsConfirmation: true, reason: "empty" };
    }

    // 1. Cụm mơ hồ bắt buộc trả null + ambiguous: true
    if (/\b(?:truoc tet|sau tet|gan tet|dip tet|dau nam|cuoi nam)\b/.test(norm)) {
      return { date: null, kind: "lunar", ambiguous: true, needsConfirmation: true, reason: "ambiguous_tet" };
    }
    if (/\bcuoi tuan\b/.test(norm)) {
      return { date: null, kind: "relative", ambiguous: true, needsConfirmation: true, reason: "ambiguous_weekend" };
    }

    // 2. ÂM LỊCH (ưu tiên kiểm trước ngày dương để "15/8 âm", "mùng 1 Tết", "rằm tháng Giêng" đi đúng nhánh)
    const explicitYearM = /\bnam\s+(\d{4})\b/.exec(norm);
    const explicitYear = explicitYearM ? Number(explicitYearM[1]) : undefined;

    // 2a. 30 Tết / giao thừa
    if (/\b(?:30 tet|ba muoi tet|giao thua)\b/.test(norm)) {
      const refLunar = solarToLunarVN(ref.year, ref.month, ref.day);
      const years = explicitYear ? [explicitYear] : [refLunar.lunarYear, refLunar.lunarYear + 1, refLunar.lunarYear + 2];
      for (const y of years) {
        const eve = getTetEveSolarDateVN(y);
        if (eve && (explicitYear || compareParts(eve, ref) >= 0)) {
          return {
            date: formatIso(eve.year, eve.month, eve.day),
            kind: "lunar",
            ambiguous: false,
            needsConfirmation: true,
          };
        }
      }
      return { date: null, kind: "lunar", ambiguous: true, needsConfirmation: true, reason: "invalid_lunar" };
    }

    // 2b. Mùng <1..10> Tết / Tết Nguyên đán
    const mungTetM = /\b(?:mung|mong)\s+(\d{1,2}|mot|hai|ba|bon|tu|nam|sau|bay|tam|chin|muoi)\s+tet\b/.exec(norm);
    if (mungTetM || /\btet nguyen dan\b/.test(norm)) {
      const tetDay = mungTetM ? parseDayToken(mungTetM[1]) : 1;
      if (!tetDay || tetDay < 1 || tetDay > 10) {
        return { date: null, kind: "lunar", ambiguous: true, needsConfirmation: true, reason: "invalid_lunar" };
      }
      const refLunar = solarToLunarVN(ref.year, ref.month, ref.day);
      const years = explicitYear ? [explicitYear] : [refLunar.lunarYear, refLunar.lunarYear + 1, refLunar.lunarYear + 2];
      for (const y of years) {
        const tet1 = getTetSolarDateVN(y);
        if (!tet1) continue;
        const target = addDays(tet1, tetDay - 1);
        if (explicitYear || compareParts(target, ref) >= 0) {
          return {
            date: formatIso(target.year, target.month, target.day),
            kind: "lunar",
            ambiguous: false,
            needsConfirmation: true,
          };
        }
      }
      return { date: null, kind: "lunar", ambiguous: true, needsConfirmation: true, reason: "invalid_lunar" };
    }

    // 2c. Rằm tháng <M> / Rằm tháng Giêng / Trung thu / Rằm
    const ramThangM =
      /\bram\s+thang\s+(gieng|chap|muoi mot|muoi hai|mot|hai|ba|bon|tu|nam|sau|bay|tam|chin|muoi|\d{1,2})(?:\s+(nhuan))?\b/.exec(
        norm,
      );
    if (ramThangM) {
      const m = parseMonthToken(ramThangM[1]);
      if (!m || m < 1 || m > 12) {
        return { date: null, kind: "lunar", ambiguous: true, needsConfirmation: true, reason: "invalid_lunar" };
      }
      const solar = findUpcomingLunarDate(ref, 15, m, Boolean(ramThangM[2]), explicitYear);
      return solar
        ? { date: formatIso(solar.year, solar.month, solar.day), kind: "lunar", ambiguous: false, needsConfirmation: true }
        : { date: null, kind: "lunar", ambiguous: true, needsConfirmation: true, reason: "invalid_lunar" };
    }
    if (/\btrung thu\b/.test(norm)) {
      const solar = findUpcomingLunarDate(ref, 15, 8, false, explicitYear);
      return solar
        ? { date: formatIso(solar.year, solar.month, solar.day), kind: "lunar", ambiguous: false, needsConfirmation: true }
        : { date: null, kind: "lunar", ambiguous: true, needsConfirmation: true, reason: "invalid_lunar" };
    }

    // 2d. Ngày <D> tháng <M> [nhuận] âm [lịch] (hoặc "15/8 âm", "mùng 1 tháng 7 âm")
    const fullLunarWordM =
      /\b(?:ngay\s+|mung\s+|mong\s+)?(\d{1,2}|mot|hai|ba|bon|tu|nam|sau|bay|tam|chin|muoi)\s+thang\s+(gieng|chap|muoi mot|muoi hai|mot|hai|ba|bon|tu|nam|sau|bay|tam|chin|muoi|\d{1,2})(?:\s+(nhuan))?(?:\s+am(?:\s+lich)?)?\b/.exec(
        norm,
      );
    const hasLunarCue = /\b(?:am lich|am|nhuan|gieng|chap)\b/.test(norm);
    if (fullLunarWordM && hasLunarCue) {
      const d = parseDayToken(fullLunarWordM[1]);
      const m = parseMonthToken(fullLunarWordM[2]);
      if (!d || !m || d < 1 || d > 30 || m < 1 || m > 12) {
        return { date: null, kind: "lunar", ambiguous: true, needsConfirmation: true, reason: "invalid_lunar" };
      }
      const solar = findUpcomingLunarDate(ref, d, m, Boolean(fullLunarWordM[3]), explicitYear);
      return solar
        ? { date: formatIso(solar.year, solar.month, solar.day), kind: "lunar", ambiguous: false, needsConfirmation: true }
        : { date: null, kind: "lunar", ambiguous: true, needsConfirmation: true, reason: "invalid_lunar" };
    }

    const slashLunarM = /\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?\s*(?:(nhuan)\s*)?am(?:\s+lich)?\b/.exec(norm);
    if (slashLunarM) {
      const d = Number(slashLunarM[1]);
      const m = Number(slashLunarM[2]);
      const y = slashLunarM[3] ? Number(slashLunarM[3]) : explicitYear;
      const solar = findUpcomingLunarDate(ref, d, m, Boolean(slashLunarM[4]), y);
      return solar
        ? { date: formatIso(solar.year, solar.month, solar.day), kind: "lunar", ambiguous: false, needsConfirmation: true }
        : { date: null, kind: "lunar", ambiguous: true, needsConfirmation: true, reason: "invalid_lunar" };
    }

    // 2e. "15 âm", "mùng 1 âm", "rằm" (không nói tháng -> tìm lần sắp tới >= ref)
    const dayOnlyLunarM =
      /\b(?:mung|mong)?\s*(\d{1,2}|mot|hai|ba|bon|tu|nam|sau|bay|tam|chin|muoi)\s+am(?:\s+lich)?\b/.exec(norm);
    if (dayOnlyLunarM || /\bram\b/.test(norm)) {
      const targetLunarDay = dayOnlyLunarM ? parseDayToken(dayOnlyLunarM[1]) : 15;
      if (!targetLunarDay || targetLunarDay < 1 || targetLunarDay > 30) {
        return { date: null, kind: "lunar", ambiguous: true, needsConfirmation: true, reason: "invalid_lunar" };
      }
      const refLunar = solarToLunarVN(ref.year, ref.month, ref.day);
      // Duyệt tối đa 14 tháng âm tiếp theo để tìm ngày âm hợp lệ >= ref
      let curY = refLunar.lunarYear;
      let curM = refLunar.lunarMonth;
      for (let step = 0; step < 14; step += 1) {
        for (const leap of [false, true]) {
          const solar = lunarToSolarVN(curY, curM, targetLunarDay, leap);
          if (solar && compareParts(solar, ref) >= 0) {
            return {
              date: formatIso(solar.year, solar.month, solar.day),
              kind: "lunar",
              ambiguous: false,
              needsConfirmation: true,
            };
          }
        }
        curM += 1;
        if (curM > 12) {
          curM = 1;
          curY += 1;
        }
      }
      return { date: null, kind: "lunar", ambiguous: true, needsConfirmation: true, reason: "invalid_lunar" };
    }

    // 3. NGÀY TUYỆT ĐỐI DƯƠNG LỊCH
    // 3a. ISO YYYY-MM-DD
    const isoM = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(norm);
    if (isoM) {
      const y = Number(isoM[1]);
      const m = Number(isoM[2]);
      const d = Number(isoM[3]);
      if (!isValidCalendarDate(y, m, d)) {
        return { date: null, kind: "absolute", ambiguous: true, needsConfirmation: true, reason: "invalid_date" };
      }
      return { date: formatIso(y, m, d), kind: "absolute", ambiguous: false, needsConfirmation: false };
    }

    // 3b. DD/MM/YYYY hoặc DD-MM-YYYY hoặc DD/MM
    const dmyM = /\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?\b/.exec(norm);
    if (dmyM) {
      const d = Number(dmyM[1]);
      const m = Number(dmyM[2]);
      if (dmyM[3]) {
        const y = Number(dmyM[3]);
        if (!isValidCalendarDate(y, m, d)) {
          return { date: null, kind: "absolute", ambiguous: true, needsConfirmation: true, reason: "invalid_date" };
        }
        return { date: formatIso(y, m, d), kind: "absolute", ambiguous: false, needsConfirmation: false };
      }
      // Không có năm: chọn năm hiện tại nếu >= ref, ngược lại năm sau
      if (isValidCalendarDate(ref.year, m, d)) {
        const cand = { year: ref.year, month: m, day: d };
        if (compareParts(cand, ref) >= 0) {
          return { date: formatIso(cand.year, cand.month, cand.day), kind: "absolute", ambiguous: false, needsConfirmation: false };
        }
      }
      if (isValidCalendarDate(ref.year + 1, m, d)) {
        return { date: formatIso(ref.year + 1, m, d), kind: "absolute", ambiguous: false, needsConfirmation: false };
      }
      return { date: null, kind: "absolute", ambiguous: true, needsConfirmation: true, reason: "invalid_date" };
    }

    // 3c. "ngày 15 tháng 12 [năm 2026]"
    const viAbsM = /\b(?:ngay\s+|mung\s+|mong\s+)?(\d{1,2})\s+thang\s+(\d{1,2})(?:\s+nam\s+(\d{4}))?\b/.exec(norm);
    if (viAbsM) {
      const d = Number(viAbsM[1]);
      const m = Number(viAbsM[2]);
      if (viAbsM[3]) {
        const y = Number(viAbsM[3]);
        if (!isValidCalendarDate(y, m, d)) {
          return { date: null, kind: "absolute", ambiguous: true, needsConfirmation: true, reason: "invalid_date" };
        }
        return { date: formatIso(y, m, d), kind: "absolute", ambiguous: false, needsConfirmation: false };
      }
      if (isValidCalendarDate(ref.year, m, d) && compareParts({ year: ref.year, month: m, day: d }, ref) >= 0) {
        return { date: formatIso(ref.year, m, d), kind: "absolute", ambiguous: false, needsConfirmation: false };
      }
      if (isValidCalendarDate(ref.year + 1, m, d)) {
        return { date: formatIso(ref.year + 1, m, d), kind: "absolute", ambiguous: false, needsConfirmation: false };
      }
      return { date: null, kind: "absolute", ambiguous: true, needsConfirmation: true, reason: "invalid_date" };
    }

    // 3d. "mùng 5" / "mồng năm" (1..10 không nói tháng -> lấy lần sắp tới ĐỒNG THỜI đánh dấu needsConfirmation: true)
    const mungOnlyM = /\b(?:mung|mong)\s+(\d{1,2}|mot|hai|ba|bon|tu|nam|sau|bay|tam|chin|muoi)\b/.exec(norm);
    if (mungOnlyM) {
      const d = parseDayToken(mungOnlyM[1]);
      if (!d || d < 1 || d > 10) {
        return { date: null, kind: "absolute", ambiguous: true, needsConfirmation: true, reason: "invalid_date" };
      }
      let targetYear = ref.year;
      let targetMonth = ref.month;
      if (ref.day >= d) {
        targetMonth += 1;
        if (targetMonth > 12) {
          targetMonth = 1;
          targetYear += 1;
        }
      }
      return {
        date: formatIso(targetYear, targetMonth, d),
        kind: "absolute",
        ambiguous: false,
        needsConfirmation: true,
        reason: "missing_month",
      };
    }

    // 4. NGÀY TƯƠNG ĐỐI (luôn needsConfirmation: true)
    if (/\bhom nay\b/.test(norm)) {
      return { date: formatIso(ref.year, ref.month, ref.day), kind: "relative", ambiguous: false, needsConfirmation: true };
    }
    if (/\b(?:ngay mai|mai)\b/.test(norm)) {
      const d = addDays(ref, 1);
      return { date: formatIso(d.year, d.month, d.day), kind: "relative", ambiguous: false, needsConfirmation: true };
    }
    if (/\b(?:ngay kia|ngay mot)\b/.test(norm)) {
      const d = addDays(ref, 2);
      return { date: formatIso(d.year, d.month, d.day), kind: "relative", ambiguous: false, needsConfirmation: true };
    }
    if (/\bhom qua\b/.test(norm)) {
      const d = addDays(ref, -1);
      return { date: formatIso(d.year, d.month, d.day), kind: "relative", ambiguous: false, needsConfirmation: true };
    }

    // 4a. "đầu tháng sau"
    if (/\bdau thang sau\b/.test(norm)) {
      const nextM = ref.month === 12 ? 1 : ref.month + 1;
      const nextY = ref.month === 12 ? ref.year + 1 : ref.year;
      return { date: formatIso(nextY, nextM, 1), kind: "relative", ambiguous: false, needsConfirmation: true };
    }

    // 4b. "cuối tháng sau" / "cuối tháng [này]"
    if (/\bcuoi thang sau\b/.test(norm)) {
      const nextM = ref.month === 12 ? 1 : ref.month + 1;
      const nextY = ref.month === 12 ? ref.year + 1 : ref.year;
      return {
        date: formatIso(nextY, nextM, daysInMonth(nextY, nextM)),
        kind: "relative",
        ambiguous: false,
        needsConfirmation: true,
      };
    }
    if (/\bcuoi thang(?:\s+nay)?\b/.test(norm)) {
      return {
        date: formatIso(ref.year, ref.month, daysInMonth(ref.year, ref.month)),
        kind: "relative",
        ambiguous: false,
        needsConfirmation: true,
      };
    }

    // 4c. Thứ Hai..Chủ nhật (+ tuần này / tuần sau / tuần tới)
    const targetDow = parseWeekday(norm);
    const hasNextWeek = /\b(?:tuan sau|tuan toi)\b/.test(norm);
    const hasThisWeek = /\btuan nay\b/.test(norm);

    if (targetDow !== null) {
      const refDow = isoDayOfWeek(ref);
      const mondayOfRefWeek = addDays(ref, -(refDow - 1));
      let target: VnDateParts;
      if (hasNextWeek) {
        target = addDays(mondayOfRefWeek, 7 + (targetDow - 1));
      } else if (hasThisWeek) {
        target = addDays(mondayOfRefWeek, targetDow - 1);
      } else {
        // Không nói tuần nào: lấy lần sắp tới sau ngày tham chiếu
        const delta = (targetDow - refDow + 7) % 7 || 7;
        target = addDays(ref, delta);
      }
      return {
        date: formatIso(target.year, target.month, target.day),
        kind: "relative",
        ambiguous: false,
        needsConfirmation: true,
      };
    }

    // "tuần sau" / "tuần tới" mà không nói thứ -> mơ hồ
    if (hasNextWeek || hasThisWeek) {
      return {
        date: null,
        kind: "relative",
        ambiguous: true,
        needsConfirmation: true,
        reason: "missing_weekday",
      };
    }

    return { date: null, kind: "relative", ambiguous: true, needsConfirmation: true, reason: "unrecognized" };
  } catch {
    return { date: null, kind: "relative", ambiguous: true, needsConfirmation: true, reason: "parse_error" };
  }
}

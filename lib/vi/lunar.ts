/**
 * P1 Phase 1.11 — Thuật toán đổi lịch Âm – Dương chuẩn Việt Nam (múi giờ UTC+7).
 *
 * Thuần JS, không thư viện ngoài, không đụng DB.
 * Cài đặt theo thuật toán thiên văn Jean Meeus / Hồ Ngọc Đức cho múi giờ UTC+7:
 * - Tính ngày Sóc (New Moon) bằng chuỗi lượng giác Meeus.
 * - Tính kinh độ Mặt Trời (Sun Longitude) lúc 00:00 UTC+7 để xác định Trung Khí & tháng nhuận.
 * - Hỗ trợ tra cứu 1900–2100 (chính xác từng ngày cho múi giờ Việt Nam).
 */

const PI = Math.PI;
const VN_TIMEZONE = 7;

function intPart(x: number): number {
  return Math.floor(x);
}

/** Đổi ngày dương lịch (dd/mm/yyyy) sang Julian Day Number (JDN). */
export function jdFromDate(dd: number, mm: number, yy: number): number {
  const a = intPart((14 - mm) / 12);
  const y = yy + 4800 - a;
  const m = mm + 12 * a - 3;
  let jd =
    dd +
    intPart((153 * m + 2) / 5) +
    365 * y +
    intPart(y / 4) -
    intPart(y / 100) +
    intPart(y / 400) -
    32045;
  if (jd < 2299161) {
    jd = dd + intPart((153 * m + 2) / 5) + 365 * y + intPart(y / 4) - 32083;
  }
  return jd;
}

/** Đổi Julian Day Number (JDN) sang ngày dương lịch. */
export function jdToDate(jd: number): { day: number; month: number; year: number } {
  let a: number;
  let b: number;
  let c: number;
  if (jd > 2299160) {
    a = jd + 32044;
    b = intPart((4 * a + 3) / 146097);
    c = a - intPart((b * 146097) / 4);
  } else {
    b = 0;
    c = jd + 32082;
  }
  const d = intPart((4 * c + 3) / 1461);
  const e = c - intPart((1461 * d) / 4);
  const m = intPart((5 * e + 2) / 153);
  const day = e - intPart((153 * m + 2) / 5) + 1;
  const month = m + 3 - 12 * intPart(m / 10);
  const year = b * 100 + d - 4800 + intPart(m / 10);
  return { day, month, year };
}

/** Tính Julian Day của điểm Sóc (New Moon) thứ k kể từ 1/1/1900 (Meeus Ch. 49). */
function newMoon(k: number): number {
  const T = k / 1236.85;
  const T2 = T * T;
  const T3 = T2 * T;
  const dr = PI / 180;
  let jd1 = 2415020.75933 + 29.53058868 * k + 0.0001178 * T2 - 0.000000155 * T3;
  jd1 += 0.00033 * Math.sin((166.56 + 132.87 * T - 0.009173 * T2) * dr);
  const M = 359.2242 + 29.10535608 * k - 0.0000333 * T2 - 0.00000347 * T3;
  const Mpr = 306.0253 + 385.81691806 * k + 0.0107306 * T2 + 0.00001236 * T3;
  const F = 21.2964 + 390.67050646 * k - 0.0016528 * T2 - 0.00000239 * T3;
  let c1 = (0.1734 - 0.000393 * T) * Math.sin(M * dr) + 0.0021 * Math.sin(2 * dr * M);
  c1 = c1 - 0.4068 * Math.sin(Mpr * dr) + 0.0161 * Math.sin(dr * 2 * Mpr);
  c1 -= 0.0004 * Math.sin(dr * 3 * Mpr);
  c1 = c1 + 0.0104 * Math.sin(dr * 2 * F) - 0.0051 * Math.sin(dr * (M + Mpr));
  c1 = c1 - 0.0074 * Math.sin(dr * (M - Mpr)) + 0.0004 * Math.sin(dr * (2 * F + M));
  c1 = c1 - 0.0004 * Math.sin(dr * (2 * F - M)) - 0.0006 * Math.sin(dr * (2 * F + Mpr));
  c1 = c1 + 0.001 * Math.sin(dr * (2 * F - Mpr)) + 0.0005 * Math.sin(dr * (2 * Mpr + M));
  let deltaT: number;
  if (T < -11) {
    deltaT = 0.001 + 0.000839 * T + 0.0002261 * T2 - 0.00000845 * T3 - 0.000000081 * T * T3;
  } else {
    deltaT = -0.000278 + 0.000265 * T + 0.000262 * T2;
  }
  return jd1 + c1 - deltaT;
}

/** Kinh độ Mặt Trời (độ, 0..360) tại thời điểm Julian Day jdn (Meeus Ch. 25). */
function sunLongitude(jdn: number): number {
  const T = (jdn - 2451545.0) / 36525;
  const T2 = T * T;
  const dr = PI / 180;
  const M = 357.5291 + 35999.0503 * T - 0.0001559 * T2 - 0.00000048 * T * T2;
  const L0 = 280.46645 + 36000.76983 * T + 0.0003032 * T2;
  let dl = (1.9146 - 0.004817 * T - 0.000014 * T2) * Math.sin(dr * M);
  dl = dl + (0.019993 - 0.000101 * T) * Math.sin(dr * 2 * M) + 0.00029 * Math.sin(dr * 3 * M);
  let L = (L0 + dl) * dr;
  L = L - PI * 2 * intPart(L / (PI * 2));
  return L;
}

function getSunLongitudeSector(dayNumber: number, timeZone = VN_TIMEZONE): number {
  return intPart((sunLongitude(dayNumber - 0.5 - timeZone / 24.0) / PI) * 6);
}

function getNewMoonDay(k: number, timeZone = VN_TIMEZONE): number {
  return intPart(newMoon(k) + 0.5 + timeZone / 24.0);
}

/** Ngày mùng 1 tháng 11 âm lịch (chứa Đông Chí) của năm dương lịch yy. */
function getLunarMonth11(yy: number, timeZone = VN_TIMEZONE): number {
  const off = jdFromDate(31, 12, yy) - 2415021;
  const k = intPart(off / 29.530588853);
  let nm = getNewMoonDay(k, timeZone);
  const sunLong = getSunLongitudeSector(nm, timeZone);
  if (sunLong >= 9) {
    nm = getNewMoonDay(k - 1, timeZone);
  }
  return nm;
}

/** Vị trí tháng nhuận tính từ tháng 11 âm lịch a11. */
function getLeapMonthOffset(a11: number, timeZone = VN_TIMEZONE): number {
  const k = intPart((a11 - 2415021.076998695) / 29.530588853 + 0.5);
  let last = 0;
  let i = 1;
  let arc = getSunLongitudeSector(getNewMoonDay(k + i, timeZone), timeZone);
  do {
    last = arc;
    i += 1;
    arc = getSunLongitudeSector(getNewMoonDay(k + i, timeZone), timeZone);
  } while (arc !== last && i < 14);
  return i - 1;
}

export type LunarDate = {
  lunarDay: number;
  lunarMonth: number;
  lunarYear: number;
  isLeapMonth: boolean;
};

export type SolarDate = {
  year: number;
  month: number;
  day: number;
};

/** Đổi ngày dương lịch sang âm lịch Việt Nam (UTC+7). */
export function solarToLunarVN(year: number, month: number, day: number): LunarDate {
  const dayNumber = jdFromDate(day, month, year);
  const k = intPart((dayNumber - 2415021.076998695) / 29.530588853);
  let monthStart = getNewMoonDay(k + 1, VN_TIMEZONE);
  if (monthStart > dayNumber) {
    monthStart = getNewMoonDay(k, VN_TIMEZONE);
  }
  let a11 = getLunarMonth11(year, VN_TIMEZONE);
  let b11 = a11;
  let lunarYear: number;
  if (a11 >= monthStart) {
    lunarYear = year;
    a11 = getLunarMonth11(year - 1, VN_TIMEZONE);
  } else {
    lunarYear = year + 1;
    b11 = getLunarMonth11(year + 1, VN_TIMEZONE);
  }
  const lunarDay = dayNumber - monthStart + 1;
  const diff = intPart((monthStart - a11) / 29);
  let isLeapMonth = false;
  let lunarMonth = diff + 11;
  if (b11 - a11 > 365) {
    const leapMonthDiff = getLeapMonthOffset(a11, VN_TIMEZONE);
    if (diff >= leapMonthDiff) {
      lunarMonth = diff + 10;
      if (diff === leapMonthDiff) {
        isLeapMonth = true;
      }
    }
  }
  if (lunarMonth > 12) {
    lunarMonth -= 12;
  }
  if (lunarMonth >= 11 && diff < 4) {
    lunarYear -= 1;
  }
  return { lunarDay, lunarMonth, lunarYear, isLeapMonth };
}

/**
 * Đổi ngày âm lịch Việt Nam (UTC+7) sang ngày dương lịch.
 * Trả `null` nếu ngày âm không tồn tại (ví dụ: ngày 30 trong tháng thiếu 29 ngày, hoặc tháng nhuận không có).
 */
export function lunarToSolarVN(
  lunarYear: number,
  lunarMonth: number,
  lunarDay: number,
  isLeapMonth = false,
): SolarDate | null {
  if (
    !Number.isInteger(lunarYear) ||
    lunarYear < 1900 ||
    lunarYear > 2100 ||
    !Number.isInteger(lunarMonth) ||
    lunarMonth < 1 ||
    lunarMonth > 12 ||
    !Number.isInteger(lunarDay) ||
    lunarDay < 1 ||
    lunarDay > 30
  ) {
    return null;
  }

  let a11: number;
  let b11: number;
  if (lunarMonth < 11) {
    a11 = getLunarMonth11(lunarYear - 1, VN_TIMEZONE);
    b11 = getLunarMonth11(lunarYear, VN_TIMEZONE);
  } else {
    a11 = getLunarMonth11(lunarYear, VN_TIMEZONE);
    b11 = getLunarMonth11(lunarYear + 1, VN_TIMEZONE);
  }

  const k = intPart(0.5 + (a11 - 2415021.076998695) / 29.530588853);
  let off = lunarMonth - 11;
  if (off < 0) off += 12;

  const hasLeapYear = b11 - a11 > 365;
  if (hasLeapYear) {
    const leapOff = getLeapMonthOffset(a11, VN_TIMEZONE);
    let leapMonth = leapOff - 2;
    if (leapMonth < 0) leapMonth += 12;
    if (isLeapMonth && lunarMonth !== leapMonth) {
      return null;
    }
    if (isLeapMonth || off >= leapOff) {
      off += 1;
    }
  } else if (isLeapMonth) {
    return null;
  }

  const monthStart = getNewMoonDay(k + off, VN_TIMEZONE);
  const nextMonthStart = getNewMoonDay(k + off + 1, VN_TIMEZONE);
  const monthLength = nextMonthStart - monthStart;
  if (lunarDay > monthLength) {
    return null;
  }

  const jd = monthStart + lunarDay - 1;
  return jdToDate(jd);
}

/** Ngày dương lịch của Mùng 1 Tết Nguyên đán năm âm lịch `lunarYear` (UTC+7). */
export function getTetSolarDateVN(lunarYear: number): SolarDate | null {
  return lunarToSolarVN(lunarYear, 1, 1, false);
}

/** Ngày cuối năm âm lịch (30 Tết hoặc 29 Tết nếu tháng Chạp thiếu = ngay trước Mùng 1 Tết). */
export function getTetEveSolarDateVN(upcomingTetLunarYear: number): SolarDate | null {
  const tet = getTetSolarDateVN(upcomingTetLunarYear);
  if (!tet) return null;
  return jdToDate(jdFromDate(tet.day, tet.month, tet.year) - 1);
}

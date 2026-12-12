import assert from "node:assert/strict";
import test from "node:test";

import { resolveVietnameseDate, toVnDateParts } from "../../lib/vi/date.ts";
import { lunarToSolarVN, solarToLunarVN } from "../../lib/vi/lunar.ts";

/**
 * 1. Bảng kiểm tối thiểu 40 ca ngày tương đối & tuyệt đối kiểu Việt (P1 Phase 1.11)
 *    gồm: ranh giới tháng/năm, tháng 2 năm nhuận (2028), 00:30 sáng giờ VN (= 17:30 UTC hôm trước),
 *    "thứ Sáu tuần sau" khi hôm nay đã là thứ Sáu, mùng 5 không nói tháng, các ca mơ hồ -> null.
 */
const DATE_CASES = [
  // Tuyệt đối đầy đủ (không cần xác nhận)
  ["15/12/2026", "2026-12-10", "2026-12-15", "absolute", false, false],
  ["2026-12-25", "2026-12-10", "2026-12-25", "absolute", false, false],
  ["ngày 5 tháng 1 năm 2027", "2026-12-10", "2027-01-05", "absolute", false, false],
  ["29/02/2028", "2028-02-01", "2028-02-29", "absolute", false, false],
  ["15/12", "2026-12-10", "2026-12-15", "absolute", false, false],
  ["15/12", "2026-12-20", "2027-12-15", "absolute", false, false],
  ["ngày 15 tháng 12", "2026-12-10", "2026-12-15", "absolute", false, false],

  // Mùng 1..10 không nói tháng -> lấy lần sắp tới + needsConfirmation: true
  ["mùng 5", "2026-12-28", "2027-01-05", "absolute", false, true],
  ["mồng năm", "2026-12-28", "2027-01-05", "absolute", false, true],
  ["mùng 5", "2026-12-01", "2026-12-05", "absolute", false, true],
  ["mùng 5", "2026-12-05", "2027-01-05", "absolute", false, true],
  ["mồng mười", "2026-02-15", "2026-03-10", "absolute", false, true],
  ["mùng 1", "2026-12-15", "2027-01-01", "absolute", false, true],

  // Hôm nay / ngày mai / ngày kia / hôm qua (kể cả ranh giới tháng/năm & 00:30 VN)
  ["hôm nay", "2026-12-10T17:30:00Z", "2026-12-11", "relative", false, true], // 00:30 ngày 11/12 giờ VN!
  ["ngày mai", "2026-12-10T17:30:00Z", "2026-12-12", "relative", false, true],
  ["ngày mai", "2026-12-31", "2027-01-01", "relative", false, true],
  ["ngày kia", "2026-12-30", "2027-01-01", "relative", false, true],
  ["ngày mai", "2028-02-28", "2028-02-29", "relative", false, true], // năm nhuận 2028
  ["ngày mai", "2027-02-28", "2027-03-01", "relative", false, true], // không nhuận 2027
  ["hôm qua", "2027-01-01", "2026-12-31", "relative", false, true],

  // Thứ trong tuần (2026-12-11 là Thứ Sáu)
  ["thứ Sáu tuần sau", "2026-12-11", "2026-12-18", "relative", false, true],
  ["thứ Sáu tuần tới", "2026-12-11", "2026-12-18", "relative", false, true],
  ["thứ Hai tuần sau", "2026-12-11", "2026-12-14", "relative", false, true],
  ["Chủ nhật tuần này", "2026-12-11", "2026-12-13", "relative", false, true],
  ["Chủ nhật tuần sau", "2026-12-11", "2026-12-20", "relative", false, true],
  ["thứ Ba tuần này", "2026-12-11", "2026-12-08", "relative", false, true],
  ["thứ Tư tuần sau", "2026-12-30", "2027-01-06", "relative", false, true], // vắt qua năm mới
  ["thứ Sáu", "2026-12-11", "2026-12-18", "relative", false, true], // hôm nay đã là T6 -> T6 tới
  ["thứ Bảy", "2026-12-11", "2026-12-12", "relative", false, true],
  ["t5 tuần sau", "2026-12-11", "2026-12-17", "relative", false, true],
  ["cn tuần sau", "2026-12-11", "2026-12-20", "relative", false, true],

  // Đầu tháng sau / cuối tháng (tháng 2 thường, tháng 2 nhuận 2028, tháng 4/30 ngày, tháng 12)
  ["cuối tháng", "2026-04-10", "2026-04-30", "relative", false, true],
  ["cuối tháng", "2026-12-10", "2026-12-31", "relative", false, true],
  ["cuối tháng", "2027-02-05", "2027-02-28", "relative", false, true],
  ["cuối tháng", "2028-02-05", "2028-02-29", "relative", false, true], // năm nhuận 2028!
  ["đầu tháng sau", "2026-12-15", "2027-01-01", "relative", false, true],
  ["đầu tháng sau", "2028-02-15", "2028-03-01", "relative", false, true],
  ["cuối tháng sau", "2028-01-10", "2028-02-29", "relative", false, true],

  // Ca mơ hồ & ngày không tồn tại -> date: null, ambiguous: true
  ["tuần sau", "2026-12-11", null, "relative", true, true],
  ["tuần tới", "2026-12-11", null, "relative", true, true],
  ["cuối tuần", "2026-12-11", null, "relative", true, true],
  ["trước Tết", "2026-12-11", null, "lunar", true, true],
  ["sau Tết", "2026-12-11", null, "lunar", true, true],
  ["31/04/2026", "2026-04-01", null, "absolute", true, true],
  ["30/02/2026", "2026-02-01", null, "absolute", true, true],
  ["29/02/2027", "2027-02-01", null, "absolute", true, true],
  ["", "2026-12-11", null, "relative", true, true],
];

test(`Bảng kiểm ngày tương đối & tuyệt đối (${DATE_CASES.length} ca >= 40)`, () => {
  assert.ok(DATE_CASES.length >= 40, `Cần >= 40 ca, hiện có ${DATE_CASES.length}`);
  for (const [phrase, ref, expDate, expKind, expAmb, expNeedsConfirm] of DATE_CASES) {
    const res = resolveVietnameseDate(phrase, ref);
    assert.equal(
      res.date,
      expDate,
      `Sai date cho "${phrase}" (ref=${ref}): nhận ${res.date}, kỳ vọng ${expDate} (reason=${res.reason})`,
    );
    assert.equal(res.kind, expKind, `Sai kind cho "${phrase}"`);
    assert.equal(res.ambiguous, expAmb, `Sai ambiguous cho "${phrase}"`);
    assert.equal(res.needsConfirmation, expNeedsConfirm, `Sai needsConfirmation cho "${phrase}"`);
  }
});

test("toVnDateParts quy đổi đúng 00:30 sáng giờ VN (= 17:30 UTC hôm trước)", () => {
  const parts = toVnDateParts("2026-12-10T17:30:00Z");
  assert.deepEqual(parts, { year: 2026, month: 12, day: 11 });
});

/**
 * 2. Bảng đối chiếu tối thiểu 12 mốc âm lịch Việt Nam (UTC+7):
 *    Đối chiếu độc lập với bảng lịch Vạn Niên Việt Nam (Hồ Ngọc Đức / Lịch Việt Nam)
 *    và xác minh vòng ngược solarToLunarVN <-> lunarToSolarVN.
 */
const LUNAR_MILESTONES = [
  // [label, lunarYear, lunarMonth, lunarDay, isLeap, expectedSolarIso]
  ["Tết Nguyên đán 2024 (Giáp Thìn)", 2024, 1, 1, false, "2024-02-10"],
  ["Rằm tháng Giêng 2024", 2024, 1, 15, false, "2024-02-24"],
  ["Tết Nguyên đán 2025 (Ất Tỵ)", 2025, 1, 1, false, "2025-01-29"],
  ["Rằm tháng Giêng 2025", 2025, 1, 15, false, "2025-02-12"],
  ["Giỗ Tổ Hùng Vương 2025 (10/3 âm)", 2025, 3, 10, false, "2025-04-07"],
  ["Mùng 1 tháng 6 âm 2025", 2025, 6, 1, false, "2025-06-25"],
  ["Mùng 1 tháng 6 nhuận 2025 (năm có tháng nhuận)", 2025, 6, 1, true, "2025-07-25"],
  ["Rằm tháng 6 nhuận 2025", 2025, 6, 15, true, "2025-08-08"],
  ["Rằm tháng 7 (Vu Lan) 2025", 2025, 7, 15, false, "2025-09-06"],
  ["Rằm tháng 8 (Trung thu) 2025", 2025, 8, 15, false, "2025-10-06"],
  ["Tết Nguyên đán 2026 (Bính Ngọ)", 2026, 1, 1, false, "2026-02-17"],
  ["Rằm tháng Giêng 2026", 2026, 1, 15, false, "2026-03-03"],
  ["Rằm tháng 8 (Trung thu) 2026", 2026, 8, 15, false, "2026-09-25"],
  ["Tết Nguyên đán 2027 (Đinh Mùi)", 2027, 1, 1, false, "2027-02-06"],
  ["Rằm tháng Giêng 2027", 2027, 1, 15, false, "2027-02-20"],
  ["Tết Nguyên đán 2028 (Mậu Thân)", 2028, 1, 1, false, "2028-01-26"],
];

test(`Đối chiếu ${LUNAR_MILESTONES.length} mốc âm lịch (>= 12) + kiểm tra vòng ngược solarToLunarVN`, () => {
  assert.ok(LUNAR_MILESTONES.length >= 12);
  for (const [label, ly, lm, ld, isLeap, expectedIso] of LUNAR_MILESTONES) {
    const solar = lunarToSolarVN(ly, lm, ld, isLeap);
    assert.ok(solar, `Không đổi được mốc: ${label}`);
    const actualIso = `${solar.year}-${String(solar.month).padStart(2, "0")}-${String(solar.day).padStart(2, "0")}`;
    assert.equal(actualIso, expectedIso, `Lệch mốc "${label}": nhận ${actualIso}, kỳ vọng ${expectedIso}`);

    // Vòng ngược
    const back = solarToLunarVN(solar.year, solar.month, solar.day);
    assert.deepEqual(
      back,
      { lunarYear: ly, lunarMonth: lm, lunarDay: ld, isLeapMonth: isLeap },
      `Vòng ngược lệch tại ${label}`,
    );
  }
});

test("Giải mã các cụm ngày âm lịch qua resolveVietnameseDate (luôn needsConfirmation=true)", () => {
  const cases = [
    ["mùng 1 Tết", "2026-12-10", "2027-02-06"],
    ["30 Tết", "2026-12-10", "2027-02-05"],
    ["rằm tháng Giêng", "2026-12-10", "2027-02-20"],
    ["rằm tháng 8", "2025-09-01", "2025-10-06"],
    ["Trung thu", "2025-09-01", "2025-10-06"],
    ["15 âm", "2025-01-30", "2025-02-12"],
    ["rằm", "2025-01-30", "2025-02-12"],
    ["mùng 1 âm", "2025-01-30", "2025-02-28"],
    ["giỗ ông ngày 20 tháng 3 âm", "2025-04-01", "2025-04-17"],
    ["ngày 15 tháng 6 nhuận âm", "2025-07-01", "2025-08-08"],
  ];
  for (const [phrase, ref, expDate] of cases) {
    const res = resolveVietnameseDate(phrase, ref);
    assert.equal(res.date, expDate, `Sai cho "${phrase}" (ref=${ref}): nhận ${res.date}, kỳ vọng ${expDate}`);
    assert.equal(res.kind, "lunar");
    assert.equal(res.ambiguous, false);
    assert.equal(res.needsConfirmation, true);
  }
});

test("Thuộc tính: 1000 chuỗi ngẫu nhiên vào resolveVietnameseDate không ném lỗi và date luôn hợp lệ hoặc null", () => {
  const alphabet = "0123456789/- ngàythángnămmùngmồngrằmâmnhuậntếtchủnhậtthứtuầnsaucuốiđầu🚀";
  let seed = 20261212;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  for (let i = 0; i < 1000; i += 1) {
    const len = Math.floor(nextRand() * 50);
    let str = "";
    for (let j = 0; j < len; j += 1) {
      str += alphabet[Math.floor(nextRand() * alphabet.length)];
    }
    const res = resolveVietnameseDate(str, "2026-12-11");
    if (res.date !== null) {
      assert.match(res.date, /^\d{4}-\d{2}-\d{2}$/, `Ngày trả về phải đúng ISO: ${res.date}`);
      const [y, m, d] = res.date.split("-").map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d));
      assert.equal(dt.getUTCFullYear(), y);
      assert.equal(dt.getUTCMonth() + 1, m);
      assert.equal(dt.getUTCDate(), d);
    }
  }
});

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  canSendToChiaMoney,
  CHIAMONEY_MAX_CHARS,
  CHIAMONEY_MAX_LINES,
  formatChiaMoneyBatch,
  formatChiaMoneyLine,
  formatIncidentPlainText,
  formatPoiPlainText,
  getChiaMoneyShareUrl,
  maskSensitiveNumbers,
} from "../../lib/intents/handoff.ts";

const baseExpense = (overrides = {}) => ({
  amount_vnd: 100000,
  currency: "VND",
  payer: null,
  participants: [],
  category: null,
  note: null,
  date: null,
  ...overrides,
});

test("1. Ví dụ chuẩn tiếng Việt có dấu đầy đủ trường", () => {
  const res = formatChiaMoneyLine(
    baseExpense({ date: "2026-12-09", note: "Ăn lẩu", amount_vnd: 850000, payer: "Nam" }),
    { tz: "Asia/Ho_Chi_Minh" },
  );
  assert.equal(res.line, "09/12 Ăn lẩu 850.000 Nam trả");
  assert.deepEqual(res.warnings, []);
});

test("2. Bỏ ngày và người trả khi null, dùng category khi note null", () => {
  const res = formatChiaMoneyLine(
    baseExpense({ date: null, note: null, category: "taxi", amount_vnd: 120000, payer: null }),
    { tz: "Asia/Ho_Chi_Minh" },
  );
  assert.equal(res.line, "taxi 120.000");
  assert.deepEqual(res.warnings, []);
});

test("3. Tên người trả hai chữ (Lan Anh)", () => {
  const res = formatChiaMoneyLine(
    baseExpense({ date: "2026-05-03", note: "Bún chả", amount_vnd: 180000, payer: "Lan Anh" }),
    { tz: "Asia/Ho_Chi_Minh" },
  );
  assert.equal(res.line, "03/05 Bún chả 180.000 Lan Anh trả");
});

test("4. Tiền ngoại tệ (USD) thêm mã tiền và cảnh báo tỷ giá", () => {
  const res = formatChiaMoneyLine(
    baseExpense({ date: "2026-08-14", note: "Vé bảo tàng", amount_vnd: 25, currency: "USD", payer: "Huy" }),
    { tz: "Asia/Ho_Chi_Minh" },
  );
  assert.equal(res.line, "14/08 Vé bảo tàng 25 USD Huy trả");
  assert.ok(res.warnings.includes("ChiaMoney sẽ hỏi lại tỷ giá"));
  assert.ok(res.warningCodes.includes("non_vnd_currency"));
});

test("5. Ghi chú chứa số điện thoại 10 chữ số bị che", () => {
  const res = formatChiaMoneyLine(
    baseExpense({ note: "Đặt bàn anh Hùng 0912345678", amount_vnd: 500000 }),
    { tz: "Asia/Ho_Chi_Minh" },
  );
  assert.equal(res.line, "Đặt bàn anh Hùng *** 500.000");
  assert.ok(!res.line.includes("0912345678"));
});

test("6. Ghi chú chứa số tài khoản hoặc SĐT có dấu cách/chấm bị che", () => {
  assert.equal(maskSensitiveNumbers("STK 19034567890123 và 0912 345 678"), "STK *** và ***");
  assert.equal(maskSensitiveNumbers("ăn phở 150.000"), "ăn phở 150.000");
});

test("7. Ghi chú chứa dấu |, xuống dòng và tab bị dọn sạch", () => {
  const res = formatChiaMoneyLine(
    baseExpense({ note: "Tiền phòng |\ttầng 3\nphòng 302\r\ncó ăn sáng", amount_vnd: 900000 }),
    { tz: "Asia/Ho_Chi_Minh" },
  );
  assert.equal(res.line, "Tiền phòng tầng 3 phòng 302 có ăn sáng 900.000");
  assert.ok(!res.line.includes("|"));
  assert.ok(!res.line.includes("\n"));
  assert.ok(!res.line.includes("\t"));
});

test("8. Ghi chú dài hơn 60 ký tự được rút gọn còn tối đa 60 ký tự", () => {
  const longNote = "Mua hải sản tươi sống ở chợ Cát Bà gồm tôm hùm cua ghẹ mực ống và nước ngọt";
  const res = formatChiaMoneyLine(baseExpense({ note: longNote, amount_vnd: 1500000 }), {
    tz: "Asia/Ho_Chi_Minh",
  });
  const descOnly = res.line.replace(/ 1\.500\.000$/, "");
  assert.ok(descOnly.length <= 60, `desc length was ${descOnly.length}`);
});

test("9. Có participants: KHÔNG ghép 'cho X', chỉ thêm cảnh báo chọn người cùng chia", () => {
  const res = formatChiaMoneyLine(
    baseExpense({
      date: "2026-12-09",
      note: "Cà phê",
      amount_vnd: 200000,
      payer: "Minh",
      participants: ["Minh", "Lan", "Tuấn"],
    }),
    { tz: "Asia/Ho_Chi_Minh" },
  );
  assert.equal(res.line, "09/12 Cà phê 200.000 Minh trả");
  assert.ok(!res.line.includes("cho "));
  assert.ok(res.warnings.includes("Chọn người cùng chia trong ChiaMoney"));
  assert.ok(res.warningCodes.includes("select_participants"));
});

test("10. amount_vnd là null -> không cho gửi (canSendToChiaMoney = false)", () => {
  const exp = baseExpense({ amount_vnd: null, note: "Ăn trưa" });
  assert.equal(canSendToChiaMoney(exp), false);
  const res = formatChiaMoneyLine(exp, { tz: "Asia/Ho_Chi_Minh" });
  assert.equal(res.line, "");
  assert.ok(res.warningCodes.includes("missing_amount"));
});

test("11. ISO timestamp qua nửa đêm UTC được đổi đúng ngày giờ Việt Nam (+07:00)", () => {
  const res = formatChiaMoneyLine(
    baseExpense({ date: "2026-12-09T18:30:00Z", note: "Ăn khuya", amount_vnd: 90000 }),
    { tz: "Asia/Ho_Chi_Minh" },
  );
  assert.equal(res.line, "10/12 Ăn khuya 90.000");
});

test("12. Số tiền hàng chục triệu phân tách dấu chấm nghìn chính xác", () => {
  const res = formatChiaMoneyLine(
    baseExpense({ note: "Thuê xe 16 chỗ", amount_vnd: 12500000, payer: "Anh Khoa" }),
    { tz: "Asia/Ho_Chi_Minh" },
  );
  assert.equal(res.line, "Thuê xe 16 chỗ 12.500.000 Anh Khoa trả");
});

test("13. Gửi nhiều hợp lệ: mỗi khoản một dòng, gộp cảnh báo không trùng", () => {
  const batch = formatChiaMoneyBatch([
    baseExpense({ date: "2026-12-09", note: "Ăn sáng", amount_vnd: 120000, payer: "Nam", participants: ["Nam", "An"] }),
    baseExpense({ date: "2026-12-09", note: "Vé tàu", amount_vnd: 25, currency: "USD", payer: "An", participants: ["Nam", "An"] }),
  ]);
  assert.equal(batch.ok, true);
  if (batch.ok) {
    assert.equal(batch.lineCount, 2);
    assert.equal(batch.text, "09/12 Ăn sáng 120.000 Nam trả\n09/12 Vé tàu 25 USD An trả");
    assert.equal(batch.warningCodes.length, 2);
  }
});

test("14. Gửi nhiều vượt 40 dòng -> báo lỗi too_many_lines, không cắt ngầm", () => {
  const items = Array.from({ length: CHIAMONEY_MAX_LINES + 1 }, (_, i) =>
    baseExpense({ note: `Khoản ${i + 1}`, amount_vnd: 10000 }),
  );
  const batch = formatChiaMoneyBatch(items);
  assert.equal(batch.ok, false);
  if (!batch.ok) assert.equal(batch.error, "too_many_lines");
});

test("15. Gửi nhiều vượt 4000 ký tự -> báo lỗi too_many_chars, không cắt ngầm", () => {
  const items = Array.from({ length: 40 }, () =>
    baseExpense({
      date: "2026-12-09",
      note: "A".repeat(60),
      amount_vnd: 100000000,
      payer: "Nguyễn Hoàng Minh Quang Hải Anh",
    }),
  );
  const batch = formatChiaMoneyBatch(items);
  assert.equal(batch.ok, false);
  if (!batch.ok) {
    assert.equal(batch.error, "too_many_chars");
    assert.ok(batch.charCount > CHIAMONEY_MAX_CHARS);
  }
});

test("16. Đối chiếu các ca mẫu trong tests/fixtures/chiamoney-lines.txt (đã chạy qua bộ tách thật của ChiaMoney)", () => {
  const fixturePath = path.join(process.cwd(), "tests/fixtures/chiamoney-lines.txt");
  const lines = fs
    .readFileSync(fixturePath, "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  assert.ok(lines.length >= 14, `cần ít nhất 14 ca, có ${lines.length}`);

  for (const row of lines) {
    const [jsonPart, expected] = row.split(" => ");
    const parsed = JSON.parse(jsonPart);
    const actual = formatChiaMoneyLine(parsed, { tz: "Asia/Ho_Chi_Minh" }).line;
    assert.equal(actual, expected);
  }
});

test("17. formatPoiPlainText chỉ gắn tọa độ khi use_session_geo=true và có sessionGeo", () => {
  const withGeo = formatPoiPlainText(
    { name: "Bến tàu Gia Luận", note: "Cổng đón khách", use_session_geo: true },
    { lat: 20.801234, lng: 107.012344 },
  );
  assert.equal(withGeo, "Điểm: Bến tàu Gia Luận - Cổng đón khách - 20.80123, 107.01234");

  const withoutGeoFlag = formatPoiPlainText(
    { name: "Bến tàu Gia Luận", note: "Cổng đón khách", use_session_geo: false },
    { lat: 20.801234, lng: 107.012344 },
  );
  assert.equal(withoutGeoFlag, "Điểm: Bến tàu Gia Luận - Cổng đón khách");
  assert.ok(!withoutGeoFlag.includes("20.80123"));
});

test("18. formatIncidentPlainText và getChiaMoneyShareUrl (không query/hash)", () => {
  const incText = formatIncidentPlainText({
    summary: "Ngập nước sâu 40cm",
    severity: "high",
    location_text: "Ngã tư Hàng Xanh",
    time_text: "18h30 hôm qua",
  });
  assert.equal(incText, "Sự cố: Ngập nước sâu 40cm - Cao - Ngã tư Hàng Xanh - 18h30 hôm qua");

  assert.equal(getChiaMoneyShareUrl("https://chiamoney.vercel.app/"), "https://chiamoney.vercel.app/share-target");
  assert.equal(
    getChiaMoneyShareUrl("https://chiamoney.vercel.app/something?foo=bar#baz"),
    "https://chiamoney.vercel.app/share-target",
  );
  assert.equal(getChiaMoneyShareUrl(undefined), null);
  assert.equal(getChiaMoneyShareUrl("javascript:alert(1)"), null);
});

test("19. Ghi chú có số tiền không làm ChiaMoney cộng sai (850k + 850.000 = 850.850)", () => {
  const base = { date: "2026-12-09", category: null, currency: "VND", payer: "Nam", participants: [] };
  const cases = [
    ["ăn lẩu 850k", "09/12 ăn lẩu 850.000 Nam trả"],
    ["hải sản 1,5tr", "09/12 hải sản 850.000 Nam trả"],
    ["cafe 120 nghìn", "09/12 cafe 850.000 Nam trả"],
    ["850.000 tiền phòng", "09/12 tiền phòng 850.000 Nam trả"],
    ["phòng 0912345678", "09/12 phòng *** 850.000 Nam trả"],
    // Giữ số lượng nhỏ và hệ số nhân
    ["2 tô phở", "09/12 2 tô phở 850.000 Nam trả"],
    ["bia x3", "09/12 bia x3 850.000 Nam trả"],
    ["phòng 101", "09/12 phòng 101 850.000 Nam trả"],
  ];
  for (const [note, expected] of cases) {
    const actual = formatChiaMoneyLine({ ...base, note, amount_vnd: 850000 }, { tz: "Asia/Ho_Chi_Minh" }).line;
    assert.equal(actual, expected, `note=${note}`);
  }
});

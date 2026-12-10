import assert from "node:assert/strict";
import test from "node:test";

import {
  addOneDayYyyyMmDd,
  buildGoogleCalendarUrl,
  buildIcs,
  escapeIcsText,
  foldIcsLine,
  isActionItemDueDateConfirmed,
} from "../../lib/outputs/calendar.ts";

const FIXED_DATE = new Date("2026-12-10T08:15:30Z");

test("1. buildIcs cơ bản tiếng Việt có dấu, sự kiện cả ngày, CRLF, UID & DTSTAMP", () => {
  const ics = buildIcs(
    { task: "Gửi báo giá căn hộ cho anh Minh", owner: "Lan Anh", due_date: "2026-12-15" },
    { uid: "u-1@noteim", dtstamp: FIXED_DATE },
  );
  assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\n"));
  assert.ok(ics.endsWith("END:VCALENDAR\r\n"));
  assert.ok(ics.includes("UID:u-1@noteim\r\n"));
  assert.ok(ics.includes("DTSTAMP:20261210T081530Z\r\n"));
  assert.ok(ics.includes("DTSTART;VALUE=DATE:20261215\r\n"));
  assert.ok(ics.includes("DTEND;VALUE=DATE:20261216\r\n"));
  assert.ok(ics.includes("SUMMARY:Gửi báo giá căn hộ cho anh Minh\r\n"));
  assert.ok(ics.includes("DESCRIPTION:Từ Noteim\\nPhụ trách: Lan Anh\r\n"));
});

test("2. buildIcs không có owner -> DESCRIPTION chỉ có 'Từ Noteim'", () => {
  const ics = buildIcs(
    { task: "Kiểm tra hợp đồng", owner: null, due_date: "2026-12-20" },
    { uid: "u-2@noteim", dtstamp: FIXED_DATE },
  );
  assert.ok(ics.includes("DESCRIPTION:Từ Noteim\r\n"));
});

test("3. Escape đầy đủ ký tự đặc biệt RFC 5545 (; , \\ và xuống dòng)", () => {
  assert.equal(escapeIcsText("A;B,C\\D\nE"), "A\\;B\\,C\\\\D\\nE");
  const ics = buildIcs(
    { task: "Gọi A; kiểm tra B, C\\D", owner: "Minh; Lan", due_date: "2026-12-12" },
    { uid: "u-3@noteim", dtstamp: FIXED_DATE },
  );
  assert.ok(ics.includes("SUMMARY:Gọi A\\; kiểm tra B\\, C\\\\D\r\n"));
  assert.ok(ics.includes("DESCRIPTION:Từ Noteim\\nPhụ trách: Minh\\; Lan\r\n"));
});

test("4. Gập dòng 75 byte UTF-8 (tiếng Việt đa byte không bị cắt giữa ký tự)", () => {
  const longSummary = "Hoàn thiện bảng tính dòng tiền chi tiết quý bốn cho dự án khu đô thị mới ở thành phố Thủ Đức trước giờ họp";
  const folded = foldIcsLine(`SUMMARY:${longSummary}`);
  const lines = folded.split("\r\n");
  assert.ok(lines.length >= 2);
  const enc = new TextEncoder();
  for (const l of lines) {
    assert.ok(enc.encode(l).length <= 75, `Line exceeded 75 bytes: ${enc.encode(l).length}`);
  }
  // Mở gập lại (bỏ CRLF + space) phải khớp nguyên vẹn chuỗi gốc
  assert.equal(folded.replace(/\r\n /g, ""), `SUMMARY:${longSummary}`);
});

test("5. SUMMARY cắt tối đa 120 ký tự", () => {
  const longTask = "A".repeat(200);
  const ics = buildIcs(
    { task: longTask, owner: null, due_date: "2026-12-10" },
    { uid: "u-5@noteim", dtstamp: FIXED_DATE },
  );
  const unfolded = ics.replace(/\r\n /g, "");
  const summaryLine = unfolded.split("\r\n").find((l) => l.startsWith("SUMMARY:"));
  assert.equal(summaryLine, `SUMMARY:${"A".repeat(120)}`);
});

test("6. Ngày cuối tháng (31/01 -> 01/02)", () => {
  assert.deepEqual(addOneDayYyyyMmDd("2026-01-31"), { start: "20260131", end: "20260201" });
});

test("7. Ngày cuối năm (31/12/2026 -> 01/01/2027)", () => {
  assert.deepEqual(addOneDayYyyyMmDd("2026-12-31"), { start: "20261231", end: "20270101" });
});

test("8. Năm nhuận 2028: 28/02 -> 29/02 và 29/02 -> 01/03", () => {
  assert.deepEqual(addOneDayYyyyMmDd("2028-02-28"), { start: "20280228", end: "20280229" });
  assert.deepEqual(addOneDayYyyyMmDd("2028-02-29"), { start: "20280229", end: "20280301" });
});

test("9. Năm không nhuận 2026: 28/02 -> 01/03 và 29/02 bị từ chối", () => {
  assert.deepEqual(addOneDayYyyyMmDd("2026-02-28"), { start: "20260228", end: "20260301" });
  assert.throws(() => addOneDayYyyyMmDd("2026-02-29"));
});

test("10. buildGoogleCalendarUrl đúng mẫu và tham số", () => {
  const urlStr = buildGoogleCalendarUrl({
    task: "Nộp hồ sơ vay vốn",
    owner: "Tuấn",
    due_date: "2026-12-31",
  });
  const u = new URL(urlStr);
  assert.equal(u.origin, "https://calendar.google.com");
  assert.equal(u.pathname, "/calendar/render");
  assert.equal(u.searchParams.get("action"), "TEMPLATE");
  assert.equal(u.searchParams.get("text"), "Nộp hồ sơ vay vốn");
  assert.equal(u.searchParams.get("dates"), "20261231/20270101");
  assert.equal(u.searchParams.get("details"), "Từ Noteim\nPhụ trách: Tuấn");
});

test("11. isActionItemDueDateConfirmed chặn null, sai định dạng, hoặc nằm trong needs_confirmation", () => {
  assert.equal(isActionItemDueDateConfirmed({ due_date: "2026-12-15", needs_confirmation: [] }), true);
  assert.equal(isActionItemDueDateConfirmed({ due_date: null, needs_confirmation: [] }), false);
  assert.equal(isActionItemDueDateConfirmed({ due_date: "2026-12-15", needs_confirmation: ["due_date"] }), false);
  assert.equal(isActionItemDueDateConfirmed({ due_date: "2026-02-29", needs_confirmation: [] }), false);
});

test("12. UID ngẫu nhiên khác nhau giữa 2 lần gọi buildIcs", () => {
  const a = buildIcs({ task: "Việc A", owner: null, due_date: "2026-12-10" });
  const b = buildIcs({ task: "Việc A", owner: null, due_date: "2026-12-10" });
  const uidA = a.split("\r\n").find((l) => l.startsWith("UID:"));
  const uidB = b.split("\r\n").find((l) => l.startsWith("UID:"));
  assert.ok(uidA && uidB && uidA !== uidB);
});

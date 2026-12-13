import assert from "node:assert/strict";
import test from "node:test";

import { sanitizeActionRecipient } from "../../lib/outputs/recipient-validator.ts";

test("Việc 1: bỏ 'cho mọi người' khi lời gốc nói 'cho em'", () => {
  const res = sanitizeActionRecipient(
    "Gửi lại toàn bộ đề án cho mọi người",
    "chị sẽ gửi lại toàn bộ đề án cho em nhá",
  );
  assert.equal(res.stripped, true);
  assert.equal(res.task, "Gửi lại toàn bộ đề án");
  assert.equal(res.task.toLowerCase().includes("cho mọi người"), false);
});

test("Việc 1: bỏ các cụm khái quát khác (cả nhóm, các bạn, tất cả, team, khách hàng) khi không có trong lời gốc", () => {
  const cases = [
    {
      task: "Gửi biên bản họp cho cả nhóm trước thứ Sáu",
      quote: "anh gửi biên bản họp cho chị Lan trước thứ Sáu",
      expectedNotContains: "cho cả nhóm",
    },
    {
      task: "Chia sẻ tài liệu cho các bạn",
      quote: "thầy gửi tài liệu cho bạn Minh nhé",
      expectedNotContains: "cho các bạn",
    },
    {
      task: "Cập nhật tiến độ cho team",
      quote: "em báo lại tiến độ cho anh Nam",
      expectedNotContains: "cho team",
    },
    {
      task: "Gửi bảng giá mới cho khách hàng",
      quote: "em gửi bảng giá mới cho chị Hương",
      expectedNotContains: "cho khách hàng",
    },
    {
      task: "Gửi link hợp đồng cho tất cả",
      quote: "gửi link hợp đồng cho em kiểm tra lại",
      expectedNotContains: "cho tất cả",
    },
  ];
  for (const c of cases) {
    const res = sanitizeActionRecipient(c.task, c.quote);
    assert.equal(res.stripped, true, `Phải cắt trong: ${c.task}`);
    assert.equal(res.task.toLowerCase().includes(c.expectedNotContains), false);
  }
});

test("Việc 1: giữ nguyên khi lời gốc THỰC SỰ nói cụm đó (kể cả khác hoa/thường hoặc không dấu)", () => {
  const kept1 = sanitizeActionRecipient(
    "Gửi lại toàn bộ đề án cho mọi người",
    "chị sẽ gửi lại toàn bộ đề án cho mọi người trong buổi chiều nay",
  );
  assert.equal(kept1.stripped, false);
  assert.equal(kept1.task, "Gửi lại toàn bộ đề án cho mọi người");

  const kept2 = sanitizeActionRecipient(
    "Gửi báo giá cho khách",
    "Chiều nay em gửi báo giá cho KHÁCH nhé",
  );
  assert.equal(kept2.stripped, false);
  assert.equal(kept2.task, "Gửi báo giá cho khách");
});

test("Việc 1: không có source_quote thì giữ nguyên không đoán, và không cắt nhầm từ ghép như 'khách sạn'", () => {
  const noQuote = sanitizeActionRecipient("Gửi lại toàn bộ đề án cho mọi người", null);
  assert.equal(noQuote.stripped, false);
  assert.equal(noQuote.task, "Gửi lại toàn bộ đề án cho mọi người");

  const emptyQuote = sanitizeActionRecipient("Gửi lại toàn bộ đề án cho mọi người", "   ");
  assert.equal(emptyQuote.stripped, false);
  assert.equal(emptyQuote.task, "Gửi lại toàn bộ đề án cho mọi người");

  const hotel = sanitizeActionRecipient("Đặt phòng cho khách sạn Hòa Bình", "em đặt phòng ở chỗ Hòa Bình");
  assert.equal(hotel.stripped, false);
  assert.equal(hotel.task, "Đặt phòng cho khách sạn Hòa Bình");
});

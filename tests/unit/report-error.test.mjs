import assert from "node:assert/strict";
import test from "node:test";

/*
 * Unit test cho lib/app/report-error.ts (việc 3, 14/12) — chạy trong Node,
 * mock window/navigator/fetch như trình duyệt. Các test chạy TUẦN TỰ trong
 * cùng một instance module vì module giữ trạng thái "mỗi phiên 10 lỗi".
 */

const calls = [];

// Mock môi trường trình duyệt trước khi nạp module
globalThis.window = { location: { pathname: "/kiem-thu" } };
Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });
globalThis.fetch = async (url, opts = {}) => {
  calls.push({ url: String(url), body: typeof opts.body === "string" ? opts.body : "" });
  return new Response("{}", { status: 200 });
};

const { briefStack, reportAppError, safeRoute } = await import("../../lib/app/report-error.ts");

test("1. briefStack giữ tệp:dòng:cột, bỏ origin và query string", () => {
  const err = new Error("x");
  err.stack = [
    "Error: x",
    // Stack V8 thật: tệp:dòng:cột, query chen giữa sẽ bị bỏ cả phần sau nó
    "    at foo (https://app.example.com/_next/static/chunks/main.js:1:2345)",
    "    at bar (http://localhost:3000/lib/x.js?token=can-bi-bo)",
  ].join("\n");
  assert.equal(briefStack(err), "/_next/static/chunks/main.js:1:2345; /lib/x.js");
});

test("2. briefStack với đối tượng không có stack -> chuỗi rỗng", () => {
  assert.equal(briefStack(null), "");
  assert.equal(briefStack("chuỗi"), "");
  assert.equal(briefStack({}), "");
});

test("3. Lỗi trùng code+message chỉ gửi một lần; payload đúng khuôn /api/errors", () => {
  const before = calls.length;
  const err = new Error("lỗi hỏng thật");
  // Stack dạng trình duyệt (Node stack là file:// không khớp briefStack)
  err.stack = "Error: lỗi hỏng thật\n    at App (https://app.example.com/_next/static/chunks/page.js:9:120)";
  reportAppError({ code: "render", error: err });
  reportAppError({ code: "render", error: new Error("lỗi hỏng thật") });
  assert.equal(calls.length - before, 1);
  const { url, body } = calls[calls.length - 1];
  assert.equal(url, "/api/errors");
  const payload = JSON.parse(body);
  assert.equal(payload.code, "render");
  assert.equal(payload.route, "/kiem-thu");
  assert.ok(payload.message.includes("lỗi hỏng thật"));
  assert.ok(typeof payload.meta.stack === "string" && payload.meta.stack.length > 0);
});

test("4. Message cắt còn 300 ký tự", () => {
  reportAppError({ code: "window_error", message: "x".repeat(500) });
  const payload = JSON.parse(calls[calls.length - 1].body);
  assert.equal(payload.message.length, 300);
});

test("5. Chuỗi rỗng, object không message, toàn khoảng trắng không gửi", () => {
  const before = calls.length;
  reportAppError({ code: "window_error", message: "   " });
  reportAppError({ code: "window_error", error: "" });
  reportAppError({ code: "window_error", error: {} });
  assert.equal(calls.length, before);
});

test("6. Mỗi phiên tối đa 10 lỗi: các lỗi khác nhau gửi tới trần rồi dừng", () => {
  // Lượt trước đã dùng 3 slot (test 3, 4); gửi 20 lỗi khác nhau -> chỉ đủ tới trần 10
  for (let i = 0; i < 20; i++) {
    reportAppError({ code: "window_error", message: `lỗi riêng rất khác nhau số ${i}` });
  }
  assert.equal(calls.length, 10);
});

test("7. Chạm trần rồi: lỗi mới kể cả code khác cũng không gửi thêm", () => {
  const before = calls.length;
  reportAppError({ code: "unhandled_rejection", message: "không được gửi nữa" });
  reportAppError({ code: "render", error: new Error("không được gửi nữa") });
  assert.equal(calls.length, before);
});

test("8. safeRoute che mã mời /join và mã chia sẻ /p, giữ các màn khác", () => {
  assert.equal(safeRoute("/join/abc123SECRET"), "/join/:token");
  assert.equal(safeRoute("/p/shareXYZ/extra"), "/p/:id/extra");
  assert.equal(safeRoute("/s/s-123"), "/s/s-123");
  assert.equal(safeRoute("/"), "/");
});

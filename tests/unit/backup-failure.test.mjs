/**
 * P1.9 E — phân loại lỗi sao lưu thành mã cố định (lib/data/server/backup.ts).
 * Lỗi thật đầu tiên trên production (11/12/2026): R2 trả "Access Denied" vì khóa chỉ có quyền bucket âm thanh.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { classifyBackupError } from "../../lib/backup/classify.ts";

test("R2 từ chối quyền → access_denied (theo thông điệp, tên lỗi hoặc mã HTTP 403)", () => {
  assert.equal(classifyBackupError(new Error("Access Denied")), "access_denied");
  assert.equal(classifyBackupError(Object.assign(new Error("x"), { name: "AccessDenied" })), "access_denied");
  assert.equal(classifyBackupError({ message: "nope", $metadata: { httpStatusCode: 403 } }), "access_denied");
});

test("bucket không tồn tại → not_found", () => {
  assert.equal(classifyBackupError(Object.assign(new Error("The specified bucket does not exist"), { name: "NoSuchBucket" })), "not_found");
  assert.equal(classifyBackupError({ $metadata: { httpStatusCode: 404 } }), "not_found");
});

test("hết giờ → timeout", () => {
  assert.equal(classifyBackupError(Object.assign(new Error("aborted"), { name: "AbortError" })), "timeout");
  assert.equal(classifyBackupError(new Error("Connection timeout")), "timeout");
});

test("lỗi khác hoặc giá trị lạ → other", () => {
  assert.equal(classifyBackupError(new Error("ECONNRESET")), "other");
  assert.equal(classifyBackupError(null), "other");
  assert.equal(classifyBackupError("chuỗi"), "other");
});

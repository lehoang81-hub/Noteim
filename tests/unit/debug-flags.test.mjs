/**
 * fix/db-treo — unit test cờ thử nghiệm trên production (lib/debug/flags.ts).
 * Trên bản production thật, cờ giả lập (quotaOut, termsRequired...) không
 * được bẻ dữ liệu người dùng thật; chỉ bật lại cho bản dev hoặc khi đặt rõ
 * ràng NEXT_PUBLIC_ALLOW_DEBUG_FLAGS=1 lúc build (bản e2e).
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { debugFlagsAllowed, effectiveFlags, getFlags, resetFlags, setFlags } from "../../lib/debug/flags.ts";

const ORIGINAL_NODE_ENV = process.env.NODE_ENV;
const ORIGINAL_ALLOW = process.env.NEXT_PUBLIC_ALLOW_DEBUG_FLAGS;

beforeEach(() => {
  delete process.env.NEXT_PUBLIC_ALLOW_DEBUG_FLAGS;
  process.env.NODE_ENV = "test";
  resetFlags();
});

afterEach(() => {
  process.env.NODE_ENV = ORIGINAL_NODE_ENV;
  if (ORIGINAL_ALLOW === undefined) delete process.env.NEXT_PUBLIC_ALLOW_DEBUG_FLAGS;
  else process.env.NEXT_PUBLIC_ALLOW_DEBUG_FLAGS = ORIGINAL_ALLOW;
  resetFlags();
});

test("bản dev/test: cờ có hiệu lực, effectiveFlags trả đúng cờ đã đặt", () => {
  assert.equal(debugFlagsAllowed(), true);
  setFlags({ quotaOut: true });
  assert.equal(getFlags().quotaOut, true);
  assert.equal(effectiveFlags().quotaOut, true);
});

test("bản production thật (không biến môi trường): cờ bị bỏ qua, dữ liệu giữ nguyên", () => {
  process.env.NODE_ENV = "production";
  assert.equal(debugFlagsAllowed(), false);
  setFlags({ quotaOut: true, quotaNear80: true, termsRequired: true, failLoad: true, offline: true });
  // Bảng ?debug=1 vẫn nhận cờ (để thấy được trạng thái), nhưng lớp dữ liệu
  // remote đọc effectiveFlags — phải là giá trị mặc định, không bẻ gì cả.
  assert.equal(getFlags().quotaOut, true);
  const f = effectiveFlags();
  assert.equal(f.quotaOut, false);
  assert.equal(f.quotaNear80, false);
  assert.equal(f.termsRequired, false);
  assert.equal(f.failLoad, false);
  assert.equal(f.offline, false);
  assert.equal(f.plan, null);
});

test("bản production build cho e2e (NEXT_PUBLIC_ALLOW_DEBUG_FLAGS=1): cờ có hiệu lực trở lại", () => {
  process.env.NODE_ENV = "production";
  process.env.NEXT_PUBLIC_ALLOW_DEBUG_FLAGS = "1";
  assert.equal(debugFlagsAllowed(), true);
  setFlags({ termsRequired: true });
  assert.equal(effectiveFlags().termsRequired, true);
});

test("bản production nhưng biến sai giá trị (0): cờ vẫn bị bỏ qua", () => {
  process.env.NODE_ENV = "production";
  process.env.NEXT_PUBLIC_ALLOW_DEBUG_FLAGS = "0";
  assert.equal(debugFlagsAllowed(), false);
  setFlags({ quotaOut: true });
  assert.equal(effectiveFlags().quotaOut, false);
});

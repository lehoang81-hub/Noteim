import assert from "node:assert/strict";
import { test } from "node:test";

import { isChunkLoadError } from "../../lib/app/chunk-reload.ts";

test("isChunkLoadError: nhận lỗi tải mảnh mã sau khi triển khai bản mới", () => {
  assert.equal(isChunkLoadError(Object.assign(new Error("x"), { name: "ChunkLoadError" })), true);
  assert.equal(isChunkLoadError(new Error("Loading chunk 8123 failed.")), true);
  assert.equal(isChunkLoadError(new TypeError("Failed to fetch dynamically imported module: https://x/_next/static/chunks/a.js")), true);
  assert.equal(isChunkLoadError(new TypeError("Importing a module script failed.")), true);
});

test("isChunkLoadError: lỗi thường không tự tải lại", () => {
  assert.equal(isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'map')")), false);
  assert.equal(isChunkLoadError(null), false);
  assert.equal(isChunkLoadError("Loading chunk 1 failed"), false);
});

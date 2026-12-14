/**
 * fix/db-treo — unit test bộ hạn chờ + thử lại truy vấn đọc (lib/db/with-retry.ts).
 * Giả lập kết nối treo/đứt bằng hàm `open`/`openFresh` chèn vào, không cần DB thật.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DbTimeoutError,
  isRetryableDbError,
  withQueryTimeout,
  withReadRetry,
} from "../../lib/db/with-retry.ts";

function never() {
  return new Promise(() => undefined);
}

/** Giả một "kết nối": db dùng cho truy vấn + client.end như openFreshClient thật trả về. */
function fakeDb(db) {
  return { client: { end: () => Promise.resolve() }, db };
}

test("withQueryTimeout: truy vấn treo nổ DbTimeoutError đúng hạn chờ", async () => {
  const startedAt = Date.now();
  await assert.rejects(
    () => withQueryTimeout(never(), 30, "test.treo"),
    (error) => {
      assert.ok(error instanceof DbTimeoutError);
      assert.match(error.message, /test\.treo/);
      assert.equal(Date.now() - startedAt < 2_000, true, "phải nổ gần đúng hạn chờ, không treo");
      return true;
    },
  );
});

test("withQueryTimeout: truy vấn về trước hạn chờ thì trả kết quả bình thường", async () => {
  const out = await withQueryTimeout(Promise.resolve(42), 1_000, "test.nhanh");
  assert.equal(out, 42);
});

test("isRetryableDbError: hết giờ, đứt kết nối, máy chủ đóng là thử lại được", () => {
  assert.equal(isRetryableDbError(new DbTimeoutError("x", 10)), true);
  assert.equal(isRetryableDbError(Object.assign(new Error("the connection is closed"), { code: "08006" })), true);
  assert.equal(isRetryableDbError(Object.assign(new Error("boom"), { code: "57014" })), true);
  assert.equal(isRetryableDbError(new Error("Connection terminated unexpectedly")), true);
  assert.equal(isRetryableDbError(new Error("read ECONNRESET")), true);
});

test("isRetryableDbError: lỗi logic (chuỗi cú pháp, ràng buộc) KHÔNG thử lại", () => {
  assert.equal(isRetryableDbError(new Error("syntax error at or near \"from\"")), false);
  assert.equal(isRetryableDbError(Object.assign(new Error("duplicate key"), { code: "23505" })), false);
  assert.equal(isRetryableDbError(null), false);
  assert.equal(isRetryableDbError("chuỗi lạ"), false);
});

test("withReadRetry: lần đầu đứt kết nối, thử lại ĐÚNG 1 LẦN trên kết nối MỚI rồi thành công", async () => {
  const openedDb = [];
  const firstDb = { name: "pool-cu" };
  const freshDb = { name: "ket-noi-moi" };
  let runCalls = 0;
  const result = await withReadRetry(
    (db) => {
      runCalls += 1;
      openedDb.push(db.name);
      if (runCalls === 1) {
        return Promise.reject(new Error("Connection terminated unexpectedly"));
      }
      return Promise.resolve(`ok:${db.name}`);
    },
    { label: "test.retry", open: () => firstDb, openFresh: () => fakeDb(freshDb) },
  );
  assert.equal(result, "ok:ket-noi-moi");
  assert.equal(runCalls, 2);
  assert.deepEqual(openedDb, ["pool-cu", "ket-noi-moi"]);
});

test("withReadRetry: lỗi đọc → bỏ pool nghi chết đúng một lần với đúng db đã dùng; thành công thì không bỏ", async () => {
  const firstDb = { name: "pool-cu" };
  const resets = [];
  await withReadRetry(
    (db) => (db.name === "pool-cu" ? Promise.reject(new Error("Connection terminated unexpectedly")) : Promise.resolve("ok")),
    {
      label: "test.reset",
      open: () => firstDb,
      openFresh: () => fakeDb({ name: "moi" }),
      resetPool: (d) => resets.push(d.name),
    },
  );
  assert.deepEqual(resets, ["pool-cu"]);

  const resets2 = [];
  await withReadRetry(() => Promise.resolve("ok"), {
    label: "test.khong-reset",
    open: () => firstDb,
    openFresh: () => fakeDb({}),
    resetPool: (d) => resets2.push(d.name),
  });
  assert.deepEqual(resets2, []);
});

test("withReadRetry: cả hai lần nổ thì nổ ra ngoài sau đúng 2 lần thử", async () => {
  let runCalls = 0;
  await assert.rejects(
    () =>
      withReadRetry(
        () => {
          runCalls += 1;
          return Promise.reject(Object.assign(new Error("connection failure"), { code: "08006" }));
        },
        { label: "test.hai-lan", open: () => fakeDb({}), openFresh: () => fakeDb({}) },
      ),
    /connection failure/,
  );
  assert.equal(runCalls, 2);
});

test("withReadRetry: lỗi KHÔNG thử lại được thì nổ ngay, chỉ 1 lần chạy", async () => {
  let runCalls = 0;
  await assert.rejects(
    () =>
      withReadRetry(
        () => {
          runCalls += 1;
          return Promise.reject(new Error("syntax error at or near \"selct\""));
        },
        { label: "test.cu-phap", open: () => fakeDb({}), openFresh: () => fakeDb({}) },
      ),
    /syntax error/,
  );
  assert.equal(runCalls, 1);
});

test("withReadRetry: truy vấn treo ở lần đầu thì thử lại trên kết nối mới và thành công", async () => {
  let runCalls = 0;
  const freshDb = { name: "fresh" };
  const result = await withReadRetry(
    () => {
      runCalls += 1;
      return runCalls === 1 ? never() : Promise.resolve("sau-treo");
    },
    { label: "test.treo-lan-dau", timeoutMs: 25, open: () => fakeDb({}), openFresh: () => fakeDb(freshDb) },
  );
  assert.equal(result, "sau-treo");
  assert.equal(runCalls, 2);
});

test("isRetryableDbError: nhận mã hết giờ của postgres.js v4 và lỗi Drizzle bọc ngoài", async () => {
  const { isRetryableDbError: r } = await import("../../lib/db/with-retry.ts");
  for (const code of ["QUERY_TIMEOUT", "CANCEL_UNANSWERED", "QUEUE_TIMEOUT", "CONNECTION_DESTROYED"]) {
    assert.equal(r(Object.assign(new Error("x"), { code })), true, code);
  }
  const wrapped = new Error('Failed query: select "id" from "noteim"."users"');
  wrapped.cause = Object.assign(new Error("QUERY_TIMEOUT: did not finish"), { code: "QUERY_TIMEOUT" });
  assert.equal(r(wrapped), true);
  // Câu SQL có chữ "connection" nhưng lỗi gốc là vi phạm ràng buộc → KHÔNG thử lại
  const notRetry = new Error('Failed query: select "connection_id" from t');
  notRetry.cause = Object.assign(new Error("duplicate key value"), { code: "23505" });
  assert.equal(r(notRetry), false);
});

test("clientOptions trên Vercel: không xếp chồng truy vấn, có hạn chót driver", async () => {
  const saved = { url: process.env.DATABASE_URL, v: process.env.VERCEL };
  process.env.DATABASE_URL = "postgres://u:p@pooler.example:6543/postgres";
  process.env.VERCEL = "1";
  try {
    const { clientOptions } = await import("../../lib/db/index.ts");
    const o = clientOptions();
    assert.equal(o.max_pipeline, 1);
    assert.equal(o.prepare, false);
    assert.equal(o.max, 4);
    assert.equal(o.query_timeout, 15);
    assert.equal(o.cancel_timeout, 5);
  } finally {
    if (saved.url === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = saved.url;
    if (saved.v === undefined) delete process.env.VERCEL; else process.env.VERCEL = saved.v;
  }
});

test("BetaStatus có cờ kts và mặc định tắt", async () => {
  const src = await import("node:fs").then((m) => m.readFileSync(new URL("../../lib/data/server/beta.ts", import.meta.url), "utf8"));
  assert.match(src, /kts: false/);
  assert.match(src, /kts: row\?\.ktsBetaEnabled === true/);
  // bật/tắt cờ KTS ở /admin phải xóa bộ đệm
  const setter = src.slice(src.indexOf("export async function setBetaKtsEnabled"));
  assert.match(setter.slice(0, setter.indexOf("return {")), /invalidateBetaCache\(normalized\)/);
});

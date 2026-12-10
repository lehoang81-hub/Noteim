/**
 * P1.8 — chặn khôi phục đè lên production (scripts/backup-restore.mjs).
 * Supabase có nhiều chuỗi kết nối cho CÙNG một DB (pooler 6543, session 5432, kết nối thẳng db.<ref>),
 * còn host pooler thì dùng chung giữa nhiều dự án. So theo mã dự án, không so chuỗi.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { sameDatabase } from "../../scripts/backup-restore.mjs";

const REF = "iadgyffznriownvowvxu";
const pooler = `postgresql://postgres.${REF}:x@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres`;
const session = `postgresql://postgres.${REF}:x@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`;
const direct = `postgresql://postgres:y@db.${REF}.supabase.co:5432/postgres`;
const otherProject = "postgresql://postgres.abcdefghijklmnopqrst:z@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres";
const local = "postgres://postgres:pglite@127.0.0.1:5443/noteim";

test("cùng dự án Supabase qua pooler / session / kết nối thẳng → cùng DB", () => {
  assert.equal(sameDatabase(pooler, direct), true);
  assert.equal(sameDatabase(pooler, session), true);
  assert.equal(sameDatabase(direct, session), true);
});

test("dự án Supabase khác dùng chung host pooler → KHÁC DB", () => {
  assert.equal(sameDatabase(pooler, otherProject), false);
});

test("DB cục bộ: so host:port/db, bỏ qua mật khẩu", () => {
  assert.equal(sameDatabase(local, local.replace("pglite", "khac")), true);
  assert.equal(sameDatabase(local, local.replace("/noteim", "/restore")), false);
  assert.equal(sameDatabase(pooler, local), false);
});

test("chuỗi hỏng không bị coi là trùng", () => {
  assert.equal(sameDatabase("khong-phai-url", pooler), false);
});

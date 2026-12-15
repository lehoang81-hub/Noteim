/**
 * db:test — kiểm end-to-end migration + seed trên PGlite (Postgres chạy
 * dưới dạng WASM, không cần DB thật) — yêu cầu của PR 02:
 *
 * 1) Giả lập đúng tình huống Supabase thật (góp ý test 22/11):
 *    - DBA tạo sẵn schema `noteim`; role `noteim_app` KHÔNG có quyền
 *      CREATE trên database (tạo schema bị từ chối — lỗi 42501 thật).
 *    - Chạy migration đúng bằng `scripts/db-migrate.mjs` (bảng sổ
 *      noteim.__drizzle_migrations, không CREATE SCHEMA) dưới role đó.
 *    - Migration phải sạch; chạy lần 2 bỏ qua toàn bộ (idempotent).
 *    - Bảng không rơi vào `public`.
 * 2) Seed lần 1 — ghi mới toàn bộ; seed lần 2 — phải bỏ qua toàn bộ
 *    (idempotent). Báo cáo số dòng ghi/bỏ qua theo từng bảng, mỗi lần.
 * 3) Kiểm số dòng cuối khớp ánh xạ fixture; không trùng khóa mềm
 *    (thành viên theo email, chat y hệt, audit y hệt, việc theo buổi).
 * 4) Kiểm trigger giới hạn 10 dòng gap-check mỗi buổi hoạt động.
 * 5) C1-03b: cột/bảng mới (sessions.trial_recording, session_details.draft,
 *    folder_chat_messages) và ĐÚNG MẪU TRUY VẤN phân quyền của repository
 *    remote: người A không đọc/ghi được dữ liệu người B khi mọi truy vấn
 *    đều gắn `WHERE user_id = phiên` (id lấy từ phiên, không tin client).
 *
 * Dùng: `node scripts/db-test.mjs` (hoặc `pnpm db:test`). Mã thoát 0/1.
 * Không cần DATABASE_URL — PGlite chạy trong bộ nhớ.
 *
 * Giới hạn ghi rõ: PGlite là một connection duy nhất nên dùng `SET ROLE`
 * để mô phỏng quyền `noteim_app` trong instance (không tách process).
 * Quyền đã đúng mô hình: role không superuser, không quyền CREATE trên
 * database, chỉ có USAGE/CREATE trong schema `noteim` đã có sẵn (giống
 * DBA đã grant trên Supabase — phần bảng/index/trigger test bằng
 * `noteim_app` chạy được, còn CREATE SCHEMA thì bị từ chối).
 */
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { PGlite } from "@electric-sql/pglite";
import { decryptBackupBuffer, restoreBackupIntoClient } from "./backup-restore.mjs";
import { migrateWith } from "./db-migrate.mjs";
import { buildPlan, seedInto } from "./db-seed.mjs";

let failures = 0;
function check(cond, okMsg, failMsg) {
  if (cond) {
    console.log(`  [đạt] ${okMsg}`);
  } else {
    failures++;
    console.error(`  [THẤT BẠI] ${failMsg}`);
  }
}

const db = new PGlite();

/* ---------- 1. Migration qua scripts/db-migrate.mjs, role giới hạn ---------- */

console.log(
  "== 1. Migration qua scripts/db-migrate.mjs với role không có quyền tạo schema ==",
);

// (a) Giả lập DBA Supabase: schema `noteim` tạo sẵn; role `noteim_app`
//     không superuser — không có quyền CREATE trên database. Chỉ grant
//     USAGE/CREATE TRONG schema noteim (quyền cấp-schema, giống DBA đã
//     grant trên Supabase; đây là DB test trong bộ nhớ, không phải
//     cấp quyền thật trên Supabase).
await db.exec(`CREATE SCHEMA "noteim"`);
await db.exec(`CREATE ROLE "noteim_app"`);
await db.exec(`GRANT USAGE, CREATE ON SCHEMA "noteim" TO "noteim_app"`);
await db.exec(`SET ROLE "noteim_app"`);

// (b) Chứng minh role không có quyền CREATE trên database: tạo schema
//     phải bị từ chối (như lỗi 42501 trên Supabase thật ngày 22/11).
let probeError = null;
try {
  await db.query(`CREATE SCHEMA "noteim_probe_42501"`);
} catch (error) {
  probeError = error;
}
check(
  probeError !== null,
  "Role test không có quyền CREATE trên database (tạo schema bị từ chối) — mô phỏng đúng noteim_app trên Supabase",
  "Role test vẫn tạo được schema mới — mô phỏng quyền không đúng, bài test không có giá trị chứng minh",
);

// (c) Chạy migration đúng bằng script db:migrate (không CREATE SCHEMA).
//     Runtime gói giao dịch của PGlite theo hợp đồng migrateWith().
const pgliteRuntime = {
  begin: (fn) =>
    db.transaction(async (tx) =>
      fn({
        q: async (text, params = []) => (await tx.query(text, params)).rows,
        exec: (text) => tx.exec(text),
      }),
    ),
};
let migrationError = null;
let firstRun = null;
try {
  firstRun = await migrateWith(pgliteRuntime, {
    log: (message) => console.log(`  ${message}`),
  });
} catch (error) {
  migrationError = error;
}
check(
  migrationError === null,
  `Toàn bộ migration chạy sạch bằng scripts/db-migrate.mjs (áp dụng ${firstRun?.applied ?? "?"}/${firstRun?.total ?? "?"}, không tạo schema)`,
  `Migration lỗi: ${migrationError instanceof Error ? migrationError.message : migrationError}`,
);

const pgVersion = (await db.query("select version() as v")).rows[0].v;
console.log(`  Postgres: ${pgVersion}`);

// Bảng sổ ghi đủ hash của từng file migration.
const ledgerCount = (
  await db.query(
    'select count(*)::int as n from "noteim"."__drizzle_migrations"',
  )
).rows[0].n;
check(
  firstRun !== null && ledgerCount === firstRun.total,
  `Bảng sổ noteim.__drizzle_migrations ghi đủ hash (${ledgerCount}/${firstRun?.total ?? "?"} file)`,
  `Bảng sổ có ${ledgerCount} dòng nhưng journal có ${firstRun?.total ?? "?"} file migration`,
);

// Migrate lần 2 phải bỏ qua toàn bộ (idempotent theo hash).
let secondRun = null;
let secondError = null;
try {
  secondRun = await migrateWith(pgliteRuntime);
} catch (error) {
  secondError = error;
}
check(
  secondError === null && secondRun?.applied === 0,
  "Chạy migrate lần 2 bỏ qua toàn bộ file (idempotent theo hash)",
  `Migrate lần 2 lỗi hoặc còn áp dụng mới (${secondRun?.applied ?? "?"}): ${secondError instanceof Error ? secondError.message : ""}`,
);

// Toàn bộ bước dưới vẫn chạy dưới role giới hạn (SET ROLE còn hiệu lực).
const currentRole = (await db.query("select current_user as u")).rows[0].u;
check(
  currentRole === "noteim_app",
  "Toàn bộ migrate + seed + kiểm tra chạy dưới role noteim_app (không superuser)",
  `Đang chạy dưới role ${currentRole} — không phải noteim_app`,
);

// 39 bảng Noteim nằm trong schema noteim (trừ bảng sổ migration) — P1.12
// thêm mcp_clients, mcp_auth_codes, mcp_tokens.
const tableCount = (
  await db.query(
    "select count(*)::int as n from information_schema.tables where table_schema = 'noteim' and table_type = 'BASE TABLE' and table_name <> '__drizzle_migrations'",
  )
).rows[0].n;
check(
  tableCount === 39,
  `Schema noteim có đúng ${tableCount}/39 bảng`,
  `Schema noteim có ${tableCount}/39 bảng`,
);

// Không bảng nào rơi vào public
const publicTables = (
  await db.query(
    "select count(*)::int as n from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' and table_name = any(string_to_array($1, ','))",
    ["accounts,action_items,ai_usage_events,app_errors,audit_log,auth_sessions,beta_allowlist,chat_messages,consent_receipts,contacts,feedback,folder_chat_messages,folder_sessions,folders,glossary_terms,integrations,intents,invites,promo_codes,session_details,session_gap_checks,session_outputs,sessions,share_links,share_rate_limits,summary_versions,terms_acceptances,transcript_segments,usage_counters,users,verification_tokens,webhook_deliveries,workspace_members,workspaces"],
  )
).rows[0].n;
check(
  publicTables === 0,
  "Không bảng nào nằm trong schema public",
  `Có ${publicTables} bảng của Noteim trong schema public`,
);

/* ---------- 2. Seed hai lần ---------- */

console.log(
  "== 2. Seed lần 1 (ghi mới) và lần 2 (phải bỏ qua hết) — vẫn dưới role noteim_app ==",
);
const { plan } = buildPlan();
const run = (text, params) => db.query(text, params);
const expected = {};
for (const s of plan) expected[s.table] = s.rows.length;

const run1 = await seedInto(run, plan);
const run2 = await seedInto(run, plan);

console.log(
  "  bảng                    | lần 1: ghi/bỏ qua | lần 2: ghi/bỏ qua",
);
let sum1 = 0;
let sum2 = 0;
for (const s of plan) {
  const a = run1[s.table] ?? 0;
  const b = run2[s.table] ?? 0;
  sum1 += a;
  sum2 += b;
  console.log(
    `  ${s.table.padEnd(23)} | ${`${a}/${s.rows.length - a}`.padEnd(17)} | ${b}/${s.rows.length - b}`,
  );
}
console.log(
  `  TỔNG: lần 1 ghi ${sum1} dòng — lần 2 ghi ${sum2} dòng (bỏ qua toàn bộ).`,
);

check(
  plan.every((s) => (run1[s.table] ?? 0) === s.rows.length),
  "Lần 1 ghi đủ 100% dòng ánh xạ từ fixture (không mất dòng nào)",
  "Lần 1 có bảng không ghi đủ dòng — xem bảng phía trên",
);
check(
  Object.values(run2).every((n) => n === 0),
  "Lần 2 bỏ qua toàn bộ — seed idempotent",
  `Lần 2 còn ghi mới ${sum2} dòng — seed chưa idempotent`,
);

/* ---------- 3. Số dòng cuối + không trùng ---------- */

console.log("== 3. Số dòng cuối và kiểm không trùng ==");
for (const s of plan) {
  const n = (await db.query(`select count(*)::int as n from "noteim"."${s.table}"`)).rows[0].n;
  check(
    n === s.rows.length,
    `${s.table}: ${n} dòng`,
    `${s.table}: ${n} dòng (kỳ vọng ${s.rows.length})`,
  );
}

const dupMembers = (
  await db.query(
    "select count(*)::int as n from (select workspace_id, lower(email) from \"noteim\".\"workspace_members\" group by 1, 2 having count(*) > 1) t",
  )
).rows[0].n;
check(dupMembers === 0, "workspace_members: không trùng (workspace_id, email)", `workspace_members còn ${dupMembers} cặp trùng`);

const dupChat = (
  await db.query(
    "select count(*)::int as n from (select session_id, role, created_at, md5(text) from \"noteim\".\"chat_messages\" group by 1, 2, 3, 4 having count(*) > 1) t",
  )
).rows[0].n;
check(dupChat === 0, "chat_messages: không có tin nhắn y hệt trùng", `chat_messages còn ${dupChat} tin trùng`);

const dupAudit = (
  await db.query(
    "select count(*)::int as n from (select workspace_id, actor_user_id, action, target_type, target_id, at from \"noteim\".\"audit_log\" group by 1, 2, 3, 4, 5, 6 having count(*) > 1) t",
  )
).rows[0].n;
check(dupAudit === 0, "audit_log: không có dòng nhật ký y hệt trùng", `audit_log còn ${dupAudit} dòng trùng`);

const dupAction = (
  await db.query(
    "select count(*)::int as n from (select session_id, id from \"noteim\".\"action_items\" group by 1, 2 having count(*) > 1) t",
  )
).rows[0].n;
check(dupAction === 0, "action_items: không trùng (session_id, id)", `action_items còn ${dupAction} khóa trùng`);

/* ---------- 4. Trigger giới hạn 10 dòng gap-check/buổi ---------- */

console.log("== 4. Trigger noteim_gap_check_max10 ==");
const sid = (
  await db.query('select id from "noteim"."sessions" order by id limit 1')
).rows[0].id;
for (let i = 0; i < 11; i++) {
  await db.query(
    'insert into "noteim"."session_gap_checks" (session_id, template_id, checked_at, transcript_until_ms, result_json) values ($1, \'t\', now() + ($2 || \' seconds\')::interval, 0, \'{}\'::jsonb)',
    [sid, String(i)],
  );
}
const gapCount = (
  await db.query(
    'select count(*)::int as n from "noteim"."session_gap_checks" where session_id = $1',
    [sid],
  )
).rows[0].n;
check(
  gapCount === 10,
  `Chèn 11 lần nhưng bảng giữ đúng 10 dòng/buổi (đang ${gapCount})`,
  `Chèn 11 lần nhưng bảng còn ${gapCount} dòng — trigger không hoạt động`,
);


/* ---------- 5. C1-03b: bảng/cột mới và mẫu truy vấn phân quyền ---------- */

console.log("== 5. C1-03b: bảng/cột mới + tách dữ liệu giữa hai người (A/B) ==");

// (a) Cột mới từ migration 0001
const trialCol = (
  await db.query(
    "select count(*)::int as n from information_schema.columns where table_schema = 'noteim' and table_name = 'sessions' and column_name = 'trial_recording' and column_default = 'false'",
  )
).rows[0].n;
check(trialCol === 1, "sessions.trial_recording có mặc định false (bản ghi thử — PR 04 mới lưu R2)", "Thiếu cột sessions.trial_recording");

const draftCol = (
  await db.query(
    "select count(*)::int as n from information_schema.columns where table_schema = 'noteim' and table_name = 'session_details' and column_name = 'draft'",
  )
).rows[0].n;
check(draftCol === 1, "session_details.draft giữ bản nháp của buổi đang xử lý (khớp MockDb.draft)", "Thiếu cột session_details.draft");

// (a2) C1-04: bộ cột lưu băng trên R2 mà presign/complete/cron phụ thuộc
const audioColumns = (
  await db.query(
    "select column_name, data_type, column_default from information_schema.columns where table_schema = 'noteim' and table_name = 'sessions' and column_name in ('audio_path','audio_expires_at','storage_status','size_bytes')",
  )
).rows;
const have = (name, type) => audioColumns.some((c) => c.column_name === name && (!type || c.data_type === type));
check(have("audio_path"), "sessions.audio_path chứa khóa đối tượng R2 (u/{user}/{session}/…)", "Thiếu cột sessions.audio_path");
check(have("audio_expires_at", "timestamp with time zone"), "sessions.audio_expires_at là timestamptz — cron quét đúng hạn", "sessions.audio_expires_at sai kiểu (cần timestamptz)");
check(have("storage_status"), "sessions.storage_status phân biệt full / essence_only khi cron xóa băng", "Thiếu cột sessions.storage_status");
check(have("size_bytes"), "sessions.size_bytes chứa kích thước băng thật sau khi complete", "Thiếu cột sessions.size_bytes");
const defaultStorage = audioColumns.find((c) => c.column_name === "storage_status")?.column_default;
check(
  defaultStorage === "'full'::character varying" || defaultStorage === "'full'::text",
  "sessions.storage_status mặc định 'full' (buổi mới coi như có băng)",
  `sessions.storage_status mặc định sai: ${String(defaultStorage)}`,
);

// (a3) Mô phỏng đúng vòng đời băng C1-04: complete ghi đủ bộ trường, cron
//      hết hạn xóa băng về essence_only nhưng KHÔNG đụng bản chữ.
const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
await db.query(
  'insert into "noteim"."users" (id, email, display_name) values ($1, $2, $3), ($4, $5, $6) on conflict (id) do nothing',
  [USER_A, "c1a@test.local", "Người A", USER_B, "c1b@test.local", "Người B"],
);
await db.query(
  'insert into "noteim"."workspaces" (id, kind, name, owner_user_id) values ($1, \'personal\', \'\', $2), ($3, \'personal\', \'\', $4) on conflict (id) do nothing',
  ["w-c1-a", USER_A, "w-c1-b", USER_B],
);
await db.query(
  'insert into "noteim"."sessions" (id, user_id, workspace_id, owner_user_id, title, template_id, status, trial_recording, audio_path, size_bytes, storage_status, audio_expires_at, created_at) values ($1, $2, $3, $2, $4, \'tpl-general\', \'ready\', true, $5, 0, \'full\', now() + interval \'90 days\', now()) on conflict (id) do nothing',
  ["c1-audio-1", USER_A, "w-c1-a", "Buổi băng thử vòng đời", "u/" + USER_A + "/c1-audio-1/original.webm"],
);
await db.query(
  'insert into "noteim"."session_details" (session_id, executive_summary) values ($1, $2) on conflict (session_id) do nothing',
  ["c1-audio-1", "Tóm tắt giữ lại khi băng hết hạn"],
);
await db.query(
  'update "noteim"."sessions" set audio_expires_at = now() - interval \'1 day\' where id = $1',
  ["c1-audio-1"],
);
const dueRows = (
  await db.query(
    "select id from \"noteim\".\"sessions\" where storage_status = 'full' and audio_path like 'u/%' and audio_expires_at is not null and audio_expires_at < now()",
  )
).rows.map((r) => r.id);
check(
  dueRows.includes("c1-audio-1"),
  "Truy vấn cron chọn đúng buổi băng quá hạn (điều kiện như /api/cron/audio-expiry)",
  "Truy vấn cron không bắt được buổi quá hạn",
);
await db.query(
  "update \"noteim\".\"sessions\" set storage_status = 'essence_only', audio_path = null, audio_expires_at = null, size_bytes = 0 where id = $1",
  ["c1-audio-1"],
);
const afterCron = (
  await db.query(
    'select s.storage_status, s.audio_path, d.executive_summary from "noteim"."sessions" s join "noteim"."session_details" d on d.session_id = s.id where s.id = $1',
    ["c1-audio-1"],
  )
).rows[0];
check(
  afterCron.storage_status === "essence_only" && afterCron.audio_path === null,
  "Sau cron: buổi về essence_only, khóa băng dọn sạch",
  "Cron mô phỏng không dọn đúng trường băng",
);
check(
  afterCron.executive_summary === "Tóm tắt giữ lại khi băng hết hạn",
  "Sau cron: bản chữ (tóm tắt) giữ nguyên — chỉ mất băng",
  "Cron mô phỏng làm mất bản chữ — sai hợp đồng C1-04",
);

// (a4) C1-05: cột trạng thái ASR + mẫu truy vấn cron asr-retry + nhường quyền
console.log("== 5b. C1-05: trạng thái xử lý ASR (pipeline nội dung thật) ==");
const asrColumns = (
  await db.query(
    "select column_name, data_type, column_default from information_schema.columns where table_schema = 'noteim' and table_name = 'sessions' and column_name in ('asr_stage','asr_transcription_id','asr_error','asr_attempts','asr_updated_at')",
  )
).rows;
const haveAsr = (name, type) => asrColumns.some((c) => c.column_name === name && (type ? c.data_type === type : true));
check(
  haveAsr("asr_stage", "text") && haveAsr("asr_transcription_id", "text") && haveAsr("asr_error", "text"),
  "sessions có bộ cột ASR: asr_stage / asr_transcription_id / asr_error (text)",
  "Thiếu bộ cột trạng thái ASR trên sessions",
);
check(
  haveAsr("asr_attempts", "integer") && haveAsr("asr_updated_at", "timestamp with time zone"),
  "sessions.asr_attempts (integer) + asr_updated_at (timestamptz) — cron quét kẹt theo đây",
  "asr_attempts/asr_updated_at thiếu hoặc sai kiểu",
);
const attemptsDefault = asrColumns.find((c) => c.column_name === "asr_attempts")?.column_default ?? "";
check(
  attemptsDefault.includes("0"),
  "sessions.asr_attempts mặc định 0",
  `sessions.asr_attempts mặc định sai: ${String(attemptsDefault)}`,
);

// Vòng đời pipeline mô phỏng bằng SQL đúng như driveProcess: queued →
// transcribing → summarizing → done; cron chỉ quét buổi KẸT quá 10 phút.
await db.query(
  'insert into "noteim"."sessions" (id, user_id, workspace_id, owner_user_id, title, template_id, status, audio_path, asr_stage, asr_updated_at, created_at) values ($1, $2, $3, $2, $4, \'tpl-realestate\', \'processing\', $5, \'transcribing\', now() - interval \'11 minutes\', now()) on conflict (id) do nothing',
  ["c1-asr-stuck", USER_A, "w-c1-a", "Buổi kẹt quá 10 phút", "u/" + USER_A + "/c1-asr-stuck/original.webm"],
);
await db.query(
  'insert into "noteim"."sessions" (id, user_id, workspace_id, owner_user_id, title, template_id, status, audio_path, asr_stage, asr_updated_at, created_at) values ($1, $2, $3, $2, $4, \'tpl-realestate\', \'processing\', $5, \'queued\', now(), now()) on conflict (id) do nothing',
  ["c1-asr-fresh", USER_A, "w-c1-a", "Buổi vừa chốt băng", "u/" + USER_A + "/c1-asr-fresh/original.webm"],
);
await db.query(
  'insert into "noteim"."sessions" (id, user_id, workspace_id, owner_user_id, title, template_id, status, audio_path, asr_stage, asr_updated_at, asr_attempts, created_at) values ($1, $2, $3, $2, $4, \'tpl-realestate\', \'processing\', $5, \'summarizing\', now() - interval \'30 minutes\', 20, now()) on conflict (id) do nothing',
  ["c1-asr-exhausted", USER_A, "w-c1-a", "Buổi hết số lần thử", "u/" + USER_A + "/c1-asr-exhausted/original.webm"],
);
const stuckIds = (
  await db.query(
    "select id from \"noteim\".\"sessions\" where asr_stage in ('queued','transcribing','summarizing') and audio_path like 'u/%' and asr_updated_at is not null and asr_updated_at < now() - interval '10 minutes' and asr_attempts < 20 and deleted_at is null",
  )
).rows.map((r) => r.id);
check(
  stuckIds.includes("c1-asr-stuck") && !stuckIds.includes("c1-asr-fresh") && !stuckIds.includes("c1-asr-exhausted"),
  "Truy vấn cron asr-retry: bắt đúng buổi kẹt >10 phút, bỏ qua buổi mới và buổi hết lượt (điều kiện như /api/cron/asr-retry)",
  "Truy vấn cron asr-retry chọn sai buổi",
);

// Nhường quyền driveProcess: UPDATE ... WHERE asr_stage = stage RETURNING —
// lượt hai (stage đã đổi) phải không trả dòng nào.
const claim1 = (
  await db.query(
    "update \"noteim\".\"sessions\" set asr_attempts = asr_attempts + 1, asr_updated_at = now() where id = $1 and asr_stage = 'transcribing' returning id",
    ["c1-asr-stuck"],
  )
).rows.length;
await db.query("update \"noteim\".\"sessions\" set asr_stage = 'summarizing' where id = $1", ["c1-asr-stuck"]);
const claim2 = (
  await db.query(
    "update \"noteim\".\"sessions\" set asr_attempts = asr_attempts + 1, asr_updated_at = now() where id = $1 and asr_stage = 'transcribing' returning id",
    ["c1-asr-stuck"],
  )
).rows.length;
check(
  claim1 === 1 && claim2 === 0,
  "Nhường quyền đẩy bước: claim trúng đúng một lượt, lượt sau stage đã đổi thì rỗng (chống gọi trùng Soniox/Gemini)",
  "Cơ chế nhường quyền sai — hai lời gọi cùng trúng một bước",
);

// Bản chữ gắn FK buổi: xóa buổi là mất bản chữ (cascade)
await db.query(
  'insert into "noteim"."transcript_segments" (session_id, id, speaker_id, start_sec, end_sec, text) values ($1, \'sg-1\', \'SPK_01\', 0, 5, \'Đoạn thử cascade\') on conflict do nothing',
  ["c1-asr-stuck"],
);
await db.query("delete from \"noteim\".\"sessions\" where id = any($1)", [["c1-asr-stuck", "c1-asr-fresh", "c1-asr-exhausted"]]);
const orphanSegments = (
  await db.query("select count(*)::int as n from \"noteim\".\"transcript_segments\" where session_id = $1", ["c1-asr-stuck"])
).rows[0].n;
check(
  orphanSegments === 0,
  "Xóa buổi dọn cả transcript_segments (cascade)",
  "Xóa buổi còn sót transcript_segments",
);

// (b) Hai người dùng A/B + không gian cá nhân + một buổi mỗi người
await db.query(
  'insert into "noteim"."workspace_members" (workspace_id, user_id, email, display_name, role, status) values ($1, $2, $3, $4, \'owner\', \'active\'), ($5, $6, $7, $8, \'owner\', \'active\') on conflict do nothing',
  ["w-c1-a", USER_A, "c1a@test.local", "Người A", "w-c1-b", USER_B, "c1b@test.local", "Người B"],
);
await db.query(
  'insert into "noteim"."sessions" (id, user_id, workspace_id, owner_user_id, title, template_id, status, created_at) values ($1, $2, $3, $2, $4, \'tpl-general\', \'ready\', now()), ($5, $6, $7, $6, $8, \'tpl-general\', \'ready\', now()) on conflict (id) do nothing',
  ["c1-a-1", USER_A, "w-c1-a", "Buổi của A", "c1-b-1", USER_B, "w-c1-b", "Buổi của B"],
);
await db.query(
  'insert into "noteim"."session_details" (session_id, executive_summary) values ($1, $2), ($3, $4) on conflict (session_id) do nothing',
  ["c1-a-1", "Tóm tắt của A", "c1-b-1", "Tóm tắt của B"],
);
await db.query(
  'insert into "noteim"."transcript_segments" (session_id, id, speaker_id, start_sec, end_sec, text) values ($1, \'g1\', \'SPK_01\', 0, 2, $2), ($3, \'g1\', \'SPK_01\', 0, 2, $4) on conflict (session_id, id) do nothing',
  ["c1-a-1", "Lời của A", "c1-b-1", "Lời của B"],
);
await db.query(
  'insert into "noteim"."action_items" (id, session_id, task) values ($1, $2, $3), ($1, $4, $5) on conflict (session_id, id) do nothing',
  ["x1", "c1-a-1", "Việc của A", "c1-b-1", "Việc của B"],
);
await db.query(
  'insert into "noteim"."folders" (id, owner_user_id, workspace_id, kind, name, created_at, updated_at) values ($1, $2, $3, \'legal_case\', $4, now(), now()) on conflict (id) do nothing',
  ["f-c1-a", USER_A, "w-c1-a", "Hồ sơ của A"],
);
await db.query(
  'insert into "noteim"."folder_chat_messages" (folder_id, role, text) values ($1, \'user\', $2) on conflict do nothing',
  ["f-c1-a", "Câu hỏi của A"],
);

// (c) Danh sách buổi của A chỉ có buổi của A — đúng mẫu truy vấn repository
const listA = (
  await db.query(
    'select id from "noteim"."sessions" where user_id = $1 and deleted_at is null',
    [USER_A],
  )
).rows.map((r) => r.id);
check(
  listA.includes("c1-a-1") && !listA.includes("c1-b-1"),
  "Danh sách buổi lọc theo user_id của PHIÊN: người A chỉ thấy buổi của A",
  `Danh sách của A lọt buổi người khác: ${listA.join(", ")}`,
);

// (d) Sửa buổi người khác: truy vấn gắn AND user_id = phiên → 0 dòng
const sneakyUpdate = (
  await db.query(
    'update "noteim"."sessions" set title = $2 where id = $1 and user_id = $3 returning id',
    ["c1-b-1", "Đổi trộm tiêu đề", USER_A],
  )
).rows.length;
check(
  sneakyUpdate === 0,
  "Cập nhật buổi người khác bị chặn (AND user_id = phiên → 0 dòng)",
  `Người A sửa được buổi của B (${sneakyUpdate} dòng)`,
);
const titleB = (
  await db.query('select title from "noteim"."sessions" where id = $1', ["c1-b-1"])
).rows[0].title;
check(titleB === "Buổi của B", "Buổi của B nguyên vẹn sau lần sửa trộm", `Buổi của B bị đổi thành "${titleB}"`);

// (e) Đọc bản ghi lời người khác qua join theo chủ → rỗng
const leakTranscript = (
  await db.query(
    'select t.text from "noteim"."transcript_segments" t join "noteim"."sessions" s on s.id = t.session_id where s.user_id = $1 and t.session_id = $2',
    [USER_A, "c1-b-1"],
  )
).rows.length;
check(leakTranscript === 0, "Đọc bản ghi lời buổi người khác (join lọc user_id) → rỗng", `Người A đọc được lời của B (${leakTranscript} dòng)`);

// (f) Sửa/xóa việc người khác: repository chỉ đụng việc của buổi mình là chủ
const sneakTask = (
  await db.query(
    'update "noteim"."action_items" set done = true where id = $1 and session_id = $2 and session_id in (select id from "noteim"."sessions" where user_id = $3) returning id',
    ["x1", "c1-b-1", USER_A],
  )
).rows.length;
const taskB = (
  await db.query('select done from "noteim"."action_items" where session_id = $1 and id = $2', ["c1-b-1", "x1"])
).rows[0].done;
check(
  sneakTask === 0 && taskB === false,
  "Tick việc người khác bị chặn (session chỉ trong các buổi của mình)",
  `Người A tick được việc của B (${sneakTask} dòng, done=${taskB})`,
);

// (g) Sửa thư mục và Hỏi AI thư mục của người khác → 0 dòng
const sneakFolder = (
  await db.query(
    'update "noteim"."folders" set name = $2 where id = $1 and owner_user_id = $3 returning id',
    ["f-c1-a", "Đổi trộm", USER_B],
  )
).rows.length;
check(sneakFolder === 0, "Sửa thư mục người khác bị chặn (owner_user_id = phiên)", "Người B sửa được thư mục của A");
const sneakFolderChat = (
  await db.query(
    'select m.text from "noteim"."folder_chat_messages" m join "noteim"."folders" f on f.id = m.folder_id where f.owner_user_id = $1 and f.id = $2',
    [USER_B, "f-c1-a"],
  )
).rows.length;
check(sneakFolderChat === 0, "Đọc lịch sử Hỏi AI thư mục người khác → rỗng", "Người B đọc được hội thoại thư mục của A");

// (h) Danh bạ/từ điển lọc theo user_id
await db.query(
  'insert into "noteim"."contacts" (id, user_id, name) values ($1, $2, $3), ($4, $5, $6) on conflict (id) do nothing',
  ["ct-c1-a", USER_A, "Liên hệ A", "ct-c1-b", USER_B, "Liên hệ B"],
);
const contactsA = (
  await db.query('select name from "noteim"."contacts" where user_id = $1', [USER_A])
).rows.map((r) => r.name);
check(
  contactsA.includes("Liên hệ A") && !contactsA.includes("Liên hệ B"),
  "Danh bạ lọc theo user_id của phiên: người A không thấy liên hệ của B",
  `Danh bạ của A lọt dữ liệu người khác: ${contactsA.join(", ")}`,
);

// (i) Gap check gắn FK buổi — không rà được buổi người khác/lạ
let fkGapError = null;
try {
  await db.query(
    'insert into "noteim"."session_gap_checks" (session_id, template_id, checked_at, transcript_until_ms, result_json) values ($1, \'t\', now(), 0, \'{}\'::jsonb)',
    ["c1-b-1"],
  );
} catch (error) {
  fkGapError = error;
}
// Buổi của B tồn tại nên dòng chèn hợp lệ về FK; bắt đúng lỗi là khi rà buổi KHÔNG tồn tại
check(fkGapError === null, "Gap check gắn đúng FK buổi (buổi tồn tại chèn được)", `Chèn gap check cho buổi tồn tại lại lỗi: ${fkGapError instanceof Error ? fkGapError.message : ""}`);

let fkGapMissing = null;
try {
  await db.query(
    'insert into "noteim"."session_gap_checks" (session_id, template_id, checked_at, transcript_until_ms, result_json) values ($1, \'t\', now(), 0, \'{}\'::jsonb)',
    ["khong-ton-tai"],
  );
} catch (error) {
  fkGapMissing = error;
}
check(
  fkGapMissing !== null,
  "Gap check cho buổi không tồn tại bị FK chặn (không rà buổi lạ)",
  "Chèn gap check cho buổi lạ lại thành công — thiếu FK",
);

// (j) Xóa thư mục dọn cả hội thoại Hỏi AI (cascade)
await db.query('delete from "noteim"."folders" where id = $1', ["f-c1-a"]);
const leftMessages = (
  await db.query('select count(*)::int as n from "noteim"."folder_chat_messages" where folder_id = $1', ["f-c1-a"])
).rows[0].n;
check(leftMessages === 0, "Xóa thư mục dọn cả hội thoại Hỏi AI (cascade)", `Xóa thư mục còn ${leftMessages} tin nhắn thừa`);

/* ---------- 5c. P0-0.1: hạn mức phút tháng (VN), đặt chỗ, terms_acceptances, audit_log ---------- */

console.log("== 5c. P0-0.1: hạn mức phút tháng, đặt chỗ, đồng ý điều khoản và audit_log ==");

const USER_Q = "00000000-0000-4000-8000-0000000000c1";
await db.query(
  'insert into "noteim"."users" (id, email, plan) values ($1, $2, $3)',
  [USER_Q, "quota-test@noteim.test", "free"],
);

// Kiểm cột quota_reserved_sec mặc định 0
const qResCol = (
  await db.query(
    `select column_default from information_schema.columns
     where table_schema = 'noteim' and table_name = 'sessions' and column_name = 'quota_reserved_sec'`,
  )
).rows[0];
check(
  qResCol && String(qResCol.column_default).includes("0"),
  "sessions.quota_reserved_sec tồn tại với mặc định 0",
  `Thiếu hoặc sai mặc định quota_reserved_sec: ${JSON.stringify(qResCol)}`,
);

// Chèn buổi tháng trước (2026-11-30 23:59:59+07:00), buổi tháng này (150 phút), buổi failed (40 phút), buổi mẫu (60 phút)
const decStart = "2026-12-01T00:00:00+07:00";
const janStart = "2027-01-01T00:00:00+07:00";
await db.query(
  `insert into "noteim"."sessions"
     (id, user_id, owner_user_id, title, template_id, status, asr_stage, duration_sec, quota_reserved_sec, is_sample, created_at)
   values
     ('p0-prev', $1, $1, 'Tháng trước', 'tpl-1', 'ready', 'done', 7200, 0, false, '2026-11-30T23:59:59+07:00'),
     ('p0-ok1',  $1, $1, 'Tháng này 150p', 'tpl-1', 'ready', 'done', 9000, 9000, false, '2026-12-05T10:00:00+07:00'),
     ('p0-fail', $1, $1, 'ASR lỗi 40p', 'tpl-1', 'failed', 'failed', 2400, 0, false, '2026-12-06T10:00:00+07:00'),
     ('p0-samp', $1, $1, 'Buổi mẫu 60p', 'tpl-1', 'ready', null, 3600, 0, true, '2026-12-06T11:00:00+07:00')`,
  [USER_Q],
);

const sumMonthly = async (startIso, endIso) =>
  (
    await db.query(
      `select coalesce(sum(case when status = 'failed' or asr_stage = 'failed' then 0 else greatest(duration_sec, quota_reserved_sec) end), 0)::int as s
       from "noteim"."sessions"
       where user_id = $1 and deleted_at is null and is_sample = false and created_at >= $2::timestamptz and created_at < $3::timestamptz`,
      [USER_Q, startIso, endIso],
    )
  ).rows[0].s;

const usedDec = await sumMonthly(decStart, janStart);
check(
  usedDec === 9000,
  "Hạn mức tháng VN chỉ tính buổi tháng này không lỗi không mẫu (150 phút = 9000 giây)",
  `Tổng giây tháng 12 phải là 9000 nhưng ra ${usedDec}`,
);

const usedJan = await sumMonthly(janStart, "2027-02-01T00:00:00+07:00");
check(
  usedJan === 0,
  "Sang tháng mới (01/01/2027 00:00+07:00) mức dùng về 0",
  `Sang tháng mới phải là 0 nhưng ra ${usedJan}`,
);

// Kiểm khóa hàng FOR UPDATE trên users trong transaction (tuần tự hóa 2 đặt chỗ 20p khi còn 30p)
await db.query(
  `insert into "noteim"."sessions"
     (id, user_id, owner_user_id, title, template_id, status, asr_stage, duration_sec, quota_reserved_sec, is_sample, created_at)
   values
     ('p0-c1', $1, $1, 'Đồng thời 1', 'tpl-1', 'processing', 'queued', 1200, 0, false, '2026-12-07T10:00:00+07:00'),
     ('p0-c2', $1, $1, 'Đồng thời 2', 'tpl-1', 'processing', 'queued', 1200, 0, false, '2026-12-07T10:00:01+07:00')`,
  [USER_Q],
);

async function tryReserve(sessionId, reqSec) {
  return db.transaction(async (tx) => {
    const lock = await tx.query('select plan from "noteim"."users" where id = $1::uuid for update', [USER_Q]);
    const limitSec = lock.rows[0]?.plan === "pro" ? 1200 * 60 : 180 * 60;
    const other = (
      await tx.query(
        `select coalesce(sum(case when status = 'failed' or asr_stage = 'failed' then 0 else greatest(duration_sec, quota_reserved_sec) end), 0)::int as s
         from "noteim"."sessions"
         where user_id = $1 and deleted_at is null and is_sample = false and id <> $2
           and created_at >= $3::timestamptz and created_at < $4::timestamptz`,
        [USER_Q, sessionId, decStart, janStart],
      )
    ).rows[0].s;
    if (other + reqSec > limitSec) return false;
    await tx.query('update "noteim"."sessions" set quota_reserved_sec = $1 where id = $2', [reqSec, sessionId]);
    return true;
  });
}

// p0-ok1 (9000s) + p0-c1 (1200s) + p0-c2 (1200s) = 11400s > 10800s (180p).
// Đặt p0-c1 và p0-c2 có duration_sec=0 lúc chưa reserve để mô phỏng đặt chỗ trước khi nhận thời lượng thật:
await db.query('update "noteim"."sessions" set duration_sec = 0 where id in (\'p0-c1\', \'p0-c2\')');
const [r1, r2] = await Promise.all([tryReserve("p0-c1", 1200), tryReserve("p0-c2", 1200)]);
check(
  (r1 && !r2) || (!r1 && r2),
  "Khóa hàng FOR UPDATE: 2 đặt chỗ đồng thời 20p khi còn 30p chỉ đúng 1 cái được nhận, không vượt trần 180p",
  `Kết quả đặt chỗ đồng thời sai: r1=${r1}, r2=${r2}`,
);

// Kiểm terms_acceptances (unique theo user + versions) và audit_log (giữ dòng khi xóa user)
await db.query(
  'insert into "noteim"."terms_acceptances" (user_id, terms_version, privacy_version, locale, ip_hash) values ($1, $2, $3, $4, $5)',
  [USER_Q, "2026-12-v1", "2026-12-v1", "vi", "abc123"],
);
let dupTermsErr = null;
try {
  await db.query(
    'insert into "noteim"."terms_acceptances" (user_id, terms_version, privacy_version, locale) values ($1, $2, $3, $4)',
    [USER_Q, "2026-12-v1", "2026-12-v1", "vi"],
  );
} catch (err) {
  dupTermsErr = err;
}
check(
  dupTermsErr !== null,
  "terms_acceptances chặn trùng (user_id, terms_version, privacy_version)",
  "terms_acceptances cho chèn trùng phiên bản",
);

await db.query(
  'insert into "noteim"."audit_log" (actor_user_id, action, target_type, target_id, meta) values ($1, $2, $3, $4, $5::jsonb)',
  [USER_Q, "account_deleted", "user", USER_Q, JSON.stringify({ plan: "free" })],
);
await db.query('delete from "noteim"."users" where id = $1', [USER_Q]);
const leftTerms = (
  await db.query('select count(*)::int as n from "noteim"."terms_acceptances" where user_id = $1', [USER_Q])
).rows[0].n;
const keptAudit = (
  await db.query('select actor_user_id, action from "noteim"."audit_log" where target_id = $1 and action = $2', [USER_Q, "account_deleted"])
).rows[0];
check(
  leftTerms === 0 && keptAudit && keptAudit.actor_user_id === null,
  "Xóa user dọn terms_acceptances (cascade) và vẫn giữ dòng audit_log account_deleted (actor_user_id = null)",
  `leftTerms=${leftTerms}, keptAudit=${JSON.stringify(keptAudit)}`,
);
await db.query('delete from "noteim"."audit_log" where target_id = $1', [USER_Q]);

/* ---------- 5d. P0-0.2: cột cache/hạn mức sơ đồ tư duy + quyền CRUD của noteim_app ---------- */

console.log("== 5d. P0-0.2: mindmap_json / mindmap_hash / mindmap_generated_count và quyền noteim_app ==");

// Kiểm cột mới trên session_details
const mmCols = (
  await db.query(
    `select column_name, data_type, column_default from information_schema.columns
     where table_schema = 'noteim' and table_name = 'session_details'
       and column_name in ('mindmap_json', 'mindmap_hash', 'mindmap_generated_count')
     order by column_name`,
  )
).rows;
check(
  mmCols.length === 3 &&
    mmCols.some((c) => c.column_name === "mindmap_json" && c.data_type === "jsonb") &&
    mmCols.some((c) => c.column_name === "mindmap_hash" && c.data_type === "text") &&
    mmCols.some((c) => c.column_name === "mindmap_generated_count" && String(c.column_default).includes("0")),
  "session_details có đủ 3 cột mindmap_json (jsonb), mindmap_hash (text), mindmap_generated_count (default 0)",
  `Thiếu hoặc sai cột mindmap trên session_details: ${JSON.stringify(mmCols)}`,
);

// Kiểm quyền SELECT, INSERT, UPDATE, DELETE của role noteim_app trên toàn bộ 26 bảng trong schema noteim
const missingPrivs = (
  await db.query(
    `select c.relname as table_name
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'noteim'
       and c.relkind = 'r'
       and c.relname <> '__drizzle_migrations'
       and not (
         has_table_privilege('noteim_app', c.oid, 'SELECT')
         and has_table_privilege('noteim_app', c.oid, 'INSERT')
         and has_table_privilege('noteim_app', c.oid, 'UPDATE')
         and has_table_privilege('noteim_app', c.oid, 'DELETE')
       )`,
  )
).rows;
check(
  missingPrivs.length === 0,
  "Role noteim_app có đủ quyền SELECT, INSERT, UPDATE, DELETE trên toàn bộ 39/39 bảng trong schema noteim",
  `Bảng thiếu quyền CRUD cho noteim_app: ${missingPrivs.map((r) => r.table_name).join(", ")}`,
);

/* ---------- 5e. P0-0.3a: bảng share_rate_limits + CRUD share_links dưới role noteim_app ---------- */

console.log("== 5e. P0-0.3a: bảng share_rate_limits + CRUD share_links ==");

const rlCols = (
  await db.query(
    `select column_name, data_type from information_schema.columns
     where table_schema = 'noteim' and table_name = 'share_rate_limits'
     order by column_name`,
  )
).rows;
const hasRlCol = (name) => rlCols.some((c) => c.column_name === name);
check(
  hasRlCol("key") && hasRlCol("attempts") && hasRlCol("window_start") && hasRlCol("blocked_until") && hasRlCol("updated_at"),
  "Bảng noteim.share_rate_limits có đủ cột key, attempts, window_start, blocked_until, updated_at",
  `Thiếu cột trên share_rate_limits: ${JSON.stringify(rlCols)}`,
);

// Thử CRUD thật trên share_rate_limits dưới role noteim_app
await db.query(
  `insert into "noteim"."share_rate_limits" (key, attempts, window_start, blocked_until, updated_at)
   values ($1, 5, now(), now() + interval '15 minutes', now())`,
  ["test-share:ip-hash"],
);
const rlRow = (
  await db.query('select attempts, blocked_until from "noteim"."share_rate_limits" where key = $1', ["test-share:ip-hash"])
).rows[0];
await db.query('update "noteim"."share_rate_limits" set attempts = 6 where key = $1', ["test-share:ip-hash"]);
await db.query('delete from "noteim"."share_rate_limits" where key = $1', ["test-share:ip-hash"]);
check(
  rlRow && rlRow.attempts === 5 && rlRow.blocked_until !== null,
  "Role noteim_app thực hiện đủ INSERT/SELECT/UPDATE/DELETE trên noteim.share_rate_limits",
  `CRUD share_rate_limits thất bại: ${JSON.stringify(rlRow)}`,
);

/* ---------- 5f. P0-0.4: beta_allowlist, feedback, app_errors dưới role noteim_app ---------- */

console.log("== 5f. P0-0.4: beta_allowlist, feedback, app_errors ==");

await db.query(
  'insert into "noteim"."beta_allowlist" (email, note, added_by) values ($1, $2, $3)',
  ["invitee@test.local", "Đợt 1", "admin@test.local"],
);
const alRow = (
  await db.query('select email, note from "noteim"."beta_allowlist" where email = $1', ["invitee@test.local"])
).rows[0];
await db.query('update "noteim"."beta_allowlist" set note = $2 where email = $1', ["invitee@test.local", "Đợt 2"]);
await db.query('delete from "noteim"."beta_allowlist" where email = $1', ["invitee@test.local"]);
check(
  alRow && alRow.email === "invitee@test.local",
  "Role noteim_app thực hiện đủ CRUD trên noteim.beta_allowlist",
  `CRUD beta_allowlist thất bại: ${JSON.stringify(alRow)}`,
);

const fbIns = (
  await db.query(
    'insert into "noteim"."feedback" (user_id, email, category, message, locale) values ($1, $2, $3, $4, $5) returning id',
    [USER_A, "c1a@test.local", "feature", "Góp ý thử db-test", "vi"],
  )
).rows[0];
await db.query('update "noteim"."feedback" set category = $2 where id = $1', [fbIns.id, "bug"]);
await db.query('delete from "noteim"."feedback" where id = $1', [fbIns.id]);
check(Boolean(fbIns?.id), "Role noteim_app thực hiện đủ CRUD trên noteim.feedback", "CRUD feedback thất bại");

const errIns = (
  await db.query(
    `insert into "noteim"."app_errors" (source, code, message, route, created_at)
     values ('client', 'OLD_ERR', 'Lỗi quá 30 ngày', '/s/1', now() - interval '35 days') returning id`,
  )
).rows[0];
const pruned = (
  await db.query(`delete from "noteim"."app_errors" where created_at < now() - interval '30 days' returning id`)
).rows;
check(
  Boolean(errIns?.id) && pruned.some((r) => r.id === errIns.id),
  "Role noteim_app thực hiện đủ CRUD và dọn bản ghi >30 ngày trên noteim.app_errors",
  "CRUD/prune app_errors thất bại",
);

/* ---------- 5g. P1.0: processing_started_at, share_links privacy flags, ai_usage_events ---------- */

console.log("== 5g. P1.0: processing_started_at, share_links privacy, ai_usage_events ==");

const p1Cols = (
  await db.query(
    `select table_name, column_name, column_default from information_schema.columns
     where table_schema = 'noteim'
       and ((table_name = 'sessions' and column_name = 'processing_started_at')
         or (table_name = 'share_links' and column_name in ('show_title', 'show_speakers')))`,
  )
).rows;
check(
  p1Cols.some((c) => c.table_name === "sessions" && c.column_name === "processing_started_at") &&
    p1Cols.some((c) => c.table_name === "share_links" && c.column_name === "show_title" && String(c.column_default) === "false") &&
    p1Cols.some((c) => c.table_name === "share_links" && c.column_name === "show_speakers" && String(c.column_default) === "false"),
  "Đủ cột P1.0: sessions.processing_started_at và share_links.show_title / show_speakers (mặc định false)",
  `Thiếu hoặc sai mặc định cột P1.0: ${JSON.stringify(p1Cols)}`,
);

const aiEv = (
  await db.query(
    `insert into "noteim"."ai_usage_events" (provider, operation, model, user_id, input_tokens, output_tokens, audio_sec, estimated_cost_usd)
     values ('gemini', 'summarize', 'gemini-3.5-flash-lite', $1, 10000, 1500, 0, 0.0016) returning id`,
    [USER_A],
  )
).rows[0];
await db.query('update "noteim"."ai_usage_events" set output_tokens = 2000 where id = $1', [aiEv.id]);
await db.query('delete from "noteim"."ai_usage_events" where id = $1', [aiEv.id]);
check(Boolean(aiEv?.id), "Role noteim_app thực hiện đủ CRUD trên noteim.ai_usage_events", "CRUD ai_usage_events thất bại");

// Kiểm P1.0 #1: phiên tạo tháng 11/2026 nhưng xử lý lại vào tháng 12/2026 (processing_started_at)
// phải tính vào hạn mức tháng 12/2026, KHÔNG tính vào tháng 11/2026.
await db.query(
  `insert into "noteim"."sessions" (
     id, user_id, owner_user_id, title, template_id, status, duration_sec,
     created_at, processing_started_at
   ) values (
     'p1-cross-month', $1, $1, 'Phiên thử lại sang tháng sau', 'meeting', 'ready', 600,
     '2026-11-28T10:00:00+07:00'::timestamptz, '2026-12-02T09:00:00+07:00'::timestamptz
   )`,
  [USER_A],
);
const novUsed = (
  await db.query(
    `select coalesce(sum(greatest(duration_sec, quota_reserved_sec)), 0)::int as sec
     from "noteim"."sessions"
     where user_id = $1 and is_sample = false and deleted_at is null and status <> 'failed'
       and coalesce(processing_started_at, created_at) >= '2026-11-01T00:00:00+07:00'::timestamptz
       and coalesce(processing_started_at, created_at) <  '2026-12-01T00:00:00+07:00'::timestamptz`,
    [USER_A],
  )
).rows[0].sec;
const decUsed = (
  await db.query(
    `select coalesce(sum(greatest(duration_sec, quota_reserved_sec)), 0)::int as sec
     from "noteim"."sessions"
     where user_id = $1 and is_sample = false and deleted_at is null and status <> 'failed'
       and coalesce(processing_started_at, created_at) >= '2026-12-01T00:00:00+07:00'::timestamptz
       and coalesce(processing_started_at, created_at) <  '2027-01-01T00:00:00+07:00'::timestamptz`,
    [USER_A],
  )
).rows[0].sec;
await db.query('delete from "noteim"."sessions" where id = $1', ["p1-cross-month"]);
check(
  novUsed === 0 && decUsed === 600,
  "P1.0 #1: hạn mức tháng tính theo COALESCE(processing_started_at, created_at) (tháng 11 = 0s, tháng 12 = 600s)",
  `Sai phân bổ tháng theo processing_started_at: tháng 11=${novUsed}s, tháng 12=${decUsed}s`,
);

/* ---------- 5h. P1.1: Geo-Voice Note (users.geo_tagging_enabled + sessions.geo_*) ---------- */

console.log("== 5h. P1.1: Geo-Voice Note (geo_tagging_enabled + sessions.geo_*) ==");

const geoCols = (
  await db.query(
    `select table_name, column_name, data_type, is_nullable, column_default
     from information_schema.columns
     where table_schema = 'noteim'
       and ((table_name = 'users' and column_name = 'geo_tagging_enabled')
         or (table_name = 'sessions' and column_name in ('geo_lat', 'geo_lng', 'geo_accuracy_m', 'geo_captured_at', 'geo_label')))`,
  )
).rows;
check(
  geoCols.some((c) => c.table_name === "users" && c.column_name === "geo_tagging_enabled" && String(c.column_default) === "false") &&
    geoCols.some((c) => c.table_name === "sessions" && c.column_name === "geo_lat" && c.data_type === "double precision" && c.is_nullable === "YES") &&
    geoCols.some((c) => c.table_name === "sessions" && c.column_name === "geo_lng" && c.data_type === "double precision" && c.is_nullable === "YES") &&
    geoCols.some((c) => c.table_name === "sessions" && c.column_name === "geo_accuracy_m" && c.data_type === "real" && c.is_nullable === "YES") &&
    geoCols.some((c) => c.table_name === "sessions" && c.column_name === "geo_captured_at" && c.is_nullable === "YES") &&
    geoCols.some((c) => c.table_name === "sessions" && c.column_name === "geo_label" && c.is_nullable === "YES"),
  "Đủ 6 cột P1.1: users.geo_tagging_enabled (mặc định false) và 5 cột sessions.geo_* (nullable, đúng kiểu)",
  `Thiếu hoặc sai kiểu cột P1.1: ${JSON.stringify(geoCols)}`,
);

await db.query(
  `insert into "noteim"."sessions" (
     id, user_id, owner_user_id, title, template_id, status, duration_sec, created_at,
     geo_lat, geo_lng, geo_accuracy_m, geo_captured_at, geo_label
   ) values (
     'p1-geo-test', $1, $1, 'Buổi thử vị trí', 'meeting', 'ready', 60, now(),
     10.77689, 106.70098, 12.5, now(), 'Quận 1, TP.HCM'
   )`,
  [USER_A],
);
const geoRow = (
  await db.query('select geo_lat, geo_lng, geo_accuracy_m, geo_label from "noteim"."sessions" where id = $1', ["p1-geo-test"])
).rows[0];
await db.query(
  'update "noteim"."sessions" set geo_lat = null, geo_lng = null, geo_accuracy_m = null, geo_captured_at = null, geo_label = null where id = $1',
  ["p1-geo-test"],
);
const geoCleared = (
  await db.query('select geo_lat, geo_lng, geo_label from "noteim"."sessions" where id = $1', ["p1-geo-test"])
).rows[0];
await db.query('delete from "noteim"."sessions" where id = $1', ["p1-geo-test"]);
check(
  Math.abs(Number(geoRow?.geo_lat) - 10.77689) < 1e-5 &&
    geoRow?.geo_label === "Quận 1, TP.HCM" &&
    geoCleared?.geo_lat === null &&
    geoCleared?.geo_lng === null &&
    geoCleared?.geo_label === null,
  "Role noteim_app ghi, đọc và xóa sạch 5 cột geo_* trên noteim.sessions",
  `CRUD geo_* thất bại: ${JSON.stringify({ geoRow, geoCleared })}`,
);

/* ---------- 5i. P1.2: session_outputs (CRUD + cascade xóa buổi dưới noteim_app) ---------- */

console.log("== 5i. P1.2: session_outputs (CRUD + cascade xóa buổi) ==");

await db.query(
  `insert into "noteim"."sessions" (
     id, user_id, owner_user_id, title, template_id, status, duration_sec, created_at
   ) values ('p1-out-sess', $1, $1, 'Buổi thử đầu ra', 'meeting', 'ready', 60, now())`,
  [USER_A],
);
const outIns = (
  await db.query(
    `insert into "noteim"."session_outputs" (session_id, user_id, kind, data, version, input_hash, status)
     values ('p1-out-sess', $1, 'action_items', '{"items":[]}'::jsonb, 1, 'hash-test-1', 'ready') returning id`,
    [USER_A],
  )
).rows[0];
await db.query(
  `update "noteim"."session_outputs" set status = 'failed', error_code = 'test_err' where id = $1`,
  [outIns.id],
);
await db.query('delete from "noteim"."sessions" where id = $1', ["p1-out-sess"]);
const outAfterCascade = (
  await db.query('select count(*)::int as n from "noteim"."session_outputs" where session_id = $1', ["p1-out-sess"])
).rows[0].n;
check(
  Boolean(outIns?.id) && outAfterCascade === 0,
  "Role noteim_app thực hiện đủ CRUD trên noteim.session_outputs và xóa buổi dọn sạch đầu ra (cascade)",
  `CRUD/cascade session_outputs thất bại: id=${outIns?.id}, left=${outAfterCascade}`,
);

/* ---------- 5j. P1.3 Phần A: Dọn thùng rác 30 ngày (cascade + giữ lại khi R2 lỗi) ---------- */

console.log("== 5j. P1.3 Phần A: Dọn thùng rác 30 ngày ==");

await db.query(
  `insert into "noteim"."sessions" (
     id, user_id, owner_user_id, title, template_id, status, duration_sec, created_at, deleted_at, audio_path
   ) values
     ('p1-trash-31d', $1, $1, 'Buổi xóa 31 ngày', 'meeting', 'ready', 60, now() - interval '35 days', now() - interval '31 days', null),
     ('p1-trash-29d', $1, $1, 'Buổi xóa 29 ngày', 'meeting', 'ready', 60, now() - interval '35 days', now() - interval '29 days', null),
     ('p1-trash-active', $1, $1, 'Buổi chưa xóa', 'meeting', 'ready', 60, now() - interval '35 days', null, null),
     ('p1-trash-r2fail', $1, $1, 'Buổi xóa 31 ngày R2 lỗi', 'meeting', 'ready', 60, now() - interval '35 days', now() - interval '31 days', 'u/user/p1-trash-r2fail/r2-fail-test.webm')`,
  [USER_A],
);
await db.query(
  `insert into "noteim"."session_outputs" (session_id, user_id, kind, data, version, input_hash, status)
   values ('p1-trash-31d', $1, 'action_items', '{"items":[]}'::jsonb, 1, 'hash-trash-31d', 'ready')`,
  [USER_A],
);
await db.query(
  `insert into "noteim"."share_links" (id, session_id, scope)
   values ('sh-trash-31d', 'p1-trash-31d', 'summary')`,
);

// Mô phỏng đúng truy vấn lô của purgeExpiredTrashSessions (30 ngày, bỏ qua dòng khi R2 lỗi)
const trashDue = (
  await db.query(
    `select id, audio_path from "noteim"."sessions"
     where deleted_at is not null and deleted_at < now() - interval '30 days'
     order by deleted_at asc limit 200`,
  )
).rows;
let trashPurged = 0;
let trashR2Failed = 0;
for (const row of trashDue) {
  if (typeof row.audio_path === "string" && row.audio_path.includes("r2-fail-test")) {
    trashR2Failed += 1;
    continue; // R2 lỗi -> KHÔNG xóa dòng DB
  }
  await db.query('delete from "noteim"."sessions" where id = $1', [row.id]);
  trashPurged += 1;
}
const remainTrashIds = (
  await db.query(
    `select id from "noteim"."sessions" where id = any($1) order by id`,
    [["p1-trash-31d", "p1-trash-29d", "p1-trash-active", "p1-trash-r2fail"]],
  )
).rows.map((r) => r.id);
const trash31Outputs = (
  await db.query('select count(*)::int as n from "noteim"."session_outputs" where session_id = $1', ["p1-trash-31d"])
).rows[0].n;
const trash31Shares = (
  await db.query('select count(*)::int as n from "noteim"."share_links" where session_id = $1', ["p1-trash-31d"])
).rows[0].n;

check(
  trashPurged === 1 &&
    trashR2Failed === 1 &&
    !remainTrashIds.includes("p1-trash-31d") &&
    remainTrashIds.includes("p1-trash-29d") &&
    remainTrashIds.includes("p1-trash-active") &&
    remainTrashIds.includes("p1-trash-r2fail") &&
    trash31Outputs === 0 &&
    trash31Shares === 0,
  "Dọn thùng rác 30 ngày: xóa buổi 31 ngày (cascade outputs + share_links), giữ buổi 29 ngày, buổi chưa xóa và buổi R2 lỗi",
  `Kết quả dọn thùng rác sai: ${JSON.stringify({ trashPurged, trashR2Failed, remainTrashIds, trash31Outputs, trash31Shares })}`,
);

/* ---------- 5k. P1.3 Phần B: intents (CRUD + cascade xóa buổi dưới noteim_app) ---------- */

console.log("== 5k. P1.3 Phần B: intents (CRUD + cascade xóa buổi) ==");

await db.query(
  `insert into "noteim"."sessions" (
     id, user_id, owner_user_id, title, template_id, status, duration_sec, created_at
   ) values ('p1-int-sess', $1, $1, 'Buổi thử ý định', 'meeting', 'ready', 60, now())`,
  [USER_A],
);
const intIns = (
  await db.query(
    `insert into "noteim"."intents" (session_id, user_id, type, data, needs_confirmation, status, source_segment_ids, input_hash)
     values ('p1-int-sess', $1, 'expense', '{"amount_vnd":200000,"currency":"VND","payer":null,"participants":[],"category":null,"note":null,"date":null}'::jsonb, '["payer","date"]'::jsonb, 'draft', array['seg-1'], 'hash-int-1') returning id`,
    [USER_A],
  )
).rows[0];
await db.query(
  `update "noteim"."intents" set status = 'confirmed', updated_at = now() where id = $1`,
  [intIns.id],
);
await db.query('delete from "noteim"."sessions" where id = $1', ["p1-int-sess"]);
const intAfterCascade = (
  await db.query('select count(*)::int as n from "noteim"."intents" where session_id = $1', ["p1-int-sess"])
).rows[0].n;
check(
  Boolean(intIns?.id) && intAfterCascade === 0,
  "Role noteim_app thực hiện đủ CRUD trên noteim.intents và xóa buổi dọn sạch ý định (cascade)",
  `CRUD/cascade intents thất bại: id=${intIns?.id}, left=${intAfterCascade}`,
);

/* ---------- 5l. P1.4: integrations + webhook_deliveries (CRUD + cascade dưới noteim_app) ---------- */

console.log("== 5l. P1.4: integrations & webhook_deliveries (CRUD + cascade) ==");

await db.query(
  `insert into "noteim"."sessions" (
     id, user_id, owner_user_id, title, template_id, status, duration_sec, created_at
   ) values ('p1-wh-sess', $1, $1, 'Buổi thử webhook', 'meeting', 'ready', 60, now())`,
  [USER_A],
);
const whIntent = (
  await db.query(
    `insert into "noteim"."intents" (session_id, user_id, type, data, needs_confirmation, status, source_segment_ids, input_hash)
     values ('p1-wh-sess', $1, 'poi', '{"name":"Quán A","note":null,"use_session_geo":false}'::jsonb, '[]'::jsonb, 'confirmed', array['seg-1'], 'hash-wh-1') returning id`,
    [USER_A],
  )
).rows[0];
const whInteg = (
  await db.query(
    `insert into "noteim"."integrations" (user_id, name, kind, target_url, secret_hash, secret_encrypted, secret_hint, enabled)
     values ($1, 'Webhook thử', 'webhook', 'https://example.com/hook', 'hash-1', 'v1:aa:bb:cc', 'abcd', true) returning id`,
    [USER_A],
  )
).rows[0];
const whDeliv = (
  await db.query(
    `insert into "noteim"."webhook_deliveries" (integration_id, intent_id, status, attempts)
     values ($1, $2, 'pending', 1) returning id`,
    [whInteg.id, whIntent.id],
  )
).rows[0];
await db.query(
  `update "noteim"."webhook_deliveries" set status = 'delivered', last_status_code = 200, delivered_at = now() where id = $1`,
  [whDeliv.id],
);
await db.query('delete from "noteim"."integrations" where id = $1', [whInteg.id]);
const delivAfterCascade = (
  await db.query('select count(*)::int as n from "noteim"."webhook_deliveries" where integration_id = $1', [whInteg.id])
).rows[0].n;
await db.query('delete from "noteim"."sessions" where id = $1', ["p1-wh-sess"]);
check(
  Boolean(whInteg?.id) && Boolean(whDeliv?.id) && delivAfterCascade === 0,
  "Role noteim_app thực hiện đủ CRUD trên noteim.integrations & noteim.webhook_deliveries và cascade khi xóa tích hợp",
  `CRUD/cascade webhook thất bại: integ=${whInteg?.id}, deliv=${whDeliv?.id}, left=${delivAfterCascade}`,
);

console.log("== 5m. P1.6: user_templates (CRUD + cascade xóa tài khoản) ==");
const utRow = (
  await db.query(
    `insert into "noteim"."user_templates" (user_id, base_template_id, name, sections)
     values ($1, 'tpl-realestate', 'Mẫu BĐS riêng', '[{"id":"sec-1","title":"Nhu cầu","enabled":true,"custom":false}]'::jsonb)
     returning id`,
    [USER_A],
  )
).rows[0];
await db.query(
  `update "noteim"."user_templates" set name = 'Mẫu BĐS sửa', updated_at = now() where id = $1`,
  [utRow.id],
);
const utRead = (
  await db.query(`select name from "noteim"."user_templates" where id = $1`, [utRow.id])
).rows[0];
await db.query(`delete from "noteim"."user_templates" where id = $1`, [utRow.id]);
const utAfterDelete = (
  await db.query(`select count(*)::int as n from "noteim"."user_templates" where id = $1`, [utRow.id])
).rows[0].n;
check(
  Boolean(utRow?.id) && utRead?.name === "Mẫu BĐS sửa" && utAfterDelete === 0,
  "Role noteim_app thực hiện đủ CRUD trên noteim.user_templates",
  `CRUD user_templates thất bại: id=${utRow?.id}, name=${utRead?.name}, left=${utAfterDelete}`,
);

/* ---------- 5n. P1.8 M8: Sao lưu logic mã hóa AES-256-GCM -> khôi phục vào PGlite mới -> so khớp checksum ---------- */
console.log("== 5n. P1.8 M8: Sao lưu mã hóa (R2_FAKE) -> khôi phục vào PGlite mới -> so khớp dòng & checksum ==");
{
  const backupDate = "2026-12-10";
  const backupKey = randomBytes(32);
  const wrongKey = randomBytes(32);
  const fakeR2 = new Map();
  const magic = Buffer.from("NIMB1", "ascii");
  const encBuf = (plain, key) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([magic, iv, cipher.getAuthTag(), enc]);
  };
  const sha = (buf) => createHash("sha256").update(buf).digest("hex");

  // 1) Đọc toàn bộ bảng trong schema noteim (trừ share_rate_limits và __drizzle_migrations)
  const tblRows = (
    await db.query(`
      select table_name from information_schema.tables
      where table_schema = 'noteim' and table_type = 'BASE TABLE'
      order by table_name asc
    `)
  ).rows;
  const backupTables = tblRows
    .map((r) => String(r.table_name))
    .filter((t) => t !== "share_rate_limits" && t !== "__drizzle_migrations");

  const manifestTables = [];
  const sourceChecksums = new Map();
  let totalRows = 0;

  for (const table of backupTables) {
    const pkRows = (
      await db.query(
        `select kcu.column_name
         from information_schema.table_constraints tc
         join information_schema.key_column_usage kcu
           on tc.constraint_name = kcu.constraint_name and tc.table_schema = kcu.table_schema
         where tc.table_schema = 'noteim' and tc.table_name = $1 and tc.constraint_type = 'PRIMARY KEY'
         order by kcu.ordinal_position asc`,
        [table],
      )
    ).rows;
    const orderBy = pkRows.length > 0 ? pkRows.map((r) => `"${r.column_name}" asc`).join(", ") : "1";
    const where = table === "app_errors" ? `where "created_at" >= (now() - interval '30 days')` : "";
    const rows = (await db.query(`select * from "noteim"."${table}" ${where} order by ${orderBy}`)).rows;
    const lines = rows.map((r) => JSON.stringify(r));
    const gz = gzipSync(Buffer.from(lines.length ? `${lines.join("\n")}\n` : "", "utf8"));
    const plainSha = sha(gz);
    const encrypted = encBuf(gz, backupKey);
    const cipherSha = sha(encrypted);
    const file = `${table}.jsonl.gz.enc`;
    fakeR2.set(`backups/${backupDate}/${file}`, encrypted);
    manifestTables.push({ table, file, rows: rows.length, sha256: plainSha, ciphertext_sha256: cipherSha });
    sourceChecksums.set(table, { count: rows.length, sha: sha(lines.join("\n")) });
    totalRows += rows.length;
  }

  const manifestObj = {
    version: 1,
    date: backupDate,
    created_at: new Date().toISOString(),
    status: "completed",
    migration_count: 14,
    latest_migration_hash: null,
    skipped_tables: ["share_rate_limits", "__drizzle_migrations"],
    total_rows: totalRows,
    tables: manifestTables,
  };
  fakeR2.set(
    `backups/${backupDate}/manifest.json.enc`,
    encBuf(Buffer.from(JSON.stringify(manifestObj), "utf8"), backupKey),
  );

  // 2) Kiểm file trên R2 không đọc được nếu không có khóa (không giải nén được, không lộ email, sai khóa lỗi)
  const usersCipher = fakeR2.get(`backups/${backupDate}/users.jsonl.gz.enc`);
  let gunzipFailed = false;
  try {
    gunzipSync(usersCipher);
  } catch {
    gunzipFailed = true;
  }
  let wrongKeyFailed = false;
  try {
    decryptBackupBuffer(usersCipher, wrongKey);
  } catch {
    wrongKeyFailed = true;
  }
  const leaksPlaintext = usersCipher.toString("utf8").includes("user-a@");
  check(
    gunzipFailed && wrongKeyFailed && !leaksPlaintext,
    "File sao lưu trên R2 (R2_FAKE) được mã hóa AES-256-GCM: không đọc/giải nén được khi thiếu hoặc sai khóa",
    `Kiểm mã hóa thất bại: gunzipFailed=${gunzipFailed}, wrongKeyFailed=${wrongKeyFailed}, leaks=${leaksPlaintext}`,
  );

  // 3) Khôi phục vào một PGlite mới hoàn toàn rồi so khớp số dòng và checksum từng bảng
  const db2 = new PGlite();
  await db2.exec('create schema "noteim"');
  await migrateWith({
    begin: (fn) =>
      db2.transaction(async (tx) =>
        fn({
          q: async (text, params = []) => (await tx.query(text, params)).rows,
          exec: (text) => tx.exec(text),
        }),
      ),
  });

  const restored = await restoreBackupIntoClient({
    date: backupDate,
    key: backupKey,
    readObject: async (k) => {
      const buf = fakeR2.get(k);
      if (!buf) throw new Error(`missing_fake_key:${k}`);
      return buf;
    },
    query: (s, p) => db2.query(s, p),
    allowNonEmpty: false,
  });

  let mismatches = [];
  for (const table of backupTables) {
    const pkRows = (
      await db2.query(
        `select kcu.column_name
         from information_schema.table_constraints tc
         join information_schema.key_column_usage kcu
           on tc.constraint_name = kcu.constraint_name and tc.table_schema = kcu.table_schema
         where tc.table_schema = 'noteim' and tc.table_name = $1 and tc.constraint_type = 'PRIMARY KEY'
         order by kcu.ordinal_position asc`,
        [table],
      )
    ).rows;
    const orderBy = pkRows.length > 0 ? pkRows.map((r) => `"${r.column_name}" asc`).join(", ") : "1";
    const rows2 = (await db2.query(`select * from "noteim"."${table}" order by ${orderBy}`)).rows;
    const sha2 = sha(rows2.map((r) => JSON.stringify(r)).join("\n"));
    const src = sourceChecksums.get(table);
    if (rows2.length !== src.count || sha2 !== src.sha) {
      mismatches.push(`${table}(${rows2.length}/${src.count})`);
    }
  }
  check(
    restored.tablesRestored === backupTables.length &&
      restored.rowsRestored === totalRows &&
      mismatches.length === 0,
    `Khôi phục vào PGlite mới khớp 100% số dòng (${totalRows}) và SHA-256 trên toàn bộ ${backupTables.length} bảng`,
    `Lệch khôi phục: tables=${restored.tablesRestored}/${backupTables.length}, rows=${restored.rowsRestored}/${totalRows}, mismatches=${mismatches.join(",")}`,
  );

  // 4) Kiểm tra từ chối khôi phục khi DB đích đã có dữ liệu (không truyền --i-know-target-is-empty)
  let refusedNonEmpty = false;
  try {
    await restoreBackupIntoClient({
      date: backupDate,
      key: backupKey,
      readObject: async (k) => fakeR2.get(k),
      query: (s, p) => db2.query(s, p),
      allowNonEmpty: false,
    });
  } catch {
    refusedNonEmpty = true;
  }
  check(
    refusedNonEmpty,
    "scripts/backup-restore.mjs từ chối ghi đè khi DB đích đã có dữ liệu (không có cờ --i-know-target-is-empty)",
    "Không chặn khôi phục vào DB đích đang có dữ liệu",
  );
  await db2.close();
}

console.log("== 5o. P1.8 M10: users.intro_completed_at ==");
await db.query('update "noteim"."users" set intro_completed_at = now() where id = $1', [USER_A]);
const introRow = (
  await db.query('select intro_completed_at from "noteim"."users" where id = $1', [USER_A])
).rows[0];
await db.query('update "noteim"."users" set intro_completed_at = null where id = $1', [USER_A]);
check(
  introRow?.intro_completed_at != null,
  "Cột noteim.users.intro_completed_at tồn tại và role noteim_app cập nhật được",
  `Không cập nhật được intro_completed_at: ${JSON.stringify(introRow)}`,
);

/* ---------- 5p. P1.9 B4: Tìm kiếm gom inArray (bỏ N+1) — khớp dữ liệu mẫu & 150 buổi giữ số truy vấn cố định ---------- */
console.log("== 5p. P1.9 B4: Tìm kiếm gom inArray (khớp dữ liệu mẫu + 150 buổi không N+1) ==");
{
  const foldViLocal = (s) =>
    String(s ?? "")
      .toLowerCase()
      .replace(/đ/g, "d")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");

  // 1) So khớp kết quả N+1 cũ vs gom inArray trên bộ dữ liệu mẫu (15 buổi của user seed)
  const seedUser = (await db.query('select id from "noteim"."users" where id <> $1 and id <> $2 limit 1', [USER_A, USER_B])).rows[0];
  const sampleQuery = foldViLocal("lan");

  // Cách cũ (N+1)
  const oldSessRows = (
    await db.query(
      'select id, title from "noteim"."sessions" where user_id = $1 and deleted_at is null order by created_at desc',
      [seedUser.id],
    )
  ).rows;
  const oldMatchedSess = [];
  const oldMatchedSegs = [];
  const oldMatchedTasks = [];
  for (const r of oldSessRows) {
    const det = (await db.query('select executive_summary from "noteim"."session_details" where session_id = $1', [r.id])).rows[0];
    const tks = (await db.query('select id, task, source_quote from "noteim"."action_items" where session_id = $1', [r.id])).rows;
    const sgs = (await db.query('select id, start_sec, text from "noteim"."transcript_segments" where session_id = $1 order by start_sec asc', [r.id])).rows;
    if (foldViLocal(`${r.title} ${det?.executive_summary ?? ""} ${tks.map((t) => t.task).join(" ")}`).includes(sampleQuery)) {
      oldMatchedSess.push(r.id);
    }
    for (const s of sgs) if (foldViLocal(s.text).includes(sampleQuery)) oldMatchedSegs.push({ sid: r.id, id: s.id, start: s.start_sec });
    for (const t of tks) if (foldViLocal(`${t.task} ${t.source_quote ?? ""}`).includes(sampleQuery)) oldMatchedTasks.push(`${r.id}:${t.id}`);
  }
  oldMatchedSegs.sort((a, b) => a.start - b.start);

  // Cách mới (gom 5 câu SELECT)
  const runBatchedSearch = async (userId, qStr) => {
    let queryCount = 0;
    const countQuery = async (sqlText, params) => {
      queryCount += 1;
      return db.query(sqlText, params);
    };
    const t0 = Date.now();
    const sRows = (
      await countQuery(
        'select id, title from "noteim"."sessions" where user_id = $1 and deleted_at is null order by created_at desc limit 301',
        [userId],
      )
    ).rows;
    let hasMore = sRows.length > 300;
    const cappedRows = hasMore ? sRows.slice(0, 300) : sRows;
    const ids = cappedRows.map((r) => r.id);
    const [dRes, tRes, segRes, vRes] = await Promise.all([
      countQuery('select session_id, executive_summary from "noteim"."session_details" where session_id = any($1)', [ids]),
      countQuery('select session_id, id, task, source_quote from "noteim"."action_items" where session_id = any($1)', [ids]),
      countQuery('select session_id, id, start_sec, text from "noteim"."transcript_segments" where session_id = any($1) order by start_sec asc', [ids]),
      countQuery('select session_id from "noteim"."summary_versions" where session_id = any($1)', [ids]),
    ]);
    void vRes;
    const detBy = new Map(dRes.rows.map((d) => [d.session_id, d]));
    const tksBy = new Map();
    for (const t of tRes.rows) {
      const a = tksBy.get(t.session_id) ?? [];
      a.push(t);
      tksBy.set(t.session_id, a);
    }
    const segsBy = new Map();
    for (const s of segRes.rows) {
      const a = segsBy.get(s.session_id) ?? [];
      a.push(s);
      segsBy.set(s.session_id, a);
    }
    let mSess = [];
    let mSegs = [];
    let mTasks = [];
    for (const r of cappedRows) {
      const det = detBy.get(r.id);
      const tks = tksBy.get(r.id) ?? [];
      const sgs = segsBy.get(r.id) ?? [];
      if (foldViLocal(`${r.title} ${det?.executive_summary ?? ""} ${tks.map((t) => t.task).join(" ")}`).includes(qStr)) {
        mSess.push(r.id);
      }
      for (const s of sgs) if (foldViLocal(s.text).includes(qStr)) mSegs.push({ sid: r.id, id: s.id, start: s.start_sec });
      for (const t of tks) if (foldViLocal(`${t.task} ${t.source_quote ?? ""}`).includes(qStr)) mTasks.push(`${r.id}:${t.id}`);
    }
    mSegs.sort((a, b) => a.start - b.start);
    if (mSess.length > 50) { mSess = mSess.slice(0, 50); hasMore = true; }
    if (mSegs.length > 200) { mSegs = mSegs.slice(0, 200); hasMore = true; }
    if (mTasks.length > 100) { mTasks = mTasks.slice(0, 100); hasMore = true; }
    return { mSess, mSegs, mTasks, hasMore, queryCount, ms: Date.now() - t0 };
  };

  const sampleNew = await runBatchedSearch(seedUser.id, sampleQuery);
  check(
    JSON.stringify(sampleNew.mSess) === JSON.stringify(oldMatchedSess) &&
      JSON.stringify(sampleNew.mSegs) === JSON.stringify(oldMatchedSegs) &&
      JSON.stringify(sampleNew.mTasks) === JSON.stringify(oldMatchedTasks),
    `Tìm kiếm gom trả kết quả và thứ tự khớp 100% cách cũ trên 15 buổi mẫu (${sampleNew.mSess.length} buổi, ${sampleNew.mSegs.length} đoạn, ${sampleNew.mTasks.length} việc)`,
    "Kết quả tìm kiếm gom lệch với cách cũ trên dữ liệu mẫu",
  );

  // 2) Chèn 150 buổi cho USER_A rồi kiểm số truy vấn DB không tăng theo số buổi (cố định 5 SELECT), nhanh và cắt đúng trần
  const bulkIds = [];
  for (let i = 0; i < 150; i += 1) {
    const sid = `p19-bulk-${String(i).padStart(3, "0")}`;
    bulkIds.push(sid);
    await db.query(
      `insert into "noteim"."sessions" (id, user_id, owner_user_id, title, template_id, status, duration_sec, created_at)
       values ($1, $2, $2, $3, 'meeting', 'ready', 60, now() - ($4::int * interval '1 minute'))`,
      [sid, USER_A, `Buổi khảo sát chung cư ${i}`, i],
    );
    await db.query(
      `insert into "noteim"."transcript_segments" (id, session_id, speaker_id, start_sec, end_sec, text)
       values ($1, $2, 'spk-1', 10, 20, 'Trao đổi về chung cư và hợp đồng'),
              ($3, $2, 'spk-1', 20, 30, 'Chốt tiến độ chung cư trong tuần')`,
      [`${sid}-s1`, sid, `${sid}-s2`],
    );
    await db.query(
      `insert into "noteim"."action_items" (id, session_id, task)
       values ('t1', $1, 'Gửi hồ sơ chung cư cho khách')`,
      [sid],
    );
  }

  const bulkRes = await runBatchedSearch(USER_A, foldViLocal("chung cư"));
  await db.query('delete from "noteim"."sessions" where id = any($1)', [bulkIds]);
  check(
    bulkRes.queryCount === 5 &&
      bulkRes.mSess.length === 50 &&
      bulkRes.mSegs.length === 200 &&
      bulkRes.mTasks.length === 100 &&
      bulkRes.hasMore === true &&
      bulkRes.ms < 1500,
    `Tìm kiếm 150 buổi chạy cố định ${bulkRes.queryCount} truy vấn SELECT (không N+1), thời gian ${bulkRes.ms}ms, cắt đúng trần 50/200/100 + has_more=true`,
    `Thất bại tìm kiếm 150 buổi: ${JSON.stringify({ q: bulkRes.queryCount, s: bulkRes.mSess.length, seg: bulkRes.mSegs.length, t: bulkRes.mTasks.length, more: bulkRes.hasMore, ms: bulkRes.ms })}`,
  );
}

/* ---------- 5q. P1.9 M5: push_subscriptions (CRUD + unique endpoint + cascade xóa user) ---------- */
console.log("== 5q. P1.9 M5: push_subscriptions (CRUD + unique endpoint + cascade) ==");
{
  const pushUser = "00000000-0000-4000-8000-000000000099";
  await db.query(
    `insert into "noteim"."users" (id, email, display_name)
     values ($1, 'push-test@noteim.test', 'Push Test')
     on conflict (id) do nothing`,
    [pushUser],
  );
  const ep = "https://fcm.googleapis.com/fcm/send/db-test-ep-1";
  const ins = (
    await db.query(
      `insert into "noteim"."push_subscriptions" (user_id, endpoint, p256dh, auth, user_agent)
       values ($1, $2, 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQ', 'tBHItJI5svbpez7KI4CCXg', 'Playwright/1.0')
       returning id, failure_count`,
      [pushUser, ep],
    )
  ).rows[0];

  let dupRejected = false;
  try {
    await db.query(
      `insert into "noteim"."push_subscriptions" (user_id, endpoint, p256dh, auth)
       values ($1, $2, 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQ', 'tBHItJI5svbpez7KI4CCXg')`,
      [USER_A, ep],
    );
  } catch {
    dupRejected = true;
  }

  await db.query(
    `update "noteim"."push_subscriptions" set failure_count = failure_count + 1, last_success_at = now() where id = $1`,
    [ins.id],
  );
  const updated = (
    await db.query(`select failure_count from "noteim"."push_subscriptions" where id = $1`, [ins.id])
  ).rows[0];

  await db.query(`delete from "noteim"."users" where id = $1`, [pushUser]);
  const afterCascade = (
    await db.query(`select count(*)::int as n from "noteim"."push_subscriptions" where user_id = $1`, [pushUser])
  ).rows[0].n;

  check(
    Boolean(ins?.id) && ins.failure_count === 0 && dupRejected && updated?.failure_count === 1 && afterCascade === 0,
    "Role noteim_app thực hiện đủ CRUD, ràng buộc endpoint duy nhất và cascade xóa tài khoản trên noteim.push_subscriptions",
    `Lỗi kiểm push_subscriptions: ${JSON.stringify({ ins, dupRejected, updated, afterCascade })}`,
  );
}

/* ---------- 5r. P1.12 MCP: mcp_clients, mcp_auth_codes, mcp_tokens (CRUD + cascade xóa user) ---------- */
console.log("== 5r. P1.12 MCP: mcp_clients, mcp_auth_codes, mcp_tokens (CRUD + cascade) ==");
{
  const mcpUser = "00000000-0000-4000-8000-000000000098";
  const mcpClientId = "mcp-dbtest-client-1";
  const familyId = "00000000-0000-4000-8000-000000000198";
  await db.query(
    `insert into "noteim"."users" (id, email, display_name)
     values ($1, 'mcp-test@noteim.test', 'MCP Test')
     on conflict (id) do nothing`,
    [mcpUser],
  );
  await db.query(
    `insert into "noteim"."mcp_clients" (client_id, client_name, redirect_uris)
     values ($1, 'Claude Test Client', '["https://claude.ai/api/mcp/auth_callback"]'::jsonb)`,
    [mcpClientId],
  );
  const redirectUrisType = (
    await db.query(
      `select jsonb_typeof(redirect_uris) as t from "noteim"."mcp_clients" where client_id = $1`,
      [mcpClientId],
    )
  ).rows[0]?.t;
  await db.query(
    `insert into "noteim"."mcp_auth_codes" (code_hash, client_id, user_id, code_challenge, redirect_uri, scope, expires_at)
     values ('codehash-test-1', $1, $2, 'challenge-abc', 'https://claude.ai/api/mcp/auth_callback', 'notes:read', now() + interval '10 minutes')`,
    [mcpClientId, mcpUser],
  );
  const tokIns = (
    await db.query(
      `insert into "noteim"."mcp_tokens" (access_token_hash, refresh_token_hash, family_id, client_id, user_id, scope, expires_at, refresh_expires_at)
       values ('acchash-test-1', 'refhash-test-1', $1, $2, $3, 'notes:read', now() + interval '1 hour', now() + interval '60 days')
       returning id`,
      [familyId, mcpClientId, mcpUser],
    )
  ).rows[0];

  await db.query(`update "noteim"."mcp_tokens" set last_used_at = now() where id = $1`, [tokIns.id]);

  // Kiểm token hết hạn (expires_at < now()) KHÔNG khớp truy vấn xác thực token còn hiệu lực
  await db.query(
    `insert into "noteim"."mcp_tokens" (access_token_hash, refresh_token_hash, family_id, client_id, user_id, scope, expires_at, refresh_expires_at)
     values ('acchash-expired-1', 'refhash-expired-1', $1, $2, $3, 'notes:read', now() - interval '5 minutes', now() + interval '60 days')`,
    [familyId, mcpClientId, mcpUser],
  );
  const expiredActiveCount = (
    await db.query(
      `select count(*)::int as n from "noteim"."mcp_tokens"
       where access_token_hash = 'acchash-expired-1'
         and revoked_at is null and rotated_at is null and expires_at > now()`,
    )
  ).rows[0].n;

  // Kiểm truy vấn dọn dẹp cron: xóa code hết hạn > 1 ngày và client mồ côi > 7 ngày
  const staleClientId = "mcp-dbtest-stale-client";
  await db.query(
    `insert into "noteim"."mcp_clients" (client_id, client_name, redirect_uris, created_at)
     values ($1, 'Stale Client', '["https://claude.ai/api/mcp/auth_callback"]'::jsonb, now() - interval '8 days')`,
    [staleClientId],
  );
  await db.query(
    `insert into "noteim"."mcp_auth_codes" (code_hash, client_id, user_id, code_challenge, redirect_uri, scope, expires_at)
     values ('codehash-stale-1', $1, $2, 'challenge-stale', 'https://claude.ai/api/mcp/auth_callback', 'notes:read', now() - interval '2 days')`,
    [mcpClientId, mcpUser],
  );
  const prunedCodes = (
    await db.query(
      `delete from "noteim"."mcp_auth_codes" where expires_at < now() - interval '1 day' returning code_hash`,
    )
  ).rows.length;
  const prunedClients = (
    await db.query(
      `delete from "noteim"."mcp_clients" c
       where c.created_at < now() - interval '7 days'
         and not exists (select 1 from "noteim"."mcp_tokens" t where t.client_id = c.client_id)
         and not exists (select 1 from "noteim"."mcp_auth_codes" a where a.client_id = c.client_id)
       returning c.client_id`,
    )
  ).rows.length;

  // Xóa user phải tự động dọn sạch mcp_auth_codes và mcp_tokens (ON DELETE CASCADE), rồi xóa client mồ côi gắn với user đó
  const userClientRows = (
    await db.query(
      `select distinct client_id from "noteim"."mcp_tokens" where user_id = $1
       union
       select distinct client_id from "noteim"."mcp_auth_codes" where user_id = $1`,
      [mcpUser],
    )
  ).rows.map((r) => r.client_id);
  await db.query(`delete from "noteim"."users" where id = $1`, [mcpUser]);
  if (userClientRows.length > 0) {
    await db.query(
      `delete from "noteim"."mcp_clients" c
       where c.client_id = any($1)
         and not exists (select 1 from "noteim"."mcp_tokens" t where t.client_id = c.client_id)
         and not exists (select 1 from "noteim"."mcp_auth_codes" a where a.client_id = c.client_id)`,
      [userClientRows],
    );
  }
  const codesLeft = (
    await db.query(`select count(*)::int as n from "noteim"."mcp_auth_codes" where user_id = $1`, [mcpUser])
  ).rows[0].n;
  const tokensLeft = (
    await db.query(`select count(*)::int as n from "noteim"."mcp_tokens" where user_id = $1`, [mcpUser])
  ).rows[0].n;
  const clientsLeft = (
    await db.query(`select count(*)::int as n from "noteim"."mcp_clients" where client_id = $1`, [mcpClientId])
  ).rows[0].n;

  check(
    Boolean(tokIns?.id) &&
      redirectUrisType === "array" &&
      expiredActiveCount === 0 &&
      prunedCodes === 1 &&
      prunedClients === 1 &&
      codesLeft === 0 &&
      tokensLeft === 0 &&
      clientsLeft === 0,
    "Role noteim_app thực hiện đủ CRUD (jsonb_typeof(redirect_uris)='array'), loại token hết hạn, dọn code/client quá hạn và xóa sạch cả 3 bảng MCP khi xóa tài khoản",
    `Lỗi kiểm MCP tables: ${JSON.stringify({ tokIns, redirectUrisType, expiredActiveCount, prunedCodes, prunedClients, codesLeft, tokensLeft, clientsLeft })}`,
  );
}

/* ---------- 5s. P1.7a: Gói bác sĩ (doctor_beta_enabled, doctor_prefs, is_health_data) ---------- */
console.log("== 5s. P1.7a: Gói bác sĩ (beta_allowlist.doctor_beta_enabled, users.doctor_prefs, sessions.is_health_data) ==");
{
  await db.query(
    `insert into "noteim"."beta_allowlist" (email, note, added_by, doctor_beta_enabled)
     values ($1, 'Bác sĩ thử nghiệm', 'admin@test.local', true)
     on conflict (email) do update set doctor_beta_enabled = excluded.doctor_beta_enabled`,
    ["doctor-beta@test.local"],
  );
  const docBetaRow = (
    await db.query('select doctor_beta_enabled from "noteim"."beta_allowlist" where email = $1', ["doctor-beta@test.local"])
  ).rows[0];
  await db.query('delete from "noteim"."beta_allowlist" where email = $1', ["doctor-beta@test.local"]);

  const prefsJson = JSON.stringify({
    enabled: true,
    default_retention_days: 7,
    custom_terms: ["Augmentin", "Paracetamol"],
    doctor_display_name: "BS. Minh",
  });
  await db.query('update "noteim"."users" set doctor_prefs = $1::jsonb where id = $2', [prefsJson, USER_A]);
  const userPrefsRow = (
    await db.query('select doctor_prefs from "noteim"."users" where id = $1', [USER_A])
  ).rows[0];
  await db.query('update "noteim"."users" set doctor_prefs = null where id = $1', [USER_A]);

  await db.query(
    `insert into "noteim"."sessions" (
       id, user_id, owner_user_id, title, template_id, status, duration_sec, created_at, is_health_data
     ) values
       ('p17a-clinical', $1, $1, 'Buổi khám lúc 09:30', 'doctor_visit', 'ready', 120, now(), true),
       ('p17a-normal', $1, $1, 'Họp nhóm sáng', 'meeting', 'ready', 120, now(), false)`,
    [USER_A],
  );
  const mcpVisible = (
    await db.query(
      `select id from "noteim"."sessions"
       where user_id = $1 and deleted_at is null and is_sample = false and is_health_data = false
         and id in ('p17a-clinical', 'p17a-normal')`,
      [USER_A],
    )
  ).rows.map((r) => r.id);
  await db.query('delete from "noteim"."sessions" where id in ($1, $2)', ["p17a-clinical", "p17a-normal"]);

  check(
    docBetaRow?.doctor_beta_enabled === true &&
      userPrefsRow?.doctor_prefs?.enabled === true &&
      userPrefsRow?.doctor_prefs?.default_retention_days === 7 &&
      Array.isArray(userPrefsRow?.doctor_prefs?.custom_terms) &&
      userPrefsRow?.doctor_prefs?.custom_terms.length === 2 &&
      mcpVisible.length === 1 &&
      mcpVisible[0] === "p17a-normal",
    "Role noteim_app CRUD đủ doctor_beta_enabled, users.doctor_prefs và lọc sessions.is_health_data = false (loại buổi khám khỏi MCP)",
    `Lỗi kiểm P1.7a: ${JSON.stringify({ docBetaRow, userPrefsRow, mcpVisible })}`,
  );
}

/* ---------- 5t. P1.7b: Gói luật sư (lawyer_beta_enabled, lawyer_mcp_enabled, lawyer_prefs, is_privileged, mcp_allowed) ---------- */
console.log("== 5t. P1.7b: Gói luật sư (beta_allowlist.lawyer_*, users.lawyer_prefs, sessions.is_privileged/mcp_allowed) ==");
{
  await db.query(
    `insert into "noteim"."beta_allowlist" (email, note, added_by, lawyer_beta_enabled, lawyer_mcp_enabled)
     values ($1, 'Luật sư thử nghiệm', 'admin@test.local', true, true)
     on conflict (email) do update set lawyer_beta_enabled = excluded.lawyer_beta_enabled, lawyer_mcp_enabled = excluded.lawyer_mcp_enabled`,
    ["lawyer-beta@test.local"],
  );
  const lawyerBetaRow = (
    await db.query(
      'select lawyer_beta_enabled, lawyer_mcp_enabled from "noteim"."beta_allowlist" where email = $1',
      ["lawyer-beta@test.local"],
    )
  ).rows[0];
  await db.query('delete from "noteim"."beta_allowlist" where email = $1', ["lawyer-beta@test.local"]);

  const legalPrefsJson = JSON.stringify({
    enabled: true,
    default_retention_days: 7,
    custom_terms: ["thời hiệu", "Trung tâm Phát triển Quỹ đất"],
    lawyer_display_name: "LS. Lê Hoàng",
  });
  await db.query('update "noteim"."users" set lawyer_prefs = $1::jsonb where id = $2', [legalPrefsJson, USER_A]);
  const lawyerPrefsRow = (
    await db.query('select lawyer_prefs from "noteim"."users" where id = $1', [USER_A])
  ).rows[0];
  await db.query('update "noteim"."users" set lawyer_prefs = null where id = $1', [USER_A]);

  // Buổi luật sư ẩn khỏi MCP khi chưa bật công tắc; bật mcp_allowed thì xuất hiện lại trong truy vấn lọc.
  // Buổi khám bệnh (is_health_data = true) vẫn ẩn bất kể mcp_allowed.
  await db.query(
    `insert into "noteim"."sessions" (
       id, user_id, owner_user_id, title, template_id, status, duration_sec, created_at, is_privileged, mcp_allowed
     ) values
       ('p17b-lawyer-off', $1, $1, 'Buổi làm việc lúc 10:00', 'meeting', 'ready', 120, now(), true, false),
       ('p17b-lawyer-on', $1, $1, 'Buổi làm việc lúc 11:00', 'meeting', 'ready', 120, now(), true, true),
       ('p17b-normal', $1, $1, 'Họp nhóm chiều', 'meeting', 'ready', 120, now(), false, false)`,
    [USER_A],
  );
  const mcpBaseVisible = (
    await db.query(
      `select id from "noteim"."sessions"
       where user_id = $1 and deleted_at is null and is_sample = false and is_health_data = false and is_privileged = false
         and id in ('p17b-lawyer-off', 'p17b-lawyer-on', 'p17b-normal')`,
      [USER_A],
    )
  ).rows.map((r) => r.id);
  const mcpAllowedVisible = (
    await db.query(
      `select id from "noteim"."sessions"
       where user_id = $1 and deleted_at is null and is_sample = false and is_health_data = false
         and (is_privileged = false or mcp_allowed = true)
         and id in ('p17b-lawyer-off', 'p17b-lawyer-on', 'p17b-normal')`,
      [USER_A],
    )
  ).rows.map((r) => r.id);
  const mcpAllowedVisibleWithHealth = (
    await db.query(
      `select id from "noteim"."sessions"
       where user_id = $1 and deleted_at is null and is_sample = false and is_health_data = false
         and (is_privileged = false or mcp_allowed = true)
         and id in ('p17b-lawyer-on', 'p17a-clinical')`,
      [USER_A],
    )
  ).rows.map((r) => r.id);
  await db.query(
    'delete from "noteim"."sessions" where id in ($1, $2, $3)',
    ["p17b-lawyer-off", "p17b-lawyer-on", "p17b-normal"],
  );

  check(
    lawyerBetaRow?.lawyer_beta_enabled === true &&
      lawyerBetaRow?.lawyer_mcp_enabled === true &&
      lawyerPrefsRow?.lawyer_prefs?.enabled === true &&
      lawyerPrefsRow?.lawyer_prefs?.default_retention_days === 7 &&
      Array.isArray(lawyerPrefsRow?.lawyer_prefs?.custom_terms) &&
      lawyerPrefsRow?.lawyer_prefs?.custom_terms.length === 2 &&
      mcpBaseVisible.length === 1 &&
      mcpBaseVisible[0] === "p17b-normal" &&
      mcpAllowedVisible.length === 2 &&
      mcpAllowedVisible.includes("p17b-lawyer-on") &&
      mcpAllowedVisible.includes("p17b-normal") &&
      mcpAllowedVisibleWithHealth.length === 1 &&
      mcpAllowedVisibleWithHealth[0] === "p17b-lawyer-on",
    "Role noteim_app CRUD đủ lawyer_beta_enabled/lawyer_mcp_enabled, users.lawyer_prefs, sessions.is_privileged/mcp_allowed (buổi luật sư ẩn khỏi MCP đến khi bật công tắc, buổi khám vẫn ẩn)",
    `Lỗi kiểm P1.7b: ${JSON.stringify({ lawyerBetaRow, lawyerPrefsRow, mcpBaseVisible, mcpAllowedVisible, mcpAllowedVisibleWithHealth })}`,
  );
}


/* ---------- 5u. P3-01: Gói KTS (kts_beta_enabled, users.kts_prefs, sessions.sensitivity + backfill + lọc MCP qua cột) ---------- */
console.log("== 5u. P3-01: Gói KTS (beta_allowlist.kts_beta_enabled, users.kts_prefs, sessions.sensitivity) ==");
{
  await db.query(
    `insert into "noteim"."beta_allowlist" (email, note, added_by, kts_beta_enabled)
     values ($1, 'Studio KTS thử nghiệm', 'admin@test.local', true)
     on conflict (email) do update set kts_beta_enabled = excluded.kts_beta_enabled`,
    ["kts-beta@test.local"],
  );
  const ktsBetaRow = (
    await db.query(
      'select kts_beta_enabled from "noteim"."beta_allowlist" where email = $1',
      ["kts-beta@test.local"],
    )
  ).rows[0];
  await db.query('delete from "noteim"."beta_allowlist" where email = $1', ["kts-beta@test.local"]);

  const ktsPrefsJson = JSON.stringify({
    enabled: true,
    default_retention_days: 14,
    custom_terms: ["sàn vinyl giả gỗ", "Gỗ MDF"],
  });
  await db.query('update "noteim"."users" set kts_prefs = $1::jsonb where id = $2', [ktsPrefsJson, USER_A]);
  const ktsPrefsRow = (await db.query('select kts_prefs from "noteim"."users" where id = $1', [USER_A])).rows[0];
  await db.query('update "noteim"."users" set kts_prefs = null where id = $1', [USER_A]);

  // Backfill 0019: mô phỏng dữ liệu CŨ (cột sensitivity còn 'normal' nhưng 2 cờ cũ đã bật)
  // rồi chạy lại đúng 2 câu UPDATE của migration 0019 — medical phải thắng privileged.
  await db.query(
    `insert into "noteim"."sessions" (
       id, user_id, owner_user_id, title, template_id, status, duration_sec, created_at,
       sensitivity, is_health_data, is_privileged
     ) values
       ('p301-old-medical',  $1, $1, 'Buổi khám lúc 09:00', 'meeting', 'ready', 120, now(), 'normal', true,  false),
       ('p301-old-privileged', $1, $1, 'Buổi làm việc lúc 10:00', 'meeting', 'ready', 120, now(), 'normal', false, true),
       ('p301-old-both',     $1, $1, 'Buổi cũ hai cờ', 'meeting', 'ready', 120, now(), 'normal', true,  true),
       ('p301-old-normal',   $1, $1, 'Họp nhóm chiều', 'meeting', 'ready', 120, now(), 'normal', false, false)`,
    [USER_A],
  );
  await db.query(`update "noteim"."sessions" set sensitivity = 'medical' where is_health_data = true`);
  await db.query(
    `update "noteim"."sessions" set sensitivity = 'privileged' where is_health_data <> true and is_privileged = true`,
  );
  const backfillRows = (
    await db.query(
      `select id, sensitivity from "noteim"."sessions"
       where id in ('p301-old-medical', 'p301-old-privileged', 'p301-old-both', 'p301-old-normal') order by id`,
    )
  ).rows;
  const backfillMap = Object.fromEntries(backfillRows.map((r) => [r.id, r.sensitivity]));

  // Buổi client (Gói KTS) ẨN khỏi MCP qua cột sensitivity dù 2 cờ cũ đều false;
  // privileged vẫn hiện khi bật công tắc (không nằm trong SENSITIVITY_MCP_HIDDEN_LEVELS).
  await db.query(
    `insert into "noteim"."sessions" (
       id, user_id, owner_user_id, title, template_id, status, duration_sec, created_at,
       sensitivity, is_health_data, is_privileged, mcp_allowed
     ) values
       ('p301-client',       $1, $1, 'Buổi làm việc lúc 14:00', 'meeting', 'ready', 120, now(), 'client',     false, false, false),
       ('p301-medical-new',  $1, $1, 'Buổi khám lúc 15:00', 'meeting', 'ready', 120, now(), 'medical',    false, false, false),
       ('p301-lawyer-on',    $1, $1, 'Buổi làm việc lúc 16:00', 'meeting', 'ready', 120, now(), 'privileged', false, true,  true),
       ('p301-normal-new',   $1, $1, 'Họp nhóm tối', 'meeting', 'ready', 120, now(), 'normal',     false, false, false)`,
    [USER_A],
  );
  const mcpVisible = (
    await db.query(
      `select id from "noteim"."sessions"
       where user_id = $1 and deleted_at is null and is_sample = false and is_health_data = false
         and (is_privileged = false or mcp_allowed = true)
         and sensitivity not in ('medical', 'client')
         and id in ('p301-client', 'p301-medical-new', 'p301-lawyer-on', 'p301-normal-new')`,
      [USER_A],
    )
  ).rows.map((r) => r.id);
  await db.query(
    'delete from "noteim"."sessions" where id in ($1, $2, $3, $4, $5, $6, $7, $8)',
    [
      "p301-old-medical",
      "p301-old-privileged",
      "p301-old-both",
      "p301-old-normal",
      "p301-client",
      "p301-medical-new",
      "p301-lawyer-on",
      "p301-normal-new",
    ],
  );

  check(
    ktsBetaRow?.kts_beta_enabled === true &&
      ktsPrefsRow?.kts_prefs?.enabled === true &&
      ktsPrefsRow?.kts_prefs?.default_retention_days === 14 &&
      Array.isArray(ktsPrefsRow?.kts_prefs?.custom_terms) &&
      ktsPrefsRow?.kts_prefs?.custom_terms.length === 2 &&
      backfillMap["p301-old-medical"] === "medical" &&
      backfillMap["p301-old-privileged"] === "privileged" &&
      backfillMap["p301-old-both"] === "medical" &&
      backfillMap["p301-old-normal"] === "normal" &&
      mcpVisible.length === 2 &&
      mcpVisible.includes("p301-lawyer-on") &&
      mcpVisible.includes("p301-normal-new"),
    "Role noteim_app CRUD đủ kts_beta_enabled/users.kts_prefs/sessions.sensitivity; backfill 0019 đúng (medical thắng privileged); buổi client ẩn khỏi MCP qua cột dù 2 cờ cũ false",
    `Lỗi kiểm P3-01: ${JSON.stringify({ ktsBetaRow, ktsPrefsRow, backfillMap, mcpVisible })}`,
  );
}

console.log("== 5v. P2-01: Gói sinh viên (beta_allowlist.student_beta_enabled, users.student_prefs) ==");
{
  // Cột mới tồn tại với mặc định đúng (0020: ADD COLUMN có DEFAULT, không đổi dòng cũ)
  const colInfo = (
    await db.query(
      `select column_name, data_type, is_nullable, column_default
         from information_schema.columns
        where table_schema = 'noteim'
          and ((table_name = 'beta_allowlist' and column_name = 'student_beta_enabled')
            or (table_name = 'users' and column_name = 'student_prefs'))`,
    )
  ).rows;
  const betaCol = colInfo.find((r) => r.column_name === "student_beta_enabled");
  const prefsCol = colInfo.find((r) => r.column_name === "student_prefs");

  // CRUD đủ qua role noteim_app
  await db.query(
    `insert into "noteim"."beta_allowlist" (email, note, added_by, student_beta_enabled)
     values ($1, 'Sinh viên thử nghiệm', 'admin@test.local', true)
     on conflict (email) do update set student_beta_enabled = excluded.student_beta_enabled`,
    ["student-beta@test.local"],
  );
  const studentBetaRow = (
    await db.query('select student_beta_enabled from "noteim"."beta_allowlist" where email = $1', [
      "student-beta@test.local",
    ])
  ).rows[0];
  await db.query('delete from "noteim"."beta_allowlist" where email = $1', ["student-beta@test.local"]);

  const studentPrefsJson = JSON.stringify({
    enabled: true,
    consent_at: "2026-12-14T02:00:00.000Z",
    custom_terms: ["third normal form", "điểm hòa vốn"],
  });
  await db.query('update "noteim"."users" set student_prefs = $1::jsonb where id = $2', [studentPrefsJson, USER_A]);
  const studentPrefsRow = (await db.query('select student_prefs from "noteim"."users" where id = $1', [USER_A])).rows[0];

  // Người dùng cũ không student_prefs → vẫn đọc được, giá trị null (không đổi dòng nào)
  const oldUsersWithoutPrefs = (
    await db.query('select count(*)::int as n from "noteim"."users" where student_prefs is null')
  ).rows[0].n;

  await db.query('update "noteim"."users" set student_prefs = null where id = $1', [USER_A]);

  check(
    betaCol?.data_type === "boolean" &&
      betaCol?.is_nullable === "NO" &&
      String(betaCol?.column_default ?? "").includes("false") &&
      prefsCol?.data_type === "jsonb" &&
      prefsCol?.is_nullable === "YES" &&
      studentBetaRow?.student_beta_enabled === true &&
      studentPrefsRow?.student_prefs?.enabled === true &&
      studentPrefsRow?.student_prefs?.consent_at === "2026-12-14T02:00:00.000Z" &&
      Array.isArray(studentPrefsRow?.student_prefs?.custom_terms) &&
      studentPrefsRow?.student_prefs?.custom_terms.length === 2 &&
      oldUsersWithoutPrefs > 0,
    "Role noteim_app CRUD đủ student_beta_enabled/student_prefs; cột 0020 đúng kiểu và mặc định (boolean NOT NULL DEFAULT false, jsonb null); người dùng cũ không đổi dòng nào",
    `Lỗi kiểm P2-01: ${JSON.stringify({ betaCol, prefsCol, studentBetaRow, studentPrefsRow, oldUsersWithoutPrefs })}`,
  );
}

// Dọn dữ liệu A/B để phần đếm ở trên không lệch phần lặp lại sau này
await db.query('delete from "noteim"."sessions" where user_id = any($1)', [[USER_A, USER_B]]);
await db.query('delete from "noteim"."workspace_members" where user_id = any($1)', [[USER_A, USER_B]]);
await db.query('delete from "noteim"."workspaces" where owner_user_id = any($1)', [[USER_A, USER_B]]);
await db.query('delete from "noteim"."contacts" where user_id = any($1)', [[USER_A, USER_B]]);
await db.query('delete from "noteim"."users" where id = any($1)', [[USER_A, USER_B]]);

/* ---------- Kết luận ---------- */

if (failures > 0) {
  console.error(`\npnpm db:test THẤT BẠI: ${failures} kiểm tra không đạt.`);
  process.exit(1);
}
console.log(
  "\npnpm db:test đạt: migration bằng scripts/db-migrate.mjs (không CREATE SCHEMA, role noteim_app giới hạn) + migrate idempotent + seed hai lần + không trùng + trigger hoạt động + bảng/cột C1-03b + ASR C1-05 + P0-0.1..0.4 + P1.0 + P1.1 + P1.2 + P1.3 Phần A (dọn thùng rác 30 ngày) + P1.8 M8 (sao lưu mã hóa & khôi phục) + tách dữ liệu A/B + P3-01 (sensitivity + Gói KTS) + P2-01 (student_beta_enabled + student_prefs).",
);
process.exit(0);

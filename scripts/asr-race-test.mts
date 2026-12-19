/**
 * Bộ kiểm chạy trùng ASR (việc 2 sau PR #132) — đưa bộ kiểm đã chạy ngoài
 * repo (Postgres thật, driveProcess thật, Soniox giả ở tầng fetch) vào đây.
 *
 * Tự dựng Postgres thật bằng gói `embedded-postgres`, chạy
 * `scripts/db-migrate.mjs` (qua `migrateWith`), rồi chạy các kịch bản CÓ KẾT
 * QUẢ ĐÚNG/SAI RÕ RÀNG — sai một kịch bản thì tiến trình thoát mã != 0.
 *
 * Chạy: `corepack pnpm test:asr-race` (npx tsx scripts/asr-race-test.mts).
 *
 * Kịch bản:
 *  1. Hai lời gọi driveProcess đồng thời khi Soniox start treo 4 giây rồi trả
 *     504 → Soniox start chỉ được gọi 1 lần (giữ chỗ chặn lời gọi thứ hai).
 *  2. Lời gọi chậm lỗi muộn sau khi lời gọi mới đã xong → trạng thái vẫn
 *     done/ready (điều kiện asr_attempts chặn ghi đè).
 *  3. Luồng thường với Soniox trả "processing" hai lần → tới done, không kẹt
 *     giữ chỗ (asr_updated_at nhả sau mỗi lần hỏi).
 *  4. retryPipeline sau lỗi → lần gọi kế chạy ngay (nhả chỗ khi quay lại).
 *  5. Buổi kẹt ở transcribing quá 11 phút → cron vớt được (đẩy một bước).
 *  6. Năm lời gọi đồng thời ở transcribing → chỉ hỏi Soniox 1 lần, lời chép
 *     không bị nhân đôi.
 *  7. Giữ chỗ còn hiệu lực (asr_updated_at mới 5 giây) → không chạy trùng,
 *     trả processing, không hỏi Soniox.
 *  8. Tóm tắt lại (stage summarizing, resummarize_pending) → chạy ngay, giữ
 *     nguyên bản chữ trong transcript_segments.
 *  9. Lời chép quá ít (việc 6) → KHÔNG gọi Gemini, buổi ready với tóm tắt
 *     rỗng (không bịa nội dung).
 * 10. Kết nối chết: proxy TCP nuốt gói giữa app và Postgres — với cấu hình
 *     `clientOptions()` hiện tại truy vấn báo lỗi trong ≤ 25 giây và truy
 *     vấn kế tiếp chạy được.
 *
 * Soniox giả ở tầng fetch: mọi lệnh https://api.soniox.com/v1/* bị chặn, đếm
 * số lần gọi từng bước (start/status/transcript/cleanup) để khẳng định "chỉ
 * gọi 1 lần" đo được bằng số, không phải cảm tính. Gemini dùng GEMINI_FAKE=1
 * (tóm tắt giả, không gọi mạng), R2 dùng R2_FAKE=1 (kho giả bộ nhớ).
 */

import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, connect, type Socket } from "node:net";
import postgres from "postgres";
import EmbeddedPostgres from "embedded-postgres";
import { eq, sql } from "drizzle-orm";

/* ---------- Kịch bản lỗi khi khẳng định sai ---------- */

let failed = 0;
let passed = 0;

function must(condition: boolean, message: string): void {
  if (!condition) throw new Error(`KHÔNG ĐẠT: ${message}`);
  console.log(`    [đạt] ${message}`);
}

async function kichBan(ten: string, fn: () => Promise<void>): Promise<void> {
  console.log(`\n== ${ten} ==`);
  const t0 = Date.now();
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${ten} (${Date.now() - t0} ms)`);
  } catch (error) {
    failed += 1;
    console.error(`  ✗ ${ten} (${Date.now() - t0} ms)`);
    console.error(error instanceof Error ? error.stack : error);
  }
}

/* ---------- Dựng Postgres thật + migration ---------- */

const PG_PORT = 54329;
const dataDir = mkdtempSync(join(tmpdir(), "noteim-asr-race-"));
console.log(`[asr-race] dựng Postgres thật (embedded) tại ${dataDir}, port ${PG_PORT}`);

const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: "postgres",
  password: "postgres",
  port: PG_PORT,
  authMethod: "password",
  persistent: false,
  onLog: () => {},
  onError: (m) => console.error(String(m)),
});

const DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${PG_PORT}/noteim`;

/* ---------- Chuẩn bị schema + chạy migration (khuôn scripts/db-migrate.mjs) ---------- */

/* ---------- Khởi động/dọn dẹp đảm bảo luôn chạy qua finally ---------- */

async function main(): Promise<void> {
let admin: postgres.Sql | null = null;
try {
await pg.initialise();
await pg.start();
await pg.createDatabase("noteim");

admin = postgres(DATABASE_URL, { prepare: false, max: 1 });
const adminSql: postgres.Sql = admin;
await adminSql.unsafe(`CREATE SCHEMA IF NOT EXISTS noteim`);
try {
  await adminSql.unsafe(`CREATE EXTENSION IF NOT EXISTS pgcrypto`);
} catch {
  // Postgres hiện đại có gen_random_uuid() builtin — extension thiếu thì bỏ qua
}
const { migrateWith } = await import("./db-migrate.mjs");
const migrateResult = await migrateWith({
  begin: (fn: (h: { q: (text: string, params?: unknown[]) => unknown; exec: (text: string) => unknown }) => Promise<unknown>) =>
    adminSql.begin(async (tx) =>
      fn({
        q: (text: string, params: unknown[] = []) => tx.unsafe(text, params as never[]),
        exec: (text: string) => tx.unsafe(text),
      }),
    ),
  log: (message: string) => console.log(`  ${message}`),
});
console.log(
  `[asr-race] migration: áp dụng ${migrateResult.applied}/${migrateResult.total} file (bỏ qua ${migrateResult.skipped})`,
);

// Biến môi trường TRƯỚC khi nạp module app (lib/db đọc DATABASE_URL lúc gọi
// getDb, nhưng đặt sớm cho chắc; GEMINI/R2 fake để không gọi mạng thật).
process.env.DATABASE_URL = DATABASE_URL;
process.env.GEMINI_FAKE = "1";
process.env.R2_FAKE = "1";
process.env.CRON_SECRET = "race-cron-secret";
// Khóa Soniox giả: client cần có khóa để ký Authorization (không gọi thật —
// mọi lệnh https://api.soniox.com/v1/* bị mock fetch chặn dưới).
process.env.SONIOX_API_KEY = "race-fake-key";

type SonioxStateName = "queued" | "processing" | "completed";

const mock = {
  /** Treo lượt start ĐẦU TIÊN đúng startFailDelayMs rồi trả 504; lượt sau OK. */
  startFailOnce: false,
  startFailDelayMs: 0,
  /** Hàng đợi trạng thái trả cho GET /transcriptions/{id}; hết hàng → completed. */
  statusQueue: [] as Array<SonioxStateName | "error">,
  /** created_at của việc Soniox trả kèm trạng thái (null = không trả). */
  jobCreatedAt: null as string | null,
  counts: { start: 0, status: 0, transcript: 0, cleanup: 0 },
  reset() {
    this.startFailOnce = false;
    this.startFailDelayMs = 0;
    this.statusQueue = [];
    this.jobCreatedAt = null;
    this.counts = { start: 0, status: 0, transcript: 0, cleanup: 0 };
  },
};

const REAL_FETCH = globalThis.fetch;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const RACE_WORDS = "Khách muốn nhà thông thoáng có nhiều cây xanh và riêng tư cho gia đình, ngân sách ổn với căn góc".split(" ");

function tokensMock(): Array<Record<string, unknown>> {
  // Mỗi từ một token, hai người nói xen kẽ, dấu cách tự mang theo (đúng đặc tả)
  return RACE_WORDS.map((w, i) => ({
    text: `${w} `,
    start_ms: i * 1200,
    end_ms: i * 1200 + 1100,
    speaker: i % 2,
    language: "vi",
  }));
}

function installSonioxFetchMock(): void {
  const jsonHeaders = { "content-type": "application/json" };
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = typeof input === "string" ? input : String((input as URL).href ?? (input as Request).url ?? "");
    if (!url.startsWith("https://api.soniox.com/v1")) {
      return REAL_FETCH(input as RequestInfo, init);
    }
    const method = (init?.method ?? "GET").toUpperCase();
    if (method === "POST" && url.endsWith("/v1/transcriptions")) {
      mock.counts.start += 1;
      if (mock.startFailOnce) {
        mock.startFailOnce = false;
        await sleep(mock.startFailDelayMs);
        return new Response(JSON.stringify({ error: "upstream_timeout" }), { status: 504, headers: jsonHeaders });
      }
      return new Response(JSON.stringify({ id: `job-${mock.counts.start}` }), { status: 200, headers: jsonHeaders });
    }
    if (method === "GET" && /\/v1\/transcriptions\/[^/]+$/.test(url)) {
      mock.counts.status += 1;
      const status = mock.statusQueue.shift() ?? "completed";
      if (status === "error") {
        return new Response(JSON.stringify({ status: "error", error_type: "audio_corrupt" }), { status: 200, headers: jsonHeaders });
      }
      return new Response(JSON.stringify({ status, file_id: null, created_at: mock.jobCreatedAt }), {
        status: 200,
        headers: jsonHeaders,
      });
    }
    if (method === "GET" && url.endsWith("/transcript")) {
      mock.counts.transcript += 1;
      return new Response(JSON.stringify({ tokens: tokensMock() }), { status: 200, headers: jsonHeaders });
    }
    if (method === "DELETE") {
      mock.counts.cleanup += 1;
      return new Response(null, { status: 204 });
    }
    return REAL_FETCH(input as RequestInfo, init);
  }) as typeof fetch;
}

/* ---------- Nạp module app SAU khi env/mock sẵn sàng ---------- */

installSonioxFetchMock();

const { initPipeline, driveProcess, retryPipeline, ASR_LEASE_SEC, MAX_ATTEMPTS } = await import(
  "../lib/data/server/asr-pipeline.ts"
);
const { getDb, clientOptions } = await import("../lib/db/index.ts");
const { sessions, users, transcriptSegments, sessionDetails } = await import("../lib/db/schema.ts");
const { GET: cronGet } = await import("../app/api/cron/asr-retry/route.ts");
const { groupSonioxTokens } = await import("../lib/data/server/soniox.ts");

const db = getDb();

/* ---------- Dữ liệu thử: user + buổi, đủ khuôn luồng thật ---------- */

let sessionSeq = 0;

type TaoBuoiOpts = {
  stage?: "queued" | "transcribing" | "summarizing" | "done" | "failed";
  job?: string;
  /** Nhả chỗ (asr_updated_at = now() - 80s) để lời gọi kế claim được ngay. */
  releaseLease?: boolean;
  /** Giữ chỗ còn hiệu lực (asr_updated_at = now() - 5s). */
  leaseFresh?: boolean;
  /** Kẹt lâu (now() - 11 phút) cho cron vớt. */
  stuckMs?: boolean;
  resummarizePending?: boolean;
  withTranscript?: boolean | "short";
};

async function taoBuoi(opts: TaoBuoiOpts = {}): Promise<string> {
  sessionSeq += 1;
  const userId = randomUUID();
  await db.insert(users).values({ id: userId, email: `race-${userId}@noteim.test` });
  const id = `s-race-${sessionSeq}-${randomUUID().slice(0, 8)}`;
  const asrUpdatedAt = opts.stuckMs
    ? sql`now() - interval '11 minutes'`
    : opts.leaseFresh
      ? sql`now() - interval '5 seconds'`
      : opts.releaseLease
        ? sql`now() - interval '80 seconds'`
        : opts.stage
          ? sql`now()`
          : null;
  await db.insert(sessions).values({
    id,
    userId,
    ownerUserId: userId,
    title: `Buổi chạy thử ${sessionSeq}`,
    templateId: "tpl-realestate",
    status: "processing",
    durationSec: 600,
    audioPath: "u/race/test.wav",
    asrStage: opts.stage ?? null,
    asrTranscriptionId: opts.job ?? null,
    asrUpdatedAt,
    asrAttempts: opts.stage ? 1 : 0,
    resummarizePending: opts.resummarizePending ?? false,
    createdAt: new Date(),
  });
  if (opts.stage === undefined) await initPipeline(id);
  return id;
}

async function themBanchu(id: string, short = false): Promise<void> {
  const texts = short
    ? ["Trong dung nhập", "Trong dung nhập"]
    : ["Khách muốn nhà thông thoáng, có nhiều cây xanh và riêng tư cho gia đình trong mùa nóng", "Anh chốt ngân sách 4,2 tỷ và đặt cọc trước ngày 15/11 tại căn 18.06"];
  await db.insert(transcriptSegments).values(
    texts.map((text, i) => ({
      sessionId: id,
      id: `sg-${i + 1}`,
      speakerId: `SPK_${i + 1}`,
      startSec: i * 30,
      endSec: i * 30 + 20,
      text,
      textClean: text,
      lang: "vi",
    })),
  );
}

async function rowOf(id: string) {
  return (await db.select().from(sessions).where(eq(sessions.id, id)).limit(1))[0]!;
}

async function detailOf(id: string) {
  return (await db.select().from(sessionDetails).where(eq(sessionDetails.sessionId, id)).limit(1))[0]!;
}

/** Đẩy tới khi done hoặc hết trần vòng lặp (giả lập màn processing gọi lại). */
async function driveToDone(id: string, maxLoops = 8): Promise<NonNullable<Awaited<ReturnType<typeof driveProcess>>>> {
  let state = await driveProcess(id);
  for (let i = 0; i < maxLoops && state && state.status === "processing"; i++) {
    state = await driveProcess(id);
  }
  return state!;
}

/* ---------- Kịch bản 1..9 ---------- */

await kichBan("1. hai driveProcess đồng thời, Soniox start treo 4 giây rồi 504 → start chỉ được gọi 1 lần", async () => {
  mock.reset();
  mock.startFailOnce = true;
  mock.startFailDelayMs = 4000;
  const id = await taoBuoi();
  await Promise.allSettled([driveProcess(id), driveProcess(id)]);
  must(mock.counts.start === 1, `Soniox start chỉ gọi 1 lần (thực tế ${mock.counts.start})`);
  const row = await rowOf(id);
  must(row.asrStage === "failed" && row.asrError === "soniox_start", "buổi về failed với mã soniox_start");
});

await kichBan("2. lời gọi chậm lỗi muộn sau khi lời gọi mới đã xong → trạng thái vẫn done/ready", async () => {
  mock.reset();
  mock.startFailOnce = true;
  mock.startFailDelayMs = 6000;
  const id = await taoBuoi();
  const slow = driveProcess(id); // giành lượt 1, Soniox start treo 6 giây
  await sleep(300);
  // Mô phỏng "lời gọi mới đã xong": lượt tăng thêm + giữ chỗ nhả → lời gọi mới
  // claim được và hoàn tất cả luồng
  await db
    .update(sessions)
    .set({ asrUpdatedAt: sql`now() - interval '80 seconds'`, asrAttempts: sql`${sessions.asrAttempts} + 1` })
    .where(eq(sessions.id, id));
  await driveToDone(id);
  const doneRow = await rowOf(id);
  must(doneRow.status === "ready" && doneRow.asrStage === "done", "lời gọi mới chạy tới done/ready");
  await slow; // lỗi muộn 6 giây sau đó — phải bị chặn bởi điều kiện lượt
  const afterRow = await rowOf(id);
  must(afterRow.status === "ready" && afterRow.asrStage === "done", "lời gọi chậm lỗi muộn KHÔNG ghi đè 'đã xong'");
});

await kichBan("3. luồng thường, Soniox trả processing hai lần → tới done, không kẹt giữ chỗ", async () => {
  mock.reset();
  mock.statusQueue = ["processing", "processing"];
  const id = await taoBuoi();
  const state = await driveToDone(id);
  must(state.status === "ready" && state.asr_stage === "done", "buổi tới done/ready sau các lần hỏi lại");
  const row = await rowOf(id);
  const leaseAgeMs = Date.now() - new Date(row.asrUpdatedAt!).getTime();
  must(leaseAgeMs > (ASR_LEASE_SEC - 5) * 1000, `giữ chỗ đã nhả sau khi xong (asr_updated_at cũ ${leaseAgeMs} ms)`);
  const segs = await db.select().from(transcriptSegments).where(eq(transcriptSegments.sessionId, id));
  must(segs.length > 0, `bản chữ đã lưu (${segs.length} đoạn)`);
});

await kichBan("4. retryPipeline sau lỗi → lần gọi kế chạy ngay", async () => {
  mock.reset();
  mock.startFailOnce = true;
  mock.startFailDelayMs = 200;
  const id = await taoBuoi();
  await driveProcess(id);
  let row = await rowOf(id);
  must(row.asrStage === "failed", "buổi failed sau lần start 504");
  await retryPipeline(id);
  mock.reset();
  const state = (await driveProcess(id))!;
  must(state.asr_stage === "transcribing" && state.status === "processing", "lần gọi kế claim được ngay, tiến tới transcribing");
  await driveToDone(id);
  row = await rowOf(id);
  must(row.asrStage === "done" && row.status === "ready", "chạy tiếp tới done sau khi thử lại");
});

await kichBan("5. buổi kẹt ở transcribing quá 11 phút → cron vớt được", async () => {
  mock.reset();
  const id = await taoBuoi({ stage: "transcribing", job: "job-stuck-11m", stuckMs: true });
  const res = await cronGet(
    new Request("http://localhost/api/cron/asr-retry", { headers: { authorization: "Bearer race-cron-secret" } }),
  );
  const j = (await res.json()) as { checked: number; pushed: number };
  must(j.checked >= 1 && j.pushed >= 1, `cron quét ${j.checked} buổi, đẩy ${j.pushed}`);
  const row = await rowOf(id);
  must(row.asrStage === "summarizing" || row.asrStage === "done", `buổi tiến bước sau cron (stage ${row.asrStage})`);
});

await kichBan("6. năm lời gọi đồng thời ở transcribing → chỉ hỏi Soniox 1 lần, lời chép không nhân đôi", async () => {
  mock.reset();
  const id = await taoBuoi({ stage: "transcribing", job: "job-race-5", releaseLease: true });
  await Promise.all([driveProcess(id), driveProcess(id), driveProcess(id), driveProcess(id), driveProcess(id)]);
  must(mock.counts.status === 1, `hỏi Soniox đúng 1 lần (thực tế ${mock.counts.status})`);
  must(mock.counts.transcript === 1, `lấy bản chữ đúng 1 lần (thực tế ${mock.counts.transcript})`);
  const expected = groupSonioxTokens(tokensMock() as unknown as Parameters<typeof groupSonioxTokens>[0]).length;
  const segs = await db.select().from(transcriptSegments).where(eq(transcriptSegments.sessionId, id));
  must(segs.length === expected, `số đoạn lời chép đúng ${expected} (thực tế ${segs.length})`);
  await driveToDone(id);
  const row = await rowOf(id);
  must(row.status === "ready" && row.asrStage === "done", "luồng chạy tiếp tới done");
});

await kichBan("7. giữ chỗ còn hiệu lực (asr_updated_at mới 5 giây) → không chạy trùng, trả processing", async () => {
  mock.reset();
  const id = await taoBuoi({ stage: "transcribing", job: "job-lease-fresh", leaseFresh: true });
  const state = (await driveProcess(id))!;
  must(state.status === "processing" && state.asr_stage === "transcribing", "trả processing, không đẩy bước");
  must(mock.counts.status === 0 && mock.counts.start === 0, "KHÔNG hỏi Soniox khi còn giữ chỗ");
  const row = await rowOf(id);
  must(row.asrAttempts === 1, "số lượt không đổi (không claim)");
});

await kichBan("8. tóm tắt lại (summarizing + resummarize_pending) → chạy ngay, giữ bản chữ", async () => {
  mock.reset();
  const id = await taoBuoi({ stage: "summarizing", resummarizePending: true, releaseLease: true });
  await themBanchu(id);
  const segsBefore = (await db.select().from(transcriptSegments).where(eq(transcriptSegments.sessionId, id))).length;
  const state = (await driveProcess(id))!;
  must(state.status === "ready" && state.asr_stage === "done", "tóm tắt lại chạy ngay tới done");
  const row = await rowOf(id);
  must(row.resummarizePending === false, "cờ chờ tắt sau khi tóm tắt lại");
  const segsAfter = (await db.select().from(transcriptSegments).where(eq(transcriptSegments.sessionId, id))).length;
  must(segsAfter === segsBefore && segsAfter > 0, `bản chữ giữ nguyên (${segsBefore} → ${segsAfter})`);
  const detail = await detailOf(id);
  must((detail.executiveSummary ?? "").length > 0, "tóm tắt mới có nội dung");
});

await kichBan("9. lời chép quá ít → KHÔNG gọi Gemini, buổi ready với tóm tắt rỗng (việc 6)", async () => {
  // Kịch bản phụ thuộc code việc 6 (lib/transcript/too-short.ts) nằm ở PR
  // riêng — trên nhánh chưa ghép việc 6 thì bỏ qua và ghi rõ, không tính fail.
  // Path qua biến để typecheck trên nhánh CHƯA ghép việc 6 không báo lỗi
  // module không tồn tại (tsx chạy runtime, import hỏng → catch → bỏ qua).
  const tooShortModule = "../lib/transcript/too-short.ts";
  const hasTooShort = await import(tooShortModule)
    .then(() => true)
    .catch(() => false);
  if (!hasTooShort) {
    console.log("    ⤼ bỏ qua: lib/transcript/too-short.ts chưa có trên nhánh này (ghép PR việc 6 sẽ đạt)");
    return;
  }
  mock.reset();
  const id = await taoBuoi({ stage: "summarizing", releaseLease: true });
  await themBanchu(id, true);
  const state = (await driveProcess(id))!;
  must(state.status === "ready" && state.asr_stage === "done", "buổi về ready/done không gọi AI");
  const detail = await detailOf(id);
  must((detail.executiveSummary ?? "") === "", "tóm tắt rỗng — không bịa nội dung cho lời chép 31 ký tự");
  must(((detail.topics as unknown[]) ?? []).length === 0, "topics rỗng");
});

/* ---------- Kịch bản 10: proxy TCP nuốt gói ---------- */

await kichBan("10. kết nối chết qua proxy nuốt gói → lỗi ≤ 25 giây, truy vấn kế chạy được", async () => {
  const frozen = new Set<Socket>();
  let lastClient: Socket | null = null;
  const proxy = createServer((client) => {
    const upstream = connect(PG_PORT, "127.0.0.1");
    lastClient = client;
    if (frozen.has("freeze-next" as unknown as Socket)) {
      // không dùng — freeze qua hàm bên dưới
    }
    client.on("data", (chunk) => {
      if (!frozen.has(client)) upstream.write(chunk);
    });
    upstream.on("data", (chunk) => {
      if (!frozen.has(client)) client.write(chunk);
    });
    const close = () => {
      upstream.destroy();
      client.destroy();
    };
    client.on("close", close);
    upstream.on("close", close);
    client.on("error", () => {});
    upstream.on("error", () => {});
  });
  const proxyPort = await new Promise<number>((resolve, reject) => {
    proxy.once("error", reject);
    proxy.listen(0, "127.0.0.1", () => {
      const addr = proxy.address();
      resolve(typeof addr === "object" && addr ? addr.port : 0);
    });
  });
  console.log(`    proxy nuốt gói lắng nghe :${proxyPort} → Postgres :${PG_PORT}`);

  const raceSql = postgres(`postgres://postgres:postgres@127.0.0.1:${proxyPort}/noteim`, clientOptions());
  try {
    await raceSql`SELECT 1`; // handshake + truy vấn đầu qua proxy bình thường
    console.log("    [đạt] truy vấn đầu qua proxy chạy được");

    // "Giết" kết nối đang có: ngừng forward gói của socket hiện hành
    frozen.add(lastClient!);
    const t0 = Date.now();
    let threw = false;
    try {
      await raceSql`SELECT pg_sleep(999)`;
    } catch {
      threw = true;
    }
    const elapsed = Date.now() - t0;
    must(threw, "truy vấn trên kết nối chết BÁO LỖI (không treo vô hạn)");
    must(elapsed <= 25_000, `lỗi về trong ${elapsed} ms ≤ 25.000 ms (query_timeout + cancel_timeout của clientOptions)`);

    // Truy vấn kế: driver phá kết nối chết và mở kết nối mới qua proxy → chạy được
    const again = await raceSql`SELECT 1 AS ok`;
    must(Number((again[0] as { ok?: number })?.ok) === 1, "truy vấn kế tiếp chạy được sau khi kết nối chết");
  } finally {
    await raceSql.end({ timeout: 5 });
    proxy.close();
  }
});

await kichBan("11. băng dài: Soniox trả processing 40 lần liền → KHÔNG hết lượt, vẫn tới done", async () => {
  mock.reset();
  mock.statusQueue = Array.from({ length: 40 }, () => "processing" as const);
  mock.jobCreatedAt = new Date().toISOString();
  const id = await taoBuoi();
  const state = await driveToDone(id, 60);
  const row = await rowOf(id);
  must(state.status === "ready" && row.asrStage === "done", `buổi tới done (stage ${row.asrStage}, lỗi ${row.asrError ?? "-"})`);
  must(row.asrAttempts < MAX_ATTEMPTS, `số lượt thử không bị lần hỏi ăn mòn (${row.asrAttempts}/${MAX_ATTEMPTS})`);
});

await kichBan("12. Soniox treo quá hạn chót (30 phút + 2× độ dài băng) → failed soniox_timeout, không hỏi mãi", async () => {
  mock.reset();
  mock.statusQueue = Array.from({ length: 5 }, () => "processing" as const);
  mock.jobCreatedAt = new Date(Date.now() - 5 * 3600 * 1000).toISOString();
  const id = await taoBuoi();
  await driveToDone(id, 10);
  const row = await rowOf(id);
  must(row.asrStage === "failed" && row.asrError === "soniox_timeout", `failed soniox_timeout (stage ${row.asrStage}, lỗi ${row.asrError ?? "-"})`);
});

await kichBan("13. buổi đã hết 20 lượt → bấm Xử lý lại chạy được tới done", async () => {
  mock.reset();
  const id = await taoBuoi();
  await db.update(sessions).set({ asrAttempts: MAX_ATTEMPTS }).where(eq(sessions.id, id));
  await driveProcess(id);
  let row = await rowOf(id);
  must(row.asrStage === "failed" && row.asrError === "attempts_exhausted", "buổi failed attempts_exhausted");
  await retryPipeline(id);
  const state = await driveToDone(id);
  row = await rowOf(id);
  must(state.status === "ready" && row.asrStage === "done", `Xử lý lại tới done (stage ${row.asrStage}, lỗi ${row.asrError ?? "-"})`);
});

console.log(`\n=== asr-race: ${passed} đạt / ${failed} không đạt ===`);
if (failed > 0) {
  console.error("BỘ KIỂM CHẠY TRÙNG ASR CÓ KỊCH BẢN KHÔNG ĐẠT — exit 1");
  process.exitCode = 1;
}
} finally {
  // Dọn dẹp LUÔN chạy: embedded postgres còn sống sẽ chiếm port cho lần chạy sau
  if (admin) {
    try {
      await admin.end({ timeout: 5 });
    } catch {
      // bỏ qua
    }
  }
  try {
    await pg.stop();
  } catch {
    // bỏ qua
  }
  rmSync(dataDir, { recursive: true, force: true });
}
}

await main();

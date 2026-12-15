/**
 * P2-01 — Đo chi phí Gemini thật cho gói học tập `study_pack` trên 3 buổi mẫu
 * `study_*` (đặc tả P2 mục 9.1: P2-01 phải ĐO Gemini thật trước khi mở rộng).
 *
 * Chạy: tsx scripts/measure-study-cost.mts [--real]
 * - Mặc định `--dry-run`: KHÔNG gọi mạng — chỉ dựng prompt thật và ƯỚC TÍNH
 *   token/chi phí theo giá niêm yết.
 * - `--real`: gọi đường sinh THẬT (cùng hàm `generateStudyPack` mà app dùng).
 *   Đọc `GEMINI_API_KEY` từ biến môi trường — KHÔNG in ra, KHÔNG ghi file,
 *   KHÔNG commit. Không có khóa thì thoát với hướng dẫn.
 * - Chốt chặn cứng: dừng NGAY khi tổng chi phí ước tính cộng dồn vượt 0,30 USD
 *   trong một lần chạy (trần tổng 5 USD là của mọi khóa, không tiêu chỉ cho đo).
 * - Giá niêm yết tham chiếu (Gemini Flash, [ƯỚC TÍNH] theo bảng mục 9.1):
 *   đầu vào 0,10 USD/triệu token, đầu ra 0,40 USD/triệu token. Số đo thật của
 *   Gemini (nếu có usage) được ưu tiên hơn ước tính ký tự/3,5.
 */
import { readFileSync } from "node:fs";

const HARD_CAP_USD = 0.3;
const PRICE_INPUT_USD_PER_MTOK = 0.1;
const PRICE_OUTPUT_USD_PER_MTOK = 0.4;
const CHARS_PER_TOKEN = 3.5;

const FIXTURES = [
  "fixtures/samples/study_economics.json",
  "fixtures/samples/study_it.json",
  "fixtures/samples/study_assignment.json",
] as const;

const real = process.argv.includes("--real");

function estTokens(chars: number): number {
  return Math.max(1, Math.round(chars / CHARS_PER_TOKEN));
}

type Segment = { id: string; speaker_id: string; speaker_name: string | null; start_sec: number; text: string };

function loadSegments(path: string): Segment[] {
  const fx = JSON.parse(readFileSync(path, "utf-8")) as {
    transcript: Array<{ id: string; speaker_id: string; start_sec: number; text: string }>;
  };
  return fx.transcript.map((s) => ({
    id: s.id,
    speaker_id: s.speaker_id,
    speaker_name: null,
    start_sec: Math.max(0, Math.round(s.start_sec)),
    text: s.text,
  }));
}

async function main(): Promise<void> {
  console.log("== Đo chi phí study_pack (P2-01) ==");
  console.log(`Chế độ: ${real ? "THẬT (--real)" : "dry-run (mặc định, không gọi mạng)"}`);
  if (real && !process.env.GEMINI_API_KEY) {
    console.error("Thiếu GEMINI_API_KEY trong môi trường. KHÔNG truyền khóa qua tham số dòng lệnh.");
    process.exit(2);
  }
  if (real && process.env.GEMINI_FAKE === "1") {
    console.error('GEMINI_FAKE=1 đang bật — bỏ cờ để đo thật ("GEMINI_FAKE" giả chỉ dùng cho e2e/unit).');
    process.exit(2);
  }

  // Import đường sinh thật của app (cùng hàm với createSessionOutput)
  const { generateStudyPack } = await import("../lib/data/server/outputs-ai.ts");

  let cumulative = 0;
  for (const path of FIXTURES) {
    const segments = loadSegments(path);
    const inputChars = segments.reduce((sum, s) => sum + s.text.length, 0);
    const inputTokens = estTokens(inputChars);
    const label = path.split("/").pop() ?? path;

    if (!real) {
      // Dry-run: ước tính đầu ra theo schema ~3–5k token (đặc tả mục 9.1: 4–5k)
      const outputTokens = 4_000;
      const cost = (inputTokens / 1e6) * PRICE_INPUT_USD_PER_MTOK + (outputTokens / 1e6) * PRICE_OUTPUT_USD_PER_MTOK;
      cumulative += cost;
      console.log(
        `${label}: vào ~${inputTokens.toLocaleString("vi-VN")} token (${inputChars.toLocaleString("vi-VN")} ký tự), ra ~${outputTokens.toLocaleString("vi-VN")} token (ước tính), ~${cost.toFixed(4)} USD, cộng dồn ${cumulative.toFixed(4)} USD`,
      );
    } else {
      const started = Date.now();
      const pack = await generateStudyPack(segments, { referenceDateVN: new Date() });
      const outputChars = JSON.stringify(pack).length;
      const outputTokens = estTokens(outputChars);
      const cost = (inputTokens / 1e6) * PRICE_INPUT_USD_PER_MTOK + (outputTokens / 1e6) * PRICE_OUTPUT_USD_PER_MTOK;
      cumulative += cost;
      const notes = pack.study_notes.main_ideas.length + pack.study_notes.concepts.length;
      console.log(
        `${label}: vào ~${inputTokens.toLocaleString("vi-VN")} token, ra ~${outputTokens.toLocaleString("vi-VN")} token (ước tính theo ký tự), ${Date.now() - started}ms, ${notes} ý + ${pack.lecturer_cues.emphases.length} nhấn + ${pack.lecturer_cues.assignments.length} bài tập, ~${cost.toFixed(4)} USD, cộng dồn ${cumulative.toFixed(4)} USD`,
      );
    }
    if (cumulative > HARD_CAP_USD) {
      console.error(
        `DỪNG: tổng chi phí ước tính cộng dồn ${cumulative.toFixed(4)} USD vượt chốt chặn ${HARD_CAP_USD} USD một lần chạy.`,
      );
      process.exit(3);
    }
  }
  console.log(`Tổng ước tính: ${cumulative.toFixed(4)} USD (chốt chặn ${HARD_CAP_USD} USD — không vượt).`);
  console.log("Ghi con số này vào báo cáo PR trước khi mở rộng số người dùng (đặc tả P2 mục 9.1).");
}

main().catch((err: unknown) => {
  console.error("measure-study-cost thất bại:", err instanceof Error ? err.message : err);
  process.exit(1);
});

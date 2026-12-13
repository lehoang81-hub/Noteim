/**
 * P1 Phase 1.7b — Định dạng văn bản thuần của Gói luật sư (thuần, không đụng DB, không ném lỗi).
 *
 * - `formatClientLetterText`: thư tóm tắt gửi khách dạng văn bản thuần (Zalo/email), luôn kèm dòng bản nháp.
 * - `formatLegalMinutesText`: biên bản tư vấn dạng văn bản thuần (để luật sư xem nhanh).
 * - `isDeadlineConfirmed` / `buildDeadlineLedgerIcs`: chỉ xuất .ics khi hạn đã luật sư xác nhận
 *   (đối chiếu `isFollowUpDateConfirmed` của bản bác sĩ).
 * - Không bao giờ chứa bản chép lời đầy đủ; tên chỉ giữ trong app.
 */
import { LAWYER_DRAFT_DISCLAIMER_VI } from "../lawyer/types.ts";
import type { ClientLetterOutputData, DeadlineEntry, DeadlineLedgerOutputData, LegalMinutesOutputData } from "./types.ts";

function bulletLine(text: string | null | undefined, ungroundedLabel: string): string {
  const clean = typeof text === "string" ? text.trim() : "";
  return clean ? `- ${clean}` : `- ${ungroundedLabel}`;
}

export function isDeadlineConfirmed(entry: DeadlineEntry | null | undefined): boolean {
  if (!entry) return false;
  return Boolean(entry.deadline_iso && entry.confirmed && !entry.needs_confirmation.includes("deadline"));
}

export function formatClientLetterText(
  data: ClientLetterOutputData | null | undefined,
  opts?: { lawyerName?: string | null; disclaimer?: string },
): string {
  const lines: string[] = [];
  const disclaimer = opts?.disclaimer ?? LAWYER_DRAFT_DISCLAIMER_VI;
  const greeting = typeof data?.greeting === "string" ? data.greeting.trim() : "";
  lines.push(greeting || "Kính gửi anh/chị,");
  lines.push("");

  const paragraphs = data?.paragraphs ?? [];
  for (const p of paragraphs) {
    const text = typeof p?.text === "string" ? p.text.trim() : "";
    if (text) lines.push(text);
  }

  const preparations = (data?.preparations ?? []).filter((p) => typeof p?.text === "string" && p.text.trim());
  if (preparations.length > 0) {
    lines.push("");
    lines.push("Anh/chị cần chuẩn bị:");
    for (const p of preparations) {
      const text = typeof p?.text === "string" ? p.text.trim() : "";
      if (text) lines.push(`- ${text}`);
    }
  }

  lines.push("");
  lines.push("Trân trọng,");
  if (opts?.lawyerName) lines.push(opts.lawyerName.trim());
  lines.push("");
  lines.push(disclaimer);
  return lines.join("\n");
}

export function formatLegalMinutesText(
  data: LegalMinutesOutputData | null | undefined,
  opts?: { disclaimer?: string },
): string {
  const disclaimer = opts?.disclaimer ?? LAWYER_DRAFT_DISCLAIMER_VI;
  const ungrounded = "Cần luật sư kiểm tra lại từ bản ghi âm";
  const lines: string[] = [];
  lines.push("BẢN NHÁP BIÊN BẢN TƯ VẤN");
  lines.push("");

  const section = (title: string, items: Array<{ text: string | null }>) => {
    const valid = items.filter((i) => typeof i?.text === "string" && i.text.trim());
    lines.push(title);
    if (valid.length === 0) {
      lines.push("Không được nhắc trong buổi làm việc");
    } else {
      for (const i of valid) lines.push(bulletLine(i.text, ungrounded));
    }
    lines.push("");
  };

  section("1. Thông tin vụ việc", data?.case_info ?? []);
  const parties = data?.parties ?? [];
  lines.push("2. Các bên");
  if (parties.length === 0) {
    lines.push("Không được nhắc trong buổi làm việc");
  } else {
    for (const p of parties) lines.push(`- ${p.name}${p.role ? ` (${p.role})` : ""}`);
  }
  lines.push("");
  section("3. Tóm tắt sự việc khách kể", data?.matter_summary ?? []);
  section("4. Câu hỏi khách đặt ra", data?.client_questions ?? []);
  section("5. Nội dung luật sư đã tư vấn", data?.advice_given ?? []);
  section("6. Tài liệu/chứng cứ được nhắc", data?.documents_mentioned ?? []);

  const tasks = data?.tasks ?? [];
  lines.push("7. Việc cần làm");
  if (tasks.length === 0) {
    lines.push("Không được nhắc trong buổi làm việc");
  } else {
    for (const t of tasks) {
      const task = typeof t?.task === "string" && t.task.trim() ? t.task.trim() : ungrounded;
      lines.push(`- ${task}${t.owner ? ` (người làm: ${t.owner})` : ""}`);
    }
  }
  lines.push("");

  const risks = (data?.risk_flags ?? []).slice(0, 15);
  if (risks.length > 0) {
    lines.push("Rủi ro cần luật sư kiểm (chỉ gắn nhãn, chưa kết luận):");
    for (const r of risks) lines.push(`- ${r.quote}`);
    lines.push("");
  }

  lines.push(disclaimer);
  return lines.join("\n");
}

/* ---------- .ics cho sổ hạn (chỉ mục đã xác nhận) ---------- */

function escapeIcsText(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

function foldIcsLine(line: string): string {
  if (line.length <= 75) return line;
  const chunks: string[] = [];
  let rest = line;
  chunks.push(rest.slice(0, 75));
  rest = rest.slice(75);
  while (rest.length > 0) {
    chunks.push(` ${rest.slice(0, 74)}`);
    rest = rest.slice(74);
  }
  return chunks.join("\r\n");
}

function addOneDayYyyyMmDd(date: string): { start: string; end: string } {
  const [y, m, d] = date.split("-").map((p) => Number(p));
  const base = new Date(Date.UTC(y, m - 1, d));
  const end = new Date(base.getTime() + 86_400_000);
  const fmt = (dt: Date) =>
    `${dt.getUTCFullYear()}${String(dt.getUTCMonth() + 1).padStart(2, "0")}${String(dt.getUTCDate()).padStart(2, "0")}`;
  return { start: fmt(base), end: fmt(end) };
}

/** Sổ hạn .ics: mỗi mục ĐÃ xác nhận thành một sự kiện cả ngày; không có mục nào thì trả null. */
export function buildDeadlineLedgerIcs(
  data: DeadlineLedgerOutputData | null | undefined,
  opts?: { dtstamp?: Date },
): string | null {
  const confirmed = (data?.entries ?? []).filter((e) => isDeadlineConfirmed(e));
  if (confirmed.length === 0) return null;

  const dtstamp = opts?.dtstamp ?? new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const dtstampStr = `${dtstamp.getUTCFullYear()}${pad(dtstamp.getUTCMonth() + 1)}${pad(dtstamp.getUTCDate())}T${pad(dtstamp.getUTCHours())}${pad(dtstamp.getUTCMinutes())}${pad(dtstamp.getUTCSeconds())}Z`;

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Noteim//DeadlineLedger//VI",
    "CALSCALE:GREGORIAN",
  ];
  confirmed.forEach((entry, idx) => {
    const { start, end } = addOneDayYyyyMmDd(entry.deadline_iso as string);
    const obligation = entry.obligation ?? "Hạn cần làm";
    const summary = `Hạn: ${obligation.slice(0, 80)}`;
    const description = entry.owner ? `Người chịu trách nhiệm: ${entry.owner}` : "Sổ hạn Noteim (bản nháp, luật sư đã xác nhận)";
    lines.push(
      "BEGIN:VEVENT",
      `UID:noteim-deadline-${dtstampStr}-${idx}@noteim.local`,
      `DTSTAMP:${dtstampStr}`,
      `DTSTART;VALUE=DATE:${start}`,
      `DTEND;VALUE=DATE:${end}`,
      `SUMMARY:${escapeIcsText(summary)}`,
      `DESCRIPTION:${escapeIcsText(description)}`,
      "END:VEVENT",
    );
  });
  lines.push("END:VCALENDAR");
  return `${lines.map((l) => foldIcsLine(l)).join("\r\n")}\r\n`;
}

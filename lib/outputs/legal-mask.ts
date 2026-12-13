/**
 * P1 Phase 1.7b bước 5 — Che tên khi trả buổi luật sư qua MCP (thuần, không đụng DB, không ném lỗi).
 *
 * - `buildLegalMaskTable`: gom các tên bên/người chịu trách nhiệm xuất hiện trong biên bản
 *   và sổ hạn, gán mã ổn định KH-01, KH-02... (tên dài hơn được gán trước để thay thế khớp nhất).
 * - `maskLegalMinutesForMcp` / `maskLegalLedgerForMcp`: trả bản sao đã thay tên bằng mã.
 * - Bảng mã KHÔNG bao giờ được trả qua MCP; chỉ luật sư xem trong app.
 */
import type {
  ClientLetterOutputData,
  DeadlineLedgerOutputData,
  LegalMinutesOutputData,
} from "./types.ts";

export type LegalMaskEntry = { code: string; original: string };

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function maskLegalText(text: string, table: LegalMaskEntry[]): string {
  let out = text;
  for (const e of table) {
    try {
      // Ranh giới chữ/số Unicode: tên ngắn ("An") không bị thay bên trong từ khác ("Thanh").
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(e.original)}(?![\\p{L}\\p{N}])`, "giu");
      out = out.replace(re, e.code);
    } catch {
      // không bao giờ ném lỗi
    }
  }
  return out;
}

/** Gom tên cần che từ biên bản + sổ hạn; gán mã theo độ dài giảm dần (KH-01, KH-02...). */
export function buildLegalMaskTable(
  minutes: LegalMinutesOutputData | null | undefined,
  ledger: DeadlineLedgerOutputData | null | undefined,
): LegalMaskEntry[] {
  const names = new Set<string>();
  const push = (raw: unknown) => {
    if (typeof raw !== "string") return;
    const clean = raw.trim();
    if (clean.length >= 2 && clean.length <= 160) names.add(clean);
  };
  for (const p of minutes?.parties ?? []) push(p?.name);
  for (const t of minutes?.tasks ?? []) push(t?.owner);
  for (const e of ledger?.entries ?? []) push(e?.owner);

  const ordered = [...names].sort((a, b) => b.length - a.length);
  return ordered.map((original, idx) => ({
    code: `KH-${String(idx + 1).padStart(2, "0")}`,
    original,
  }));
}

/** Bản sao biên bản đã che tên (nguyên văn câu giữ nguyên trừ tên -> mã). */
export function maskLegalMinutesForMcp(
  minutes: LegalMinutesOutputData,
  table: LegalMaskEntry[],
): LegalMinutesOutputData {
  const maskBullets = (list: LegalMinutesOutputData["case_info"]) =>
    list.map((b) => ({
      ...b,
      text: b.text ? maskLegalText(b.text, table) : b.text,
      source_quote: b.source_quote ? maskLegalText(b.source_quote, table) : b.source_quote,
    }));
  return {
    ...minutes,
    case_info: maskBullets(minutes.case_info),
    matter_summary: maskBullets(minutes.matter_summary),
    client_questions: maskBullets(minutes.client_questions),
    advice_given: maskBullets(minutes.advice_given),
    documents_mentioned: maskBullets(minutes.documents_mentioned),
    parties: minutes.parties.map((p) => ({
      ...p,
      name: maskLegalText(p.name, table),
      role: p.role ? maskLegalText(p.role, table) : p.role,
    })),
    tasks: minutes.tasks.map((t) => ({
      ...t,
      task: t.task ? maskLegalText(t.task, table) : t.task,
      owner: t.owner ? maskLegalText(t.owner, table) : t.owner,
    })),
    risk_flags: minutes.risk_flags.map((r) => ({
      ...r,
      quote: maskLegalText(r.quote, table),
    })),
  };
}

/** Bản sao sổ hạn đã che tên. */
export function maskLegalLedgerForMcp(
  ledger: DeadlineLedgerOutputData,
  table: LegalMaskEntry[],
): DeadlineLedgerOutputData {
  return {
    ...ledger,
    entries: ledger.entries.map((e) => ({
      ...e,
      obligation: e.obligation ? maskLegalText(e.obligation, table) : e.obligation,
      owner: e.owner ? maskLegalText(e.owner, table) : e.owner,
      deadline_text: e.deadline_text ? maskLegalText(e.deadline_text, table) : e.deadline_text,
      start_anchor_text: e.start_anchor_text ? maskLegalText(e.start_anchor_text, table) : e.start_anchor_text,
    })),
  };
}

/** Che tên cho thư gửi khách (không dùng trong MCP hiện tại, giữ cho tương lai). */
export function maskClientLetterForMcp(
  letter: ClientLetterOutputData,
  table: LegalMaskEntry[],
): ClientLetterOutputData {
  return {
    ...letter,
    greeting: letter.greeting ? maskLegalText(letter.greeting, table) : letter.greeting,
    paragraphs: letter.paragraphs.map((p) => ({
      ...p,
      text: p.text ? maskLegalText(p.text, table) : p.text,
    })),
    preparations: letter.preparations.map((p) => ({
      ...p,
      text: p.text ? maskLegalText(p.text, table) : p.text,
      source_quote: p.source_quote ? maskLegalText(p.source_quote, table) : p.source_quote,
    })),
  };
}

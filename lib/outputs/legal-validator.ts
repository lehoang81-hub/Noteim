/**
 * P1 Phase 1.7b — Validator xác định cho Gói luật sư (thuần, không đụng DB, không ném lỗi).
 *
 * Thực thi các luật cứng bằng code xác định (không để AI tự kiểm):
 * 1. Số liệu (số tiền, tỷ lệ, số ngày, số văn bản) phải xuất hiện trong bản chữ gốc
 *    (tái dùng `extractNormalizedMedicalNumbers` — bộ trích số tiếng Việt nói lẫn số viết).
 *    Lệch -> đặt `null` và thêm `"numbers"` vào `needs_confirmation`.
 * 2. Tên người/công ty trong `parties` phải xuất hiện trong bản chữ (so khớp bỏ dấu).
 *    Không có -> xóa khỏi kết quả, lưu tên vào `removed_ungrounded_parties` + `"party"`.
 * 3. CẤM cụm "theo Điều N"/"khoản N" khi số N không có trong bản chữ: cắt cụm đó khỏi văn bản;
 *    văn bản rỗng thì đặt `null` + `"document"`.
 * 4. Mỗi ý phải có `source_segment_ids` là mã đoạn thật trong bản chữ. Không có nguồn -> không hiện.
 * 5. Sổ hạn: hạn tương đối ("trong 15 ngày") chỉ quy ra ngày khi mốc bắt đầu được nói rõ
 *    và quy được ra ngày; không thì `deadline_iso = null` + `"deadline"` (cần xác nhận).
 * 6. Cờ "Rủi ro cần luật sư kiểm": tự quét bản chữ bằng từ khóa xác định
 *    (cam kết bồi thường, đặt cọc, phạt vi phạm, thời hiệu...) — chỉ gắn nhãn, không giải thích pháp lý.
 */
import { LAWYER_DRAFT_DISCLAIMER_VI } from "../lawyer/types.ts";
import { LEGAL_RISK_KEYWORD_PATTERNS } from "../vi/legal-terms.ts";
import { resolveVietnameseDate } from "../vi/date.ts";
import { normalizeForMatch } from "./recipient-validator.ts";
import {
  extractNormalizedMedicalNumbers,
  hasUngroundedMedicalNumbers,
} from "./clinical-validator.ts";
import type {
  ClientLetterOutputData,
  ConfirmationField,
  DeadlineLedgerOutputData,
  LegalBullet,
  LegalMinutesOutputData,
  LegalPartyEntry,
  LegalTaskEntry,
} from "./types.ts";
import type { LegalTranscriptSegment } from "./legal-prompt.ts";

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsWholePhrase(haystackNorm: string, needleNorm: string): boolean {
  if (!needleNorm || needleNorm.length < 2) return false;
  const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(needleNorm)}(?:$|[^a-z0-9])`);
  return re.test(haystackNorm);
}

/* ---------- 1. Cấm trích "Điều N"/"khoản N" không có trong bản chữ ---------- */

const CITATION_PATTERNS: RegExp[] = [
  /[Đđ]i[ềe]u\s+\d+(?:\s+[^\s,;.]{1,40})?/g,
  /[Kk]hoản\s+\d+(?:\s+[^\s,;.]{1,40})?/g,
  /\btheo\s+[Đđ]i[ềe]u\s+\d+(?:\s+[^\s,;.]{1,40})?/g,
];

/**
 * Cắt các cụm trích dẫn điều/khoản có số KHÔNG xuất hiện trong bản chữ.
 * Trả về text còn lại (có thể rỗng) — người gọi đặt null + chip khi rỗng.
 */
export function stripUngroundedCitations(text: string, transcriptNumbers: ReadonlySet<string>): string {
  if (typeof text !== "string" || !text.trim()) return "";
  let out = text;
  try {
    for (const re of CITATION_PATTERNS) {
      const matches = out.match(new RegExp(re.source, "g")) ?? [];
      for (const m of matches) {
        const nums = extractNormalizedMedicalNumbers(m);
        let grounded = true;
        for (const n of nums) {
          if (!transcriptNumbers.has(n)) {
            grounded = false;
            break;
          }
        }
        if (nums.size > 0 && !grounded) {
          out = out.replace(m, " ");
        }
      }
    }
    return out.replace(/\s{2,}/g, " ").trim();
  } catch {
    return text;
  }
}

/* ---------- 2. Tên người/công ty phải có trong bản chữ ---------- */

export function isNameMentionedInTranscript(name: unknown, normalizedTranscript: string): boolean {
  if (typeof name !== "string" || !name.trim()) return false;
  const norm = normalizeForMatch(name);
  if (!norm || norm.length < 2) return false;
  return containsWholePhrase(normalizedTranscript, norm);
}

/* ---------- 3. Quy hạn tương đối ra ngày ---------- */

const RELATIVE_DEADLINE_PATTERN = /\b(?:trong|sau|cuoi|truoc|cham|tren|ket han|het han)\s+\d{1,3}\s*ngay\b/;

export type LegalDeadlineResolution = {
  deadline_iso: string | null;
  deadline_text: string | null;
  confirmed: boolean;
  needs_confirmation: ConfirmationField[];
};

/**
 * Quy deadline_text + start_anchor_text ra ngày dương lịch (giờ Việt Nam UTC+7):
 * - Ngày tuyệt đối trong deadline_text ("30/6/2026", "thứ Sáu tuần sau") -> `resolveVietnameseDate`.
 * - Hạn tương đối ("trong 15 ngày") CHỈ quy ra ngày khi `start_anchor_text` được nói rõ
 *   và quy được ra ngày; không thì "cần xác nhận" (`deadline_iso = null` + `"deadline"`).
 */
export function resolveLegalDeadline(
  rawDeadlineText: string | null | undefined,
  rawAnchorText: string | null | undefined,
  referenceDateVN: Date | string = new Date(),
): LegalDeadlineResolution {
  const cleanText = typeof rawDeadlineText === "string" ? rawDeadlineText.trim().slice(0, 120) : "";
  if (!cleanText) {
    return { deadline_iso: null, deadline_text: null, confirmed: false, needs_confirmation: ["deadline"] };
  }

  const norm = normalizeForMatch(cleanText);
  const isRelative = RELATIVE_DEADLINE_PATTERN.test(norm);

  if (!isRelative) {
    const resolved = resolveVietnameseDate(cleanText, referenceDateVN);
    if (!resolved.date || resolved.needsConfirmation) {
      return { deadline_iso: null, deadline_text: cleanText, confirmed: false, needs_confirmation: ["deadline"] };
    }
    return { deadline_iso: resolved.date, deadline_text: cleanText, confirmed: false, needs_confirmation: [] };
  }

  // Hạn tương đối: cần mốc bắt đầu được nói rõ
  const anchorClean = typeof rawAnchorText === "string" ? rawAnchorText.trim().slice(0, 200) : "";
  if (!anchorClean) {
    return { deadline_iso: null, deadline_text: cleanText, confirmed: false, needs_confirmation: ["deadline"] };
  }

  const anchorResolved = resolveVietnameseDate(anchorClean, referenceDateVN);
  if (!anchorResolved.date || anchorResolved.needsConfirmation) {
    // Mốc được nhắc nhưng không quy được ra ngày cụ thể -> cần luật sư xác nhận
    return { deadline_iso: null, deadline_text: cleanText, confirmed: false, needs_confirmation: ["deadline"] };
  }

  const daysMatch = norm.match(/\b(\d{1,3})\s*ngay\b/);
  const days = daysMatch ? Number(daysMatch[1]) : Number.NaN;
  if (!Number.isFinite(days) || days < 0 || days > 3650) {
    return { deadline_iso: null, deadline_text: cleanText, confirmed: false, needs_confirmation: ["deadline"] };
  }

  const ref = typeof referenceDateVN === "string" ? new Date(referenceDateVN) : referenceDateVN;
  const baseMs = Number.isNaN(ref.getTime()) ? Date.now() : ref.getTime();
  void baseMs;
  // Tính theo ngày VN UTC+7 từ ngày mốc bắt đầu (anchorResolved.date là YYYY-MM-DD)
  const [y, m, d] = anchorResolved.date.split("-").map((p) => Number(p));
  if (!y || !m || !d) {
    return { deadline_iso: null, deadline_text: cleanText, confirmed: false, needs_confirmation: ["deadline"] };
  }
  const base = new Date(Date.UTC(y, m - 1, d) + 7 * 3600_000);
  const due = new Date(base.getTime() + days * 86_400_000);
  const iso = `${due.getUTCFullYear()}-${String(due.getUTCMonth() + 1).padStart(2, "0")}-${String(due.getUTCDate()).padStart(2, "0")}`;
  return { deadline_iso: iso, deadline_text: cleanText, confirmed: false, needs_confirmation: [] };
}

/* ---------- 4. Cờ rủi ro (chỉ gắn nhãn) ---------- */

export function segmentMentionsLegalRisk(text: unknown): boolean {
  if (typeof text !== "string" || !text.trim()) return false;
  const norm = normalizeForMatch(text);
  return LEGAL_RISK_KEYWORD_PATTERNS.some((re) => re.test(norm));
}

/* ---------- 5. Validator tổng hợp cho cả 3 đầu ra ---------- */

export type RawLegalBundle = {
  legal_minutes?: Record<string, unknown>;
  client_letter?: Record<string, unknown>;
  deadline_ledger?: Record<string, unknown>;
};

export type ValidatedLegalBundle = {
  legal_minutes: LegalMinutesOutputData;
  client_letter: ClientLetterOutputData;
  deadline_ledger: DeadlineLedgerOutputData;
};

function filterValidSegmentIds(
  rawIds: unknown,
  segmentById: ReadonlyMap<string, LegalTranscriptSegment>,
): string[] {
  if (!Array.isArray(rawIds)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of rawIds) {
    if (typeof id !== "string") continue;
    const trimmed = id.trim();
    if (!trimmed || seen.has(trimmed) || !segmentById.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function buildSourceQuote(
  ids: string[],
  segmentById: ReadonlyMap<string, LegalTranscriptSegment>,
): string | null {
  if (ids.length === 0) return null;
  const joined = ids
    .map((id) => segmentById.get(id)?.text?.trim() ?? "")
    .filter(Boolean)
    .join(" ")
    .slice(0, 600);
  return joined || null;
}

function cleanStr(raw: unknown, max: number): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().slice(0, max);
  return cleaned || null;
}

/**
 * Chạy toàn bộ bộ kiểm tra xác định trên kết quả AI thô (biên bản + thư + sổ hạn).
 * Không bao giờ ném lỗi với đầu vào bất kỳ.
 */
export function validateLegalBundle(
  raw: unknown,
  segments: LegalTranscriptSegment[],
  opts?: {
    referenceDateVN?: Date | string;
  },
): ValidatedLegalBundle {
  const safeSegments = Array.isArray(segments)
    ? segments.filter((s) => s && typeof s.id === "string" && typeof s.text === "string")
    : [];
  const segmentById = new Map(safeSegments.map((s) => [s.id, s]));
  const combinedRaw = safeSegments.map((s) => s.text).join(" ");
  const normalizedTranscript = normalizeForMatch(combinedRaw);
  const transcriptNumbers = extractNormalizedMedicalNumbers(combinedRaw);

  const bundle = (raw && typeof raw === "object" ? raw : {}) as RawLegalBundle;
  const rawMinutes =
    bundle.legal_minutes && typeof bundle.legal_minutes === "object" ? bundle.legal_minutes : {};
  const rawLetter =
    bundle.client_letter && typeof bundle.client_letter === "object" ? bundle.client_letter : {};
  const rawLedger =
    bundle.deadline_ledger && typeof bundle.deadline_ledger === "object" ? bundle.deadline_ledger : {};

  const minutesNeeds = new Set<ConfirmationField>();
  const letterNeeds = new Set<ConfirmationField>();
  const ledgerNeeds = new Set<ConfirmationField>();
  const removedParties = new Set<string>();

  /** Validate 1 ý: nguồn thật + số liệu gốc + không trích điều luật bừa. */
  const validateBullet = (item: unknown, limitText: number): LegalBullet | null => {
    if (!item || typeof item !== "object") return null;
    const obj = item as Record<string, unknown>;
    const sourceIds = filterValidSegmentIds(obj.source_segment_ids, segmentById);
    if (sourceIds.length === 0) return null; // thiếu nguồn -> loại
    let rawText = cleanStr(obj.text, limitText);
    if (!rawText) return null;

    // Luật 3: cắt cụm "theo Điều N"/"khoản N" không có trong bản chữ
    const stripped = stripUngroundedCitations(rawText, transcriptNumbers);
    if (!stripped) {
      minutesNeeds.add("document");
      letterNeeds.add("document");
      return null;
    }
    rawText = stripped;

    const itemNeeds = new Set<ConfirmationField>();
    let text: string | null = rawText;
    // Luật 1: số liệu lệch bản chữ -> null + chip "numbers"
    if (hasUngroundedMedicalNumbers(rawText, transcriptNumbers)) {
      text = null;
      itemNeeds.add("numbers");
      minutesNeeds.add("numbers");
      letterNeeds.add("numbers");
    }

    return {
      text,
      source_quote: buildSourceQuote(sourceIds, segmentById),
      source_segment_ids: sourceIds,
      needs_confirmation: Array.from(itemNeeds),
    };
  };

  const validateBulletList = (rawList: unknown, limit: number, limitText: number): LegalBullet[] => {
    if (!Array.isArray(rawList)) return [];
    const out: LegalBullet[] = [];
    for (const item of rawList) {
      if (out.length >= limit) break;
      const bullet = validateBullet(item, limitText);
      if (bullet) out.push(bullet);
    }
    return out;
  };

  // --- BIÊN BẢN TƯ VẤN ---
  const case_info = validateBulletList(rawMinutes.case_info, 15, 600);
  const matter_summary = validateBulletList(rawMinutes.matter_summary, 20, 600);
  const client_questions = validateBulletList(rawMinutes.client_questions, 15, 600);
  const advice_given = validateBulletList(rawMinutes.advice_given, 30, 600);
  const documents_mentioned = validateBulletList(rawMinutes.documents_mentioned, 15, 600);

  // Luật 2: các bên phải có tên trong bản chữ
  const parties: LegalPartyEntry[] = [];
  if (Array.isArray(rawMinutes.parties)) {
    for (const item of rawMinutes.parties) {
      if (parties.length >= 10) break;
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const sourceIds = filterValidSegmentIds(obj.source_segment_ids, segmentById);
      if (sourceIds.length === 0) continue;
      const name = cleanStr(obj.name, 160);
      if (!name) continue;
      if (!isNameMentionedInTranscript(name, normalizedTranscript)) {
        removedParties.add(name);
        minutesNeeds.add("party");
        continue;
      }
      let role = cleanStr(obj.role, 160);
      if (role && hasUngroundedMedicalNumbers(role, transcriptNumbers)) {
        role = null;
        minutesNeeds.add("numbers");
      }
      parties.push({
        name,
        role,
        source_segment_ids: sourceIds,
        needs_confirmation: [],
      });
    }
  }

  // Việc cần làm: nguồn thật + tên người làm phải có trong bản chữ (không thì null + chip)
  const tasks: LegalTaskEntry[] = [];
  if (Array.isArray(rawMinutes.tasks)) {
    for (const item of rawMinutes.tasks) {
      if (tasks.length >= 20) break;
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const sourceIds = filterValidSegmentIds(obj.source_segment_ids, segmentById);
      if (sourceIds.length === 0) continue;
      const taskRaw = cleanStr(obj.task, 400);
      if (!taskRaw) continue;
      const taskStripped = stripUngroundedCitations(taskRaw, transcriptNumbers);
      if (!taskStripped) {
        minutesNeeds.add("document");
        continue;
      }
      const entryNeeds = new Set<ConfirmationField>();
      let task: string | null = taskStripped;
      if (hasUngroundedMedicalNumbers(taskStripped, transcriptNumbers)) {
        task = null;
        entryNeeds.add("numbers");
        minutesNeeds.add("numbers");
      }
      let owner = cleanStr(obj.owner, 120);
      if (owner && !isNameMentionedInTranscript(owner, normalizedTranscript)) {
        owner = null;
        entryNeeds.add("party");
        minutesNeeds.add("party");
      }
      tasks.push({
        task,
        owner,
        source_segment_ids: sourceIds,
        needs_confirmation: Array.from(entryNeeds),
      });
    }
  }

  // Luật 6: cờ rủi ro quét trực tiếp bản chữ (chỉ gắn nhãn, không giải thích)
  const risk_flags = safeSegments
    .filter((seg) => segmentMentionsLegalRisk(seg.text))
    .slice(0, 15)
    .map((seg) => ({
      quote: seg.text.trim().slice(0, 600),
      source_segment_ids: [seg.id],
    }));

  const legal_minutes: LegalMinutesOutputData = {
    disclaimer: LAWYER_DRAFT_DISCLAIMER_VI,
    case_info,
    parties,
    matter_summary,
    client_questions,
    advice_given,
    documents_mentioned,
    tasks,
    risk_flags,
    needs_confirmation: Array.from(minutesNeeds),
    removed_ungrounded_parties: Array.from(removedParties),
    reviewed_by_lawyer: false,
    reviewed_at: null,
  };

  // --- THƯ GỬI KHÁCH ---
  const paragraphs: ClientLetterOutputData["paragraphs"] = [];
  if (Array.isArray(rawLetter.paragraphs)) {
    for (const item of rawLetter.paragraphs) {
      if (paragraphs.length >= 20) break;
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const sourceIds = filterValidSegmentIds(obj.source_segment_ids, segmentById);
      if (sourceIds.length === 0) continue;
      let rawText = cleanStr(obj.text, 900);
      if (!rawText) continue;
      const stripped = stripUngroundedCitations(rawText, transcriptNumbers);
      if (!stripped) {
        letterNeeds.add("document");
        continue;
      }
      rawText = stripped;
      const itemNeeds = new Set<ConfirmationField>();
      let text: string | null = rawText;
      if (hasUngroundedMedicalNumbers(rawText, transcriptNumbers)) {
        text = null;
        itemNeeds.add("numbers");
        letterNeeds.add("numbers");
      }
      paragraphs.push({
        text,
        source_segment_ids: sourceIds,
        needs_confirmation: Array.from(itemNeeds),
      });
    }
  }

  const client_letter: ClientLetterOutputData = {
    disclaimer: LAWYER_DRAFT_DISCLAIMER_VI,
    greeting: cleanStr(rawLetter.greeting, 200),
    paragraphs,
    preparations: validateBulletList(rawLetter.preparations, 15, 600),
    needs_confirmation: Array.from(letterNeeds),
  };

  // --- SỔ HẠN ---
  const entries: DeadlineLedgerOutputData["entries"] = [];
  if (Array.isArray(rawLedger.entries)) {
    for (const item of rawLedger.entries) {
      if (entries.length >= 30) break;
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const sourceIds = filterValidSegmentIds(obj.source_segment_ids, segmentById);
      if (sourceIds.length === 0) continue;
      const obligationRaw = cleanStr(obj.obligation, 400);
      if (!obligationRaw) continue;
      const obligationStripped = stripUngroundedCitations(obligationRaw, transcriptNumbers);
      if (!obligationStripped) {
        ledgerNeeds.add("document");
        continue;
      }
      const entryNeeds = new Set<ConfirmationField>();
      let obligation: string | null = obligationStripped;
      if (hasUngroundedMedicalNumbers(obligationStripped, transcriptNumbers)) {
        obligation = null;
        entryNeeds.add("numbers");
        ledgerNeeds.add("numbers");
      }

      const deadlineText = cleanStr(obj.deadline_text, 120);
      const anchorText = cleanStr(obj.start_anchor_text, 200);
      let deadline: LegalDeadlineResolution;
      if (deadlineText && hasUngroundedMedicalNumbers(deadlineText, transcriptNumbers)) {
        // Số ngày/số văn bản trong hạn lệch bản chữ -> cần xác nhận
        deadline = { deadline_iso: null, deadline_text: deadlineText, confirmed: false, needs_confirmation: ["deadline"] };
      } else {
        deadline = resolveLegalDeadline(deadlineText, anchorText, opts?.referenceDateVN ?? new Date());
      }
      if (deadline.needs_confirmation.length > 0) {
        for (const f of deadline.needs_confirmation) {
          entryNeeds.add(f);
          ledgerNeeds.add(f);
        }
      }

      let owner = cleanStr(obj.owner, 120);
      if (owner && !isNameMentionedInTranscript(owner, normalizedTranscript)) {
        owner = null;
        entryNeeds.add("party");
        ledgerNeeds.add("party");
      }

      entries.push({
        obligation,
        owner,
        deadline_text: deadline.deadline_text,
        start_anchor_text: anchorText,
        deadline_iso: deadline.deadline_iso,
        confirmed: false,
        source_segment_ids: sourceIds,
        needs_confirmation: Array.from(entryNeeds),
      });
    }
  }

  const deadline_ledger: DeadlineLedgerOutputData = {
    disclaimer: LAWYER_DRAFT_DISCLAIMER_VI,
    entries,
    needs_confirmation: Array.from(ledgerNeeds),
  };

  return { legal_minutes, client_letter, deadline_ledger };
}

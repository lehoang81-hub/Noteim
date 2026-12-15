/**
 * P2-01 — Validator xác định cho gói học tập `study_pack` của Gói sinh viên
 * (thuần, không đụng DB, không ném lỗi — khuôn `lib/outputs/legal-validator.ts`).
 *
 * Thực thi các luật cứng bằng code xác định (không để AI tự kiểm):
 * 1. Mọi ý/điểm phải có `source_segment_ids` THẬT trong bản chữ và
 *    `source_quote` trích được NGUYÊN VĂN (so khớp không dấu) từ chính các
 *    đoạn đó — sai thiếu gì cũng LOẠI, không đoán.
 * 2. Điểm thầy nhấn chỉ nhận khi câu nguồn chứa dấu hiệu nhấn mạnh; bài tập
 *    chỉ nhận khi câu nguồn chứa dấu hiệu giao bài. Không đạt → loại +
 *    `removed_items`.
 * 3. Hạn tương đối ("thứ Hai tuần sau") CHỈ quy ra ngày khi mốc bắt đầu được
 *    NÓI RÕ trong cùng bản chữ (đã kiểm nguyên văn) và quy được qua
 *    `resolveVietnameseDate` theo ngày Việt Nam UTC+7; còn lại due_date = null
 *    + "cần xác nhận", người dùng nhập ngày (khuôn `deadline_ledger`).
 * 4. Dòng bản nháp bắt buộc gắn vào mọi đầu ra (hằng số riêng Gói sinh viên).
 */
import { resolveVietnameseDate } from "../vi/date.ts";
import { STUDY_DRAFT_DISCLAIMER_VI } from "../study/types.ts";
import { normalizeForMatch } from "./recipient-validator.ts";
import { STUDY_PACK_VERSION } from "./study-prompt.ts";
import type { StudyBullet, StudyCue, StudyPackOutputData, StudyCueKind } from "./types.ts";
import type { StudyTranscriptSegment } from "./study-prompt.ts";

/** Dấu hiệu nhấn mạnh (so khớp KHÔNG DẤU trên câu nguồn — khuôn legal-validator). */
const EMPHASIS_MARKERS: RegExp[] = [
  /se thi/,
  /thi phan nay/,
  /trong tam/,
  /chu y/,
  /ghi nho/,
  /nhan manh/,
  /quan trong/,
  /hay bi hoi/,
  /de bi hoi/,
  /hay hoi/,
  /luu y/,
];

/** Dấu hiệu giao bài/hạn nộp. */
const ASSIGNMENT_MARKERS: RegExp[] = [
  /bai tap/,
  /ve nha/,
  /nop/,
  /giao bai/,
  /lam bai/,
  /deadline/,
  /han nop/,
  /han chot/,
];

/** Phủ định ngay trước dấu hiệu ("không quan trọng", "không cần lưu ý") → KHÔNG phải điểm thầy nhấn. */
const EMPHASIS_NEGATED = /(khong|chua|dung|chang|cha)\s+(can\s+|phai\s+|co\s+|nen\s+)?(se thi|thi phan nay|trong tam|chu y|ghi nho|nhan manh|quan trong|hay bi hoi|de bi hoi|hay hoi|luu y)/;

export function hasEmphasisMarker(quote: string): boolean {
  try {
    const norm = normalizeForMatch(quote);
    if (EMPHASIS_NEGATED.test(norm)) return false;
    return EMPHASIS_MARKERS.some((re) => re.test(norm));
  } catch {
    return false;
  }
}

export function hasAssignmentMarker(quote: string): boolean {
  try {
    const norm = normalizeForMatch(quote);
    return ASSIGNMENT_MARKERS.some((re) => re.test(norm));
  } catch {
    return false;
  }
}

function safeStr(raw: unknown, max: number): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().slice(0, max);
  return cleaned || null;
}

function cleanIds(raw: unknown, segmentIds: ReadonlySet<string>): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const id of raw) {
    if (typeof id !== "string") continue;
    const trimmed = id.trim();
    if (trimmed && segmentIds.has(trimmed) && !out.includes(trimmed)) out.push(trimmed);
  }
  return out;
}

/**
 * Kiểm một cặp (ids, quote) có truy được về bản chữ hay không:
 * - ids phải là mã đoạn thật;
 * - quote phải xuất hiện NGUYÊN VĂN (so khớp không dấu) trong văn bản GHÉP
 *   của chính các đoạn được trích — không chấp nhận câu AI tự viết.
 */
function quoteGroundedInSegments(
  ids: string[],
  quote: string,
  segmentById: Map<string, StudyTranscriptSegment>,
): boolean {
  if (ids.length === 0 || !quote) return false;
  const combined = ids
    .map((id) => segmentById.get(id)?.text ?? "")
    .join(" ");
  if (!combined.trim()) return false;
  return quoteGroundedInText(quote, combined);
}

/** So khớp nguyên văn không dấu của quote trong một chuỗi văn bản bất kỳ. */
function quoteGroundedInText(quote: string, text: string): boolean {
  if (!quote || !text.trim()) return false;
  try {
    return normalizeForMatch(text).includes(normalizeForMatch(quote));
  } catch {
    return false;
  }
}

function validateBullet(
  rawItem: unknown,
  segmentById: Map<string, StudyTranscriptSegment>,
  segmentIds: ReadonlySet<string>,
  removed: string[],
): StudyBullet | null {
  if (!rawItem || typeof rawItem !== "object") return null;
  const obj = rawItem as Record<string, unknown>;
  const text = safeStr(obj.text, 600);
  const quote = safeStr(obj.source_quote, 200);
  if (!text || !quote) {
    if (text) removed.push(text);
    return null;
  }
  const ids = cleanIds(obj.source_segment_ids, segmentIds);
  if (!quoteGroundedInSegments(ids, quote, segmentById)) {
    removed.push(text);
    return null;
  }
  return { text, source_quote: quote, source_segment_ids: ids };
}

function validateCue(
  rawItem: unknown,
  kind: StudyCueKind,
  segmentById: Map<string, StudyTranscriptSegment>,
  segmentIds: ReadonlySet<string>,
  removed: string[],
  referenceDateVN: Date | string | undefined,
  transcriptCombined: string,
): StudyCue | null {
  if (!rawItem || typeof rawItem !== "object") return null;
  const obj = rawItem as Record<string, unknown>;
  const text = safeStr(obj.text, 600);
  const quote = safeStr(obj.source_quote, 200);
  if (!text || !quote) {
    if (text) removed.push(text);
    return null;
  }
  const ids = cleanIds(obj.source_segment_ids, segmentIds);
  if (!quoteGroundedInSegments(ids, quote, segmentById)) {
    removed.push(text);
    return null;
  }
  // Luật dấu hiệu: điểm nhấn/bài tập chỉ nhận khi câu nguồn THẬT SỰ chứa dấu hiệu.
  const markerOk = kind === "emphasis" ? hasEmphasisMarker(quote) : hasAssignmentMarker(quote);
  if (!markerOk) {
    removed.push(text);
    return null;
  }
  const dueText = safeStr(obj.due_text, 120);
  const anchorRaw = safeStr(obj.start_anchor_text, 200);
  let dueDate: string | null = null;
  if (dueText) {
    // Hạn tương đối chỉ quy ra ngày khi mốc bắt đầu được NÓI RÕ trong CÙNG bản
    // chữ (đối chiếu nguyên văn trên TOÀN buổi — mốc có thể nằm ở đoạn khác);
    // khuôn legal-validator: ngày là CANDIDATE, luôn kèm "cần xác nhận" và
    // .ics chỉ mở khi người dùng xác nhận/ngày đã nhập.
    const anchorGrounded = anchorRaw ? quoteGroundedInText(anchorRaw, transcriptCombined) : false;
    if (anchorGrounded && referenceDateVN) {
      const resolved = resolveVietnameseDate(dueText, referenceDateVN);
      if (resolved && resolved.date) {
        dueDate = resolved.date;
      }
    }
  }
  return {
    kind,
    text,
    source_quote: quote,
    source_segment_ids: ids,
    due_text: dueText,
    start_anchor_text: anchorRaw,
    due_date: dueDate,
    confirmed: false,
  };
}

/**
 * Chạy toàn bộ bộ kiểm tra xác định trên kết quả AI thô của `study_pack`.
 * Không bao giờ ném lỗi với đầu vào bất kỳ.
 */
export function validateStudyPack(
  raw: unknown,
  segments: StudyTranscriptSegment[],
  opts?: { referenceDateVN?: Date | string },
): StudyPackOutputData {
  const safeSegments: StudyTranscriptSegment[] = Array.isArray(segments)
    ? segments.filter((s) => s && typeof s.id === "string" && typeof s.text === "string")
    : [];
  const segmentById = new Map(
    safeSegments.map((s) => [s.id, { ...s, text: typeof s.text === "string" ? s.text : "" }]),
  );
  const segmentIds = new Set(segmentById.keys());

  const removed: string[] = [];
  const bundle = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const rawPack =
    bundle.study_pack && typeof bundle.study_pack === "object"
      ? (bundle.study_pack as Record<string, unknown>)
      : bundle;
  // Toàn văn bản chữ (ghép có thứ tự) — dùng để kiểm mốc bắt đầu của hạn nộp
  const transcriptCombined = safeSegments.map((s) => s.text).join(" ");

  /* ---------- study_notes — 4 phần, mỗi ý truy được về bản chữ ---------- */
  const rawNotes =
    rawPack.study_notes && typeof rawPack.study_notes === "object"
      ? (rawPack.study_notes as Record<string, unknown>)
      : {};
  const sectionLimits = { main_ideas: 10, concepts: 12, examples: 10, exam_watch: 8 } as const;
  const studyNotes = {
    main_ideas: [] as StudyBullet[],
    concepts: [] as StudyBullet[],
    examples: [] as StudyBullet[],
    exam_watch: [] as StudyBullet[],
  };
  for (const section of ["main_ideas", "concepts", "examples", "exam_watch"] as const) {
    const rawSection = rawNotes[section];
    if (!Array.isArray(rawSection)) continue;
    for (const item of rawSection) {
      if (studyNotes[section].length >= sectionLimits[section]) break;
      const bullet = validateBullet(item, segmentById, segmentIds, removed);
      if (bullet) studyNotes[section].push(bullet);
    }
  }

  /* ---------- lecturer_cues — chỉ câu nguồn có dấu hiệu ---------- */
  const rawCues =
    rawPack.lecturer_cues && typeof rawPack.lecturer_cues === "object"
      ? (rawPack.lecturer_cues as Record<string, unknown>)
      : {};
  const emphases: StudyCue[] = [];
  if (Array.isArray(rawCues.emphases)) {
    for (const item of rawCues.emphases) {
      if (emphases.length >= 10) break;
      const cue = validateCue(item, "emphasis", segmentById, segmentIds, removed, opts?.referenceDateVN, transcriptCombined);
      if (cue) emphases.push(cue);
    }
  }
  const assignments: StudyCue[] = [];
  if (Array.isArray(rawCues.assignments)) {
    for (const item of rawCues.assignments) {
      if (assignments.length >= 10) break;
      const cue = validateCue(item, "assignment", segmentById, segmentIds, removed, opts?.referenceDateVN, transcriptCombined);
      if (cue) assignments.push(cue);
    }
  }

  const needsConfirmation: StudyPackOutputData["needs_confirmation"] = [];
  // Khuôn deadline_ledger: hạn từ AI là candidate — luôn "cần xác nhận" cho tới
  // khi người dùng xác nhận (confirmed) để mở khóa .ics.
  if (assignments.some((c) => c.due_text)) {
    needsConfirmation.push("follow_up");
  }

  return {
    disclaimer: STUDY_DRAFT_DISCLAIMER_VI,
    study_notes: studyNotes,
    lecturer_cues: { emphases, assignments },
    removed_items: removed.slice(0, 20),
    needs_confirmation: needsConfirmation,
    version: STUDY_PACK_VERSION,
  };
}

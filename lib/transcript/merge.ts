/**
 * P1 Phase 1.13 — Gộp các đoạn bản chép vụn liền nhau cùng người nói cho đầu ra MCP.
 *
 * Quy tắc:
 * - Gộp các đoạn liền nhau, cùng người nói, cách nhau <= 2 giây thành một đoạn.
 * - Nối văn bản: không nuốt chữ. Văn bản đã lưu bị cắt khoảng trắng đầu/cuối nên không còn dấu
 *   hiệu "mảnh liền chữ". Soniox chỉ cắt giữa âm tiết khi mảnh trước là phụ âm đầu mồ côi
 *   ("C", "Nh", "Ch", "B", "R") và mảnh sau bắt đầu bằng nguyên âm ("ó thể", "ưng mà", "ị bỏ"):
 *   khi đó nối trực tiếp ("Có thể", "Nhưng mà"). Mọi trường hợp khác nối bằng một dấu cách, kể cả
 *   từ chỉ có nguyên âm như "À", "Ừ", "Ờ", "Ạ" ("À thế ạ").
 * - Giữ `start_sec` của đoạn đầu, cập nhật `end_sec`, trần 600 ký tự một đoạn gộp.
 * - Module thuần, không chạm DB, không bao giờ ném lỗi với đầu vào bất kỳ.
 * - Chỉ dùng cho đầu ra MCP / phân tích độ ổn định; không đổi dữ liệu gốc trong DB.
 */

export const MERGE_CONFIG = {
  /** Khoảng cách tối đa (giây) giữa hai đoạn cùng người nói để gộp. */
  maxGapSec: 2,
  /** Trần ký tự của một đoạn sau khi gộp. */
  maxMergedChars: 600,
} as const;

export type MergeableSegment = {
  id?: string;
  speaker_id?: string | null;
  speaker?: string | null;
  start_sec?: number | null;
  end_sec?: number | null;
  text?: string | null;
};

export type MergedSegment = {
  speaker_id: string;
  start_sec: number;
  end_sec: number;
  text: string;
  source_count: number;
};

const LEADING_SPACE_RE = /^\s/;
const LETTERS_ONLY_RE = /^\p{L}{1,3}$/u;
const VIET_VOWEL_RE = /[aeiouy]/;

function foldViet(text: string): string {
  return text
    .toLowerCase()
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/** Mảnh cuối của đoạn trước là phụ âm đầu mồ côi (không có nguyên âm, tối đa 3 chữ: "C", "Nh", "Ngh"). */
function endsWithOrphanConsonant(prevPieceTrimmed: string): boolean {
  const lastWord = prevPieceTrimmed.split(/\s+/).pop() ?? "";
  return LETTERS_ONLY_RE.test(lastWord) && !VIET_VOWEL_RE.test(foldViet(lastWord));
}

/** Mảnh sau mở đầu bằng nguyên âm (kể cả có dấu: "ó", "ưng", "ị", "ồi"). */
function startsWithVowel(rawNext: string): boolean {
  const first = foldViet(rawNext.trimStart()).charAt(0);
  return VIET_VOWEL_RE.test(first);
}

function safeSec(value: unknown, fallback = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return value < 0 ? 0 : value;
}

function resolveSpeakerKey(seg: MergeableSegment): string {
  const raw =
    typeof seg.speaker_id === "string" && seg.speaker_id.trim()
      ? seg.speaker_id.trim()
      : typeof seg.speaker === "string" && seg.speaker.trim()
        ? seg.speaker.trim()
        : "";
  return raw;
}

/**
 * Nối mảnh sau vào đoạn hiện tại:
 * - Mảnh trước kết thúc bằng phụ âm đầu mồ côi ("C", "Nh") và mảnh sau không có khoảng trắng đầu
 *   và mở đầu bằng nguyên âm ("ó thể") -> nối trực tiếp ("Có thể").
 * - Ngược lại nối bằng một dấu cách ("À" + "thế ạ" -> "À thế ạ").
 */
function joinPiece(currentText: string, prevPieceTrimmed: string, rawNext: string): string {
  const nextTrimmed = rawNext.trim();
  if (!nextTrimmed) return currentText;
  if (!currentText) return nextTrimmed;

  const isFragmentGlue =
    endsWithOrphanConsonant(prevPieceTrimmed) &&
    !LEADING_SPACE_RE.test(rawNext) &&
    startsWithVowel(rawNext);

  return isFragmentGlue ? `${currentText}${nextTrimmed}` : `${currentText} ${nextTrimmed}`;
}

/**
 * Gộp các đoạn bản chép vụn liền nhau, cùng người nói, cách nhau <= `maxGapSec` (mặc định 2s),
 * trần `maxMergedChars` (mặc định 600 ký tự). Không bao giờ ném lỗi với đầu vào bất kỳ.
 */
export function mergeTranscriptSegments(
  segments: readonly MergeableSegment[] | null | undefined,
  opts?: { maxGapSec?: number; maxMergedChars?: number },
): MergedSegment[] {
  if (!Array.isArray(segments) || segments.length === 0) return [];

  const maxGapSec =
    typeof opts?.maxGapSec === "number" && Number.isFinite(opts.maxGapSec) && opts.maxGapSec >= 0
      ? opts.maxGapSec
      : MERGE_CONFIG.maxGapSec;
  const maxMergedChars =
    typeof opts?.maxMergedChars === "number" &&
    Number.isFinite(opts.maxMergedChars) &&
    opts.maxMergedChars >= 1
      ? Math.floor(opts.maxMergedChars)
      : MERGE_CONFIG.maxMergedChars;

  const out: MergedSegment[] = [];
  let lastPieceTrimmed = "";

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (!seg || typeof seg !== "object") continue;

    const rawText = typeof seg.text === "string" ? seg.text : "";
    const trimmed = rawText.trim();
    if (!trimmed) continue;

    const speakerId = resolveSpeakerKey(seg);
    const startSec = safeSec(seg.start_sec, 0);
    const rawEnd = seg.end_sec == null ? startSec : safeSec(seg.end_sec, startSec);
    const endSec = rawEnd >= startSec ? rawEnd : startSec;

    const prev = out[out.length - 1];
    if (prev && prev.speaker_id === speakerId) {
      const gap = startSec - prev.end_sec;
      if (startSec >= prev.start_sec && gap <= maxGapSec) {
        const combined = joinPiece(prev.text, lastPieceTrimmed, rawText);
        if (combined.length <= maxMergedChars) {
          prev.text = combined;
          if (endSec > prev.end_sec) prev.end_sec = endSec;
          prev.source_count += 1;
          lastPieceTrimmed = trimmed;
          continue;
        }
      }
    }

    out.push({
      speaker_id: speakerId,
      start_sec: startSec,
      end_sec: endSec,
      text: trimmed,
      source_count: 1,
    });
    lastPieceTrimmed = trimmed;
  }

  return out;
}

export type PaginatedTranscriptItem = {
  speaker: string;
  start_sec: number;
  text: string;
  speaker_unstable?: true;
};

export type PaginatedTranscriptPage = {
  offset: number;
  total_segments: number;
  truncated: boolean;
  next_offset: number | null;
  segments: PaginatedTranscriptItem[];
  has_unstable_in_page: boolean;
};

/**
 * Phân trang nhất quán trên danh sách đoạn ĐÃ GỘP theo `offset` và trần `limitChars`
 * (mặc định tối đa 12.000 ký tự). Đảm bảo không mất đoạn và không lặp đoạn qua nhiều trang.
 */
export function paginateMergedTranscript(
  merged: readonly MergedSegment[],
  opts: {
    offset: number;
    limitChars: number;
    resolveSpeaker: (speakerId: string) => string;
    unstableFlags?: readonly boolean[];
  },
): PaginatedTranscriptPage {
  const totalSegments = Array.isArray(merged) ? merged.length : 0;
  const safeOffset =
    Number.isFinite(opts.offset) && opts.offset > 0 ? Math.floor(opts.offset) : 0;
  const limitChars =
    Number.isFinite(opts.limitChars) && opts.limitChars >= 100
      ? Math.floor(opts.limitChars)
      : 8_000;

  if (safeOffset >= totalSegments) {
    return {
      offset: safeOffset,
      total_segments: totalSegments,
      truncated: false,
      next_offset: null,
      segments: [],
      has_unstable_in_page: false,
    };
  }

  const segments: PaginatedTranscriptItem[] = [];
  let usedChars = 0;
  let consumed = 0;
  let hasUnstableInPage = false;

  for (let i = safeOffset; i < totalSegments; i += 1) {
    const seg = merged[i]!;
    const speaker = opts.resolveSpeaker(seg.speaker_id);
    const unstable = Boolean(opts.unstableFlags?.[i]);
    const overhead = unstable ? 48 : 24;
    const pieceLen = seg.text.length + speaker.length + overhead;

    if (segments.length > 0 && usedChars + pieceLen > limitChars) {
      break;
    }

    let safeText = seg.text;
    if (segments.length === 0 && pieceLen > limitChars) {
      const budget = Math.max(80, limitChars - speaker.length - overhead);
      safeText = seg.text.length > budget ? `${seg.text.slice(0, budget - 1)}…` : seg.text;
    }

    const item: PaginatedTranscriptItem = {
      speaker,
      start_sec: Math.round(seg.start_sec),
      text: safeText,
      ...(unstable ? { speaker_unstable: true as const } : {}),
    };
    if (unstable) hasUnstableInPage = true;

    segments.push(item);
    usedChars += safeText.length + speaker.length + overhead;
    consumed += 1;
  }

  const nextOffset = safeOffset + consumed < totalSegments ? safeOffset + consumed : null;

  return {
    offset: safeOffset,
    total_segments: totalSegments,
    truncated: nextOffset !== null,
    next_offset: nextOffset,
    segments,
    has_unstable_in_page: hasUnstableInPage,
  };
}

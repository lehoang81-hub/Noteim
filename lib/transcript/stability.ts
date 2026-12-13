/**
 * P1 Phase 1.13 — Phát hiện đoạn bản chép có nhãn người nói bất ổn (nhiều người nói chồng nhau).
 *
 * Luật xác định (chạy SAU khi gộp đoạn bằng `mergeTranscriptSegments`):
 * - Cửa sổ trượt `windowSec` (mặc định 10 giây) bị đánh dấu "bất ổn" khi:
 *   (a) có >= `minSpeakerSwitches` (4) lần đổi người nói trong cửa sổ, HOẶC
 *   (b) có >= `minAlternatingShortSegments` (3) đoạn ngắn (<= `maxShortSegmentWords` = 3 từ)
 *       xen kẽ giữa các người nói khác nhau trong cửa sổ.
 * - Mọi đoạn nằm trong cửa sổ bất ổn đều mang cờ `unstable = true`.
 * - Độ tin cậy của cả buổi (`speaker_reliability`): `"low"` khi tỉ lệ đoạn bất ổn > 25%,
 *   ngược lại `"ok"`.
 * - Module thuần, không chạm DB, chạy O(n) ổn định với 10.000 đoạn, không ném lỗi với đầu vào bất kỳ.
 */

export const STABILITY_CONFIG = {
  /** Độ rộng cửa sổ trượt (giây). */
  windowSec: 10,
  /** Số lần đổi người nói tối thiểu trong cửa sổ để đánh dấu bất ổn. */
  minSpeakerSwitches: 4,
  /** Số từ tối đa để coi một đoạn là "đoạn ngắn". */
  maxShortSegmentWords: 3,
  /** Số đoạn ngắn xen kẽ khác người nói tối thiểu trong cửa sổ để đánh dấu bất ổn. */
  minAlternatingShortSegments: 3,
  /** Tỉ lệ đoạn bất ổn vượt ngưỡng này -> speaker_reliability = "low". */
  lowReliabilityRatio: 0.25,
  /** Bán kính thời gian (± giây) quanh mốc của action item khi kiểm tra bất ổn. */
  actionWindowSec: 10,
} as const;

/**
 * Thông báo cố định do code sinh (KHÔNG chứa nội dung người dùng) gắn ở cấp phản hồi
 * `get_transcript` chỉ khi trang hiện tại có ít nhất một đoạn `speaker_unstable: true`.
 */
export const MCP_SPEAKER_UNSTABLE_NOTICE =
  "Nhãn người nói ở các đoạn có speaker_unstable có thể sai (nhiều người nói chồng nhau). Khi nói ai hứa hoặc ai làm gì, hãy trích nguyên câu nói, và ghi 'chưa rõ ai nói' nếu đoạn đó bị gắn cờ.";

export type StabilitySegmentLike = {
  speaker_id?: string | null;
  speaker?: string | null;
  start_sec?: number | null;
  end_sec?: number | null;
  text?: string | null;
};

export type SpeakerReliability = "ok" | "low";

export type TranscriptStabilityReport = {
  /** Cờ bất ổn theo đúng thứ tự index của mảng đầu vào. */
  unstableFlags: boolean[];
  unstableCount: number;
  totalSegments: number;
  unstableRatio: number;
  reliability: SpeakerReliability;
};

function safeSec(value: unknown, fallback = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return value < 0 ? 0 : value;
}

function speakerKeyOf(seg: StabilitySegmentLike): string {
  if (typeof seg.speaker_id === "string" && seg.speaker_id.trim()) return seg.speaker_id.trim();
  if (typeof seg.speaker === "string" && seg.speaker.trim()) return seg.speaker.trim();
  return "";
}

/** Đếm số từ (chữ/số) trong một đoạn. */
export function countWords(text: unknown): number {
  if (typeof text !== "string") return 0;
  const cleaned = text.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).length;
}

/**
 * Phân tích độ ổn định nhãn người nói trên danh sách đoạn ĐÃ GỘP.
 * Không bao giờ ném lỗi với mảng rỗng, 1 đoạn, `start_sec` thiếu/âm/lộn xộn, hay 10.000 đoạn.
 */
export function analyzeTranscriptStability(
  segments: readonly StabilitySegmentLike[] | null | undefined,
): TranscriptStabilityReport {
  if (!Array.isArray(segments) || segments.length === 0) {
    return {
      unstableFlags: [],
      unstableCount: 0,
      totalSegments: 0,
      unstableRatio: 0,
      reliability: "ok",
    };
  }

  const n = segments.length;
  const unstableFlags = new Array<boolean>(n).fill(false);

  if (n < 2) {
    return {
      unstableFlags,
      unstableCount: 0,
      totalSegments: n,
      unstableRatio: 0,
      reliability: "ok",
    };
  }

  // Sắp xếp bản sao theo start_sec để cửa sổ trượt luôn hợp lệ ngay cả khi đầu vào lộn xộn
  type IndexedSeg = {
    origIdx: number;
    startSec: number;
    speaker: string;
    isShort: boolean;
  };
  const ordered: IndexedSeg[] = [];
  for (let i = 0; i < n; i += 1) {
    const seg = segments[i];
    if (!seg || typeof seg !== "object") continue;
    const words = countWords(seg.text);
    ordered.push({
      origIdx: i,
      startSec: safeSec(seg.start_sec, 0),
      speaker: speakerKeyOf(seg),
      isShort: words > 0 && words <= STABILITY_CONFIG.maxShortSegmentWords,
    });
  }

  ordered.sort((a, b) => a.startSec - b.startSec || a.origIdx - b.origIdx);

  const m = ordered.length;
  if (m < 2) {
    return {
      unstableFlags,
      unstableCount: 0,
      totalSegments: n,
      unstableRatio: 0,
      reliability: "ok",
    };
  }

  // Mảng cộng dồn cho số lần đổi người nói giữa hai đoạn kề nhau (O(1) mỗi cửa sổ)
  const switchPrefix = new Int32Array(m);
  for (let i = 1; i < m; i += 1) {
    const changed = ordered[i]!.speaker !== ordered[i - 1]!.speaker ? 1 : 0;
    switchPrefix[i] = switchPrefix[i - 1]! + changed;
  }

  // Mảng danh sách chỉ số các đoạn ngắn để kiểm điều kiện (b) cực nhanh trong từng cửa sổ
  const shortPositions: number[] = [];
  for (let i = 0; i < m; i += 1) {
    if (ordered[i]!.isShort) shortPositions.push(i);
  }

  // Mảng hiệu đánh dấu đoạn nằm trong ít nhất một cửa sổ bất ổn (O(m))
  const diff = new Int32Array(m + 1);

  let right = 0;
  let shortLeftPtr = 0;
  let shortRightPtr = 0;

  for (let left = 0; left < m; left += 1) {
    const windowEnd = ordered[left]!.startSec + STABILITY_CONFIG.windowSec;
    while (right + 1 < m && ordered[right + 1]!.startSec <= windowEnd) {
      right += 1;
    }

    const switches = switchPrefix[right]! - switchPrefix[left]!;
    let windowUnstable = switches >= STABILITY_CONFIG.minSpeakerSwitches;

    if (!windowUnstable) {
      while (shortLeftPtr < shortPositions.length && shortPositions[shortLeftPtr]! < left) {
        shortLeftPtr += 1;
      }
      if (shortRightPtr < shortLeftPtr) shortRightPtr = shortLeftPtr;
      while (shortRightPtr < shortPositions.length && shortPositions[shortRightPtr]! <= right) {
        shortRightPtr += 1;
      }

      const shortCount = shortRightPtr - shortLeftPtr;
      if (shortCount >= STABILITY_CONFIG.minAlternatingShortSegments) {
        // Đếm số đoạn ngắn trong cửa sổ tham gia xen kẽ (có láng giềng ngắn liền kề khác người nói)
        let alternatingShort = 0;
        for (let k = shortLeftPtr; k < shortRightPtr; k += 1) {
          const curSpk = ordered[shortPositions[k]!]!.speaker;
          const diffPrev =
            k > shortLeftPtr && ordered[shortPositions[k - 1]!]!.speaker !== curSpk;
          const diffNext =
            k + 1 < shortRightPtr && ordered[shortPositions[k + 1]!]!.speaker !== curSpk;
          if (diffPrev || diffNext) {
            alternatingShort += 1;
            if (alternatingShort >= STABILITY_CONFIG.minAlternatingShortSegments) {
              windowUnstable = true;
              break;
            }
          }
        }
      }
    }

    if (windowUnstable) {
      diff[left] += 1;
      diff[right + 1] -= 1;
    }
  }

  let running = 0;
  let unstableCount = 0;
  for (let i = 0; i < m; i += 1) {
    running += diff[i]!;
    if (running > 0) {
      unstableFlags[ordered[i]!.origIdx] = true;
      unstableCount += 1;
    }
  }

  const unstableRatio = n > 0 ? unstableCount / n : 0;
  const reliability: SpeakerReliability =
    unstableRatio > STABILITY_CONFIG.lowReliabilityRatio ? "low" : "ok";

  return {
    unstableFlags,
    unstableCount,
    totalSegments: n,
    unstableRatio,
    reliability,
  };
}

/**
 * Kiểm tra mốc thời gian `timestampSec` (ví dụ của action item hoặc search hit) có rơi vào
 * vùng có đoạn bất ổn trong khoảng `±windowSec` (mặc định 10 giây) hay không.
 * Trả `null` nếu thiếu `timestampSec` hoặc không hợp lệ.
 */
export function isTimestampUnstable(
  segments: readonly StabilitySegmentLike[] | null | undefined,
  report: TranscriptStabilityReport,
  timestampSec: number | null | undefined,
  windowSec: number = STABILITY_CONFIG.actionWindowSec,
): boolean | null {
  if (typeof timestampSec !== "number" || !Number.isFinite(timestampSec)) {
    return null;
  }
  if (!Array.isArray(segments) || segments.length === 0 || report.unstableCount === 0) {
    return false;
  }

  const ts = timestampSec < 0 ? 0 : timestampSec;
  const radius = Number.isFinite(windowSec) && windowSec >= 0 ? windowSec : STABILITY_CONFIG.actionWindowSec;
  const lo = ts - radius;
  const hi = ts + radius;

  for (let i = 0; i < segments.length; i += 1) {
    if (!report.unstableFlags[i]) continue;
    const seg = segments[i];
    if (!seg || typeof seg !== "object") continue;
    const start = safeSec(seg.start_sec, 0);
    const rawEnd = seg.end_sec == null ? start : safeSec(seg.end_sec, start);
    const end = rawEnd >= start ? rawEnd : start;
    if (start <= hi && end >= lo) {
      return true;
    }
  }

  return false;
}

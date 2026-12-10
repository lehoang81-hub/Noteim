/**
 * Phát hiện "Nhận dạng người nói chưa chắc" hoàn toàn xác định (không gọi AI)
 * (P1 Phase 1.6 — D1).
 *
 * Ngưỡng đặt tập trung một chỗ trong `SPEAKER_CONFIDENCE_THRESHOLDS` để dễ chỉnh:
 * - (a) Một người nói có tổng thời gian nói < 5% buổi VÀ < 20 giây (khi buổi có ≥ 2 người nói).
 * - (b) Có ≥ 3 lần đổi người nói trong cửa sổ 10 giây.
 * - (c) Tổng số người nói > 6.
 *
 * Chỉ trả gợi ý cho người dùng quyết định; KHÔNG tự gộp/tách hay sửa dữ liệu gốc.
 */

export const SPEAKER_CONFIDENCE_THRESHOLDS = {
  minorSpeakerMaxShare: 0.05,
  minorSpeakerMaxSec: 20,
  rapidSwitchWindowSec: 10,
  rapidSwitchMinCount: 3,
  maxSpeakersCount: 6,
} as const;

export type SpeakerUncertaintyReason =
  | "minor_speaker"
  | "rapid_switches"
  | "too_many_speakers";

export interface SpeakerSegmentLike {
  id: string;
  speaker_id: string;
  start_sec: number;
  end_sec: number;
}

export interface SpeakerMergeSuggestion {
  fromSpeakerId: string;
  toSpeakerId: string;
}

export interface SpeakerConfidenceReport {
  uncertain: boolean;
  reasons: SpeakerUncertaintyReason[];
  speakerCount: number;
  minorSpeakerIds: string[];
  mergeSuggestions: SpeakerMergeSuggestion[];
  rapidSwitchSegmentIds: string[];
}

export function analyzeSpeakerConfidence(
  segments: readonly SpeakerSegmentLike[],
): SpeakerConfidenceReport {
  if (!segments || segments.length === 0) {
    return {
      uncertain: false,
      reasons: [],
      speakerCount: 0,
      minorSpeakerIds: [],
      mergeSuggestions: [],
      rapidSwitchSegmentIds: [],
    };
  }

  const ordered = segments
    .slice()
    .sort((a, b) => a.start_sec - b.start_sec || a.end_sec - b.end_sec);

  // Tổng thời lượng nói theo từng người nói
  const durationBySpeaker = new Map<string, number>();
  let totalSec = 0;
  for (const seg of ordered) {
    const dur = Math.max(0, seg.end_sec - seg.start_sec);
    durationBySpeaker.set(seg.speaker_id, (durationBySpeaker.get(seg.speaker_id) ?? 0) + dur);
    totalSec += dur;
  }

  const speakerEntries = Array.from(durationBySpeaker.entries()).sort((a, b) => b[1] - a[1]);
  const speakerCount = speakerEntries.length;
  const dominantSpeakerId = speakerEntries[0]?.[0] ?? null;

  const reasons: SpeakerUncertaintyReason[] = [];

  // Quy tắc (a): người nói < 5% buổi VÀ < 20 giây (chỉ xét khi có ≥ 2 người nói và tổng thời lượng > 0)
  const minorSpeakerIds: string[] = [];
  const mergeSuggestions: SpeakerMergeSuggestion[] = [];
  if (speakerCount >= 2 && totalSec > 0) {
    for (const [spkId, dur] of speakerEntries) {
      const share = dur / totalSec;
      if (
        share < SPEAKER_CONFIDENCE_THRESHOLDS.minorSpeakerMaxShare &&
        dur < SPEAKER_CONFIDENCE_THRESHOLDS.minorSpeakerMaxSec
      ) {
        minorSpeakerIds.push(spkId);
        if (dominantSpeakerId && dominantSpeakerId !== spkId) {
          mergeSuggestions.push({ fromSpeakerId: spkId, toSpeakerId: dominantSpeakerId });
        }
      }
    }
    if (minorSpeakerIds.length > 0) {
      reasons.push("minor_speaker");
    }
  }

  // Quy tắc (b): ≥ 3 lần đổi người nói trong cửa sổ 10 giây
  const switchEvents: Array<{ timeSec: number; segmentId: string }> = [];
  for (let i = 1; i < ordered.length; i++) {
    if (ordered[i].speaker_id !== ordered[i - 1].speaker_id) {
      switchEvents.push({ timeSec: ordered[i].start_sec, segmentId: ordered[i].id });
    }
  }

  const rapidSwitchSet = new Set<string>();
  for (let i = 0; i < switchEvents.length; i++) {
    const windowEnd = switchEvents[i].timeSec + SPEAKER_CONFIDENCE_THRESHOLDS.rapidSwitchWindowSec;
    let count = 1;
    let j = i + 1;
    while (j < switchEvents.length && switchEvents[j].timeSec <= windowEnd) {
      count += 1;
      j += 1;
    }
    if (count >= SPEAKER_CONFIDENCE_THRESHOLDS.rapidSwitchMinCount) {
      for (let k = i; k < j; k++) {
        rapidSwitchSet.add(switchEvents[k].segmentId);
      }
    }
  }
  const rapidSwitchSegmentIds = Array.from(rapidSwitchSet);
  if (rapidSwitchSegmentIds.length > 0) {
    reasons.push("rapid_switches");
  }

  // Quy tắc (c): số người nói > 6
  if (speakerCount > SPEAKER_CONFIDENCE_THRESHOLDS.maxSpeakersCount) {
    reasons.push("too_many_speakers");
  }

  return {
    uncertain: reasons.length > 0,
    reasons,
    speakerCount,
    minorSpeakerIds,
    mergeSuggestions,
    rapidSwitchSegmentIds,
  };
}

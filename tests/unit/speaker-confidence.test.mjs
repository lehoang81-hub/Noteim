import assert from "node:assert/strict";
import test from "node:test";

import {
  analyzeSpeakerConfidence,
  SPEAKER_CONFIDENCE_THRESHOLDS,
} from "../../lib/transcript/speaker-confidence.ts";

test("1. Hội thoại 2 người cân bằng, đổi lượt bình thường -> không đánh dấu chưa chắc", () => {
  const report = analyzeSpeakerConfidence([
    { id: "s1", speaker_id: "SPK_01", start_sec: 0, end_sec: 40 },
    { id: "s2", speaker_id: "SPK_02", start_sec: 40, end_sec: 80 },
    { id: "s3", speaker_id: "SPK_01", start_sec: 80, end_sec: 120 },
  ]);
  assert.equal(report.uncertain, false);
  assert.deepEqual(report.reasons, []);
  assert.equal(report.speakerCount, 2);
});

test("2. Quy tắc (a): người nói < 5% buổi VÀ < 20s -> đánh dấu minor_speaker + gợi ý gộp", () => {
  const report = analyzeSpeakerConfidence([
    { id: "s1", speaker_id: "SPK_01", start_sec: 0, end_sec: 250 },
    { id: "s2", speaker_id: "SPK_02", start_sec: 250, end_sec: 490 },
    // SPK_03 chỉ nói 8s / 498s (~1.6% < 5% và 8s < 20s)
    { id: "s3", speaker_id: "SPK_03", start_sec: 490, end_sec: 498 },
  ]);
  assert.equal(report.uncertain, true);
  assert.ok(report.reasons.includes("minor_speaker"));
  assert.deepEqual(report.minorSpeakerIds, ["SPK_03"]);
  assert.deepEqual(report.mergeSuggestions, [{ fromSpeakerId: "SPK_03", toSpeakerId: "SPK_01" }]);
});

test("3. Biên quy tắc (a): < 5% nhưng >= 20s -> KHÔNG đánh dấu", () => {
  const report = analyzeSpeakerConfidence([
    { id: "s1", speaker_id: "SPK_01", start_sec: 0, end_sec: 600 },
    // SPK_02 nói 25s / 625s = 4% (< 5%) nhưng 25s >= 20s
    { id: "s2", speaker_id: "SPK_02", start_sec: 600, end_sec: 625 },
  ]);
  assert.equal(report.uncertain, false);
});

test("4. Biên quy tắc (a): < 20s nhưng >= 5% -> KHÔNG đánh dấu", () => {
  const report = analyzeSpeakerConfidence([
    { id: "s1", speaker_id: "SPK_01", start_sec: 0, end_sec: 90 },
    // SPK_02 nói 10s / 100s = 10% (>= 5%)
    { id: "s2", speaker_id: "SPK_02", start_sec: 90, end_sec: 100 },
  ]);
  assert.equal(report.uncertain, false);
});

test("5. Quy tắc (b): >= 3 lần đổi người nói trong 10 giây -> đánh dấu rapid_switches", () => {
  const report = analyzeSpeakerConfidence([
    { id: "s1", speaker_id: "SPK_01", start_sec: 0, end_sec: 30 },
    { id: "s2", speaker_id: "SPK_02", start_sec: 31, end_sec: 33 }, // đổi 1 tại t=31
    { id: "s3", speaker_id: "SPK_01", start_sec: 34, end_sec: 36 }, // đổi 2 tại t=34
    { id: "s4", speaker_id: "SPK_02", start_sec: 38, end_sec: 65 }, // đổi 3 tại t=38 (38-31 = 7s <= 10s)
  ]);
  assert.equal(report.uncertain, true);
  assert.ok(report.reasons.includes("rapid_switches"));
  assert.ok(report.rapidSwitchSegmentIds.length >= 3);
});

test("6. Biên quy tắc (b): chỉ 2 lần đổi trong 10 giây -> KHÔNG đánh dấu", () => {
  const report = analyzeSpeakerConfidence([
    { id: "s1", speaker_id: "SPK_01", start_sec: 0, end_sec: 30 },
    { id: "s2", speaker_id: "SPK_02", start_sec: 31, end_sec: 35 }, // đổi 1 tại t=31
    { id: "s3", speaker_id: "SPK_01", start_sec: 36, end_sec: 70 }, // đổi 2 tại t=36
  ]);
  assert.equal(report.uncertain, false);
});

test("7. Quy tắc (c): > 6 người nói (7 người) -> đánh dấu too_many_speakers", () => {
  const segs = Array.from({ length: 7 }, (_, i) => ({
    id: `s${i + 1}`,
    speaker_id: `SPK_0${i + 1}`,
    start_sec: i * 30,
    end_sec: (i + 1) * 30,
  }));
  const report = analyzeSpeakerConfidence(segs);
  assert.equal(report.uncertain, true);
  assert.ok(report.reasons.includes("too_many_speakers"));
  assert.equal(report.speakerCount, 7);
});

test("8. Biên quy tắc (c): đúng 6 người nói -> KHÔNG đánh dấu", () => {
  const segs = Array.from({ length: SPEAKER_CONFIDENCE_THRESHOLDS.maxSpeakersCount }, (_, i) => ({
    id: `s${i + 1}`,
    speaker_id: `SPK_0${i + 1}`,
    start_sec: i * 30,
    end_sec: (i + 1) * 30,
  }));
  const report = analyzeSpeakerConfidence(segs);
  assert.equal(report.uncertain, false);
  assert.equal(report.speakerCount, 6);
});

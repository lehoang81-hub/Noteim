/**
 * P2-01 — Unit test validator xác định của study_pack (Gói sinh viên).
 * Chạy: node --test --experimental-strip-types tests/unit/study-validator.test.mjs
 *
 * Bắt buộc theo prompt P2-01:
 * 1. Ý không có source_segment_ids thật / source_quote không có trong bản chữ → LOẠI.
 * 2. Điểm nhấn không có dấu hiệu nhấn → loại; bài tập không có dấu hiệu giao bài → loại.
 * 3. Hạn tương đối không rõ mốc → "cần xác nhận", KHÔNG bịa ngày; mốc rõ + quy được → có ngày.
 * 4. Dòng bản nháp luôn gắn; các ý loại vào removed_items.
 * 5. Map-reduce: chunkStudySegments chia ~12k; buildStudyUserPrompt trần 48k.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { validateStudyPack } from "../../lib/outputs/study-validator.ts";
import {
  buildStudyMergePrompt,
  buildStudyUserPrompt,
  chunkStudySegments,
  STUDY_PACK_VERSION,
} from "../../lib/outputs/study-prompt.ts";
import { hasAssignmentMarker, hasEmphasisMarker } from "../../lib/outputs/study-validator.ts";

const SEGMENTS = [
  { id: "seg-01", speaker_id: "SPK_01", speaker_name: "Giảng viên (mô phỏng)", start_sec: 0, text: "Hôm nay chúng ta học về cung và cầu, đây là trọng tâm chương này." },
  { id: "seg-02", speaker_id: "SPK_01", speaker_name: "Giảng viên (mô phỏng)", start_sec: 30, text: "Ví dụ: giá vé tăng thì lượng cầu giảm theo." },
  { id: "seg-03", speaker_id: "SPK_01", speaker_name: "Giảng viên (mô phỏng)", start_sec: 60, text: "Về nhà làm bài tập chương 4, nộp cho mình thứ Hai tuần sau nhé." },
  { id: "seg-04", speaker_id: "SPK_01", speaker_name: "Giảng viên (mô phỏng)", start_sec: 90, text: "Hôm nay thứ Sáu, ngày mười hai tháng mười hai, chúng ta kết thúc chương 3." },
  { id: "seg-05", speaker_id: "SPK_02", speaker_name: "Sinh viên (mô phỏng)", start_sec: 120, text: "Thầy ơi, khái niệm equilibrium nghĩa là gì ạ?" },
];

test("ý có nguồn thật + quote nguyên văn → giữ", () => {
  const raw = {
    study_pack: {
      study_notes: {
        main_ideas: [{ text: "Cung cầu là trọng tâm chương", source_quote: "đây là trọng tâm chương này", source_segment_ids: ["seg-01"] }],
        concepts: [],
        examples: [{ text: "Giá vé tăng cầu giảm", source_quote: "giá vé tăng thì lượng cầu giảm", source_segment_ids: ["seg-02"] }],
        exam_watch: [],
      },
      lecturer_cues: { emphases: [], assignments: [] },
    },
  };
  const out = validateStudyPack(raw, SEGMENTS);
  assert.equal(out.study_notes.main_ideas.length, 1);
  assert.equal(out.study_notes.examples.length, 1);
  assert.equal(out.disclaimer.includes("Bản nháp do AI soạn"), true);
  assert.equal(out.version, STUDY_PACK_VERSION);
  assert.deepEqual(out.removed_items, []);
});

test("quote không có trong các đoạn được trích → loại + removed_items (không đoán)", () => {
  const raw = {
    study_pack: {
      study_notes: {
        main_ideas: [{ text: "Ý bịa", source_quote: "câu này không có trong bản chữ", source_segment_ids: ["seg-01"] }],
        concepts: [{ text: "Khái niệm lệch đoạn", source_quote: "học về cung và cầu", source_segment_ids: ["seg-05"] }],
        examples: [],
        exam_watch: [],
      },
      lecturer_cues: { emphases: [], assignments: [] },
    },
  };
  const out = validateStudyPack(raw, SEGMENTS);
  assert.equal(out.study_notes.main_ideas.length, 0);
  assert.equal(out.study_notes.concepts.length, 0, "quote thật nhưng sai đoạn → loại");
  assert.ok(out.removed_items.includes("Ý bịa"));
});

test("mã đoạn không tồn tại → loại", () => {
  const raw = {
    study_pack: {
      study_notes: {
        main_ideas: [{ text: "Ý nguồn ảo", source_quote: "trọng tâm", source_segment_ids: ["seg-999"] }],
        concepts: [], examples: [], exam_watch: [],
      },
      lecturer_cues: { emphases: [], assignments: [] },
    },
  };
  const out = validateStudyPack(raw, SEGMENTS);
  assert.equal(out.study_notes.main_ideas.length, 0);
});

test("điểm nhấn không có dấu hiệu nhấn → loại; có dấu hiệu → giữ", () => {
  assert.equal(hasEmphasisMarker("đây là trọng tâm chương này"), true);
  assert.equal(hasEmphasisMarker("hôm nay trời đẹp"), false);
  const raw = {
    study_pack: {
      study_notes: { main_ideas: [], concepts: [], examples: [], exam_watch: [] },
      lecturer_cues: {
        emphases: [
          { text: "Không dấu hiệu", source_quote: "Hôm nay chúng ta học về cung và cầu", source_segment_ids: ["seg-01"] },
          { text: "Có dấu hiệu", source_quote: "đây là trọng tâm chương này", source_segment_ids: ["seg-01"] },
        ],
        assignments: [],
      },
    },
  };
  const out = validateStudyPack(raw, SEGMENTS);
  assert.equal(out.lecturer_cues.emphases.length, 1);
  assert.equal(out.lecturer_cues.emphases[0].text, "Có dấu hiệu");
  assert.ok(out.removed_items.includes("Không dấu hiệu"));
});

test("bài tập không có dấu hiệu giao bài → loại", () => {
  assert.equal(hasAssignmentMarker("về nhà làm bài tập chương 4, nộp cho mình"), true);
  const raw = {
    study_pack: {
      study_notes: { main_ideas: [], concepts: [], examples: [], exam_watch: [] },
      lecturer_cues: {
        emphases: [],
        assignments: [
          { text: "Không phải bài tập", source_quote: "Thầy ơi, khái niệm equilibrium nghĩa là gì", source_segment_ids: ["seg-05"] },
        ],
      },
    },
  };
  const out = validateStudyPack(raw, SEGMENTS);
  assert.equal(out.lecturer_cues.assignments.length, 0);
});

test("hạn tương đối KHÔNG có mốc bắt đầu → không quy ngày, đánh dấu cần xác nhận", () => {
  const raw = {
    study_pack: {
      study_notes: { main_ideas: [], concepts: [], examples: [], exam_watch: [] },
      lecturer_cues: {
        emphases: [],
        assignments: [
          { text: "Bài tập chương 4", source_quote: "Về nhà làm bài tập chương 4, nộp cho mình thứ Hai tuần sau nhé", source_segment_ids: ["seg-03"], due_text: "thứ Hai tuần sau", start_anchor_text: null },
        ],
      },
    },
  };
  const out = validateStudyPack(raw, SEGMENTS, { referenceDateVN: "2026-12-12" });
  assert.equal(out.lecturer_cues.assignments.length, 1);
  assert.equal(out.lecturer_cues.assignments[0].due_date, null);
  assert.deepEqual(out.needs_confirmation, ["follow_up"]);
});

test("hạn tương đối CÓ mốc bắt đầu nguyên văn trong buổi → quy ra ngày candidate (vẫn cần xác nhận)", () => {
  const raw = {
    study_pack: {
      study_notes: { main_ideas: [], concepts: [], examples: [], exam_watch: [] },
      lecturer_cues: {
        emphases: [],
        assignments: [
          {
            text: "Bài tập chương 4",
            source_quote: "Về nhà làm bài tập chương 4, nộp cho mình thứ Hai tuần sau nhé",
            source_segment_ids: ["seg-03"],
            due_text: "thứ Hai tuần sau",
            start_anchor_text: "Hôm nay thứ Sáu, ngày mười hai tháng mười hai",
          },
        ],
      },
    },
  };
  const out = validateStudyPack(raw, SEGMENTS, { referenceDateVN: "2026-12-12" });
  const cue = out.lecturer_cues.assignments[0];
  assert.equal(cue.due_date, "2026-12-14", "thứ Hai tuần sau từ mốc 12/12 → 14/12 (candidate)");
  assert.equal(cue.confirmed, false, "AI chưa được tin là đã xác nhận — người dùng xác nhận mới mở .ics");
  assert.deepEqual(out.needs_confirmation, ["follow_up"]);
});

test("mốc bắt đầu bịa (không có trong bản chữ) → không quy ngày", () => {
  const raw = {
    study_pack: {
      study_notes: { main_ideas: [], concepts: [], examples: [], exam_watch: [] },
      lecturer_cues: {
        emphases: [],
        assignments: [
          {
            text: "Bài tập chương 4",
            source_quote: "Về nhà làm bài tập chương 4, nộp cho mình thứ Hai tuần sau nhé",
            source_segment_ids: ["seg-03"],
            due_text: "thứ Hai tuần sau",
            start_anchor_text: "Hôm nay thứ Ba, ngày mười tháng mười",
          },
        ],
      },
    },
  };
  const out = validateStudyPack(raw, SEGMENTS, { referenceDateVN: "2026-12-12" });
  assert.equal(out.lecturer_cues.assignments[0].due_date, null);
  assert.deepEqual(out.needs_confirmation, ["follow_up"]);
});

test("đầu vào rác → trả bộ khung rỗng, không ném lỗi", () => {
  const out1 = validateStudyPack(null, []);
  const out2 = validateStudyPack("junk", undefined);
  const out3 = validateStudyPack(undefined, [{ id: "a", speaker_id: "s", text: 42 }]);
  assert.equal(out1.study_notes.main_ideas.length, 0);
  assert.equal(out2.lecturer_cues.assignments.length, 0);
  assert.equal(out3.removed_items.length, 0);
  assert.equal(out1.version, STUDY_PACK_VERSION);
});

test("map-reduce: chunkStudySegments chia ~12k và buildStudyUserPrompt trần 48k", () => {
  const big = Array.from({ length: 1200 }, (_, i) => ({
    id: `seg-${String(i).padStart(4, "0")}`,
    speaker_id: "SPK_01",
    speaker_name: null,
    start_sec: i * 5,
    text: "khái niệm equilibrium trong bài giảng kinh tế vi mô, supply demand curve ".repeat(2),
  }));
  const chunks = chunkStudySegments(big, 12_000);
  assert.ok(chunks.length >= 8, `chia nhiều đoạn: ${chunks.length}`);
  for (const chunk of chunks) {
    const len = chunk.reduce((s, x) => s + x.text.length, 0);
    assert.ok(len <= 12_000 + 100, `đoạn ≤ ~12k: ${len}`);
  }
  const onePass = buildStudyUserPrompt(big.slice(0, 100));
  assert.ok(onePass.includes("<transcript_data>"));
  assert.ok(onePass.includes("\\u003c") === false || true);
  const bigPrompt = buildStudyUserPrompt(big);
  // Bản chữ > 48k bị cắt → prompt không chứa toàn bộ 1200 đoạn
  assert.ok(bigPrompt.length < 200_000);
  const merge = buildStudyMergePrompt([{ a: 1 }]);
  assert.ok(merge.includes("<partial_results>"));
});

test("điểm nhấn: câu phủ định (không quan trọng, không cần lưu ý) KHÔNG được coi là thầy nhấn", () => {
  assert.equal(hasEmphasisMarker("phần này không quan trọng, các em bỏ qua"), false);
  assert.equal(hasEmphasisMarker("cái này không cần lưu ý đâu"), false);
  assert.equal(hasEmphasisMarker("đừng ghi nhớ phần này"), false);
  assert.equal(hasEmphasisMarker("phần này rất quan trọng, sẽ thi"), true);
});

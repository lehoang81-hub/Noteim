import assert from "node:assert/strict";
import test from "node:test";

import {
  MERGE_CONFIG,
  mergeTranscriptSegments,
  paginateMergedTranscript,
} from "../../lib/transcript/merge.ts";
import {
  analyzeTranscriptStability,
  isTimestampUnstable,
  MCP_SPEAKER_UNSTABLE_NOTICE,
  STABILITY_CONFIG,
} from "../../lib/transcript/stability.ts";

test("merge.ts: gộp 'C' + 'ó thể' không nuốt chữ, giữ khoảng cách với đoạn bình thường", () => {
  const merged = mergeTranscriptSegments([
    { speaker_id: "SPK_01", start_sec: 1.0, end_sec: 1.3, text: "C" },
    { speaker_id: "SPK_01", start_sec: 1.4, end_sec: 2.0, text: "ó thể đầu tư" },
    { speaker_id: "SPK_01", start_sec: 2.5, end_sec: 3.1, text: "thêm đợt này" },
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].text, "Có thể đầu tư thêm đợt này");
  assert.equal(merged[0].start_sec, 1.0);
  assert.equal(merged[0].end_sec, 3.1);
  assert.equal(merged[0].source_count, 3);

  // Nếu mảnh sau bắt đầu bằng khoảng trắng thì vẫn giữ dấu cách giữa "C" và "ó thể"
  const withSpace = mergeTranscriptSegments([
    { speaker_id: "SPK_01", start_sec: 1.0, end_sec: 1.2, text: "A" },
    { speaker_id: "SPK_01", start_sec: 1.3, end_sec: 1.8, text: " nói đúng rồi" },
  ]);
  assert.equal(withSpace.length, 1);
  assert.equal(withSpace[0].text, "A nói đúng rồi");
});

test("merge.ts: dán đúng mảnh cắt giữa âm tiết, KHÔNG dán từ chỉ có nguyên âm (dữ liệu thật)", () => {
  const glue = (a, b) =>
    mergeTranscriptSegments([
      { speaker_id: "S", start_sec: 0, end_sec: 1, text: a },
      { speaker_id: "S", start_sec: 1.5, end_sec: 2.5, text: b },
    ])[0].text;
  assert.equal(glue("Nh", "ưng mà trong quá trình"), "Nhưng mà trong quá trình");
  assert.equal(glue("Ch", "ị bỏ được phương án hẳn chưa?"), "Chị bỏ được phương án hẳn chưa?");
  assert.equal(glue("B", "ỏ đi xin được"), "Bỏ đi xin được");
  assert.equal(glue("R", "ồi có một số bên"), "Rồi có một số bên");
  assert.equal(glue("Ngh", "ĩ lại đi"), "Nghĩ lại đi");
  // Từ chỉ có nguyên âm là từ thật: phải có dấu cách
  assert.equal(glue("À", "thế ạ."), "À thế ạ.");
  assert.equal(glue("Ừ", "tôi biết"), "Ừ tôi biết");
  assert.equal(glue("Ờ,", "nó."), "Ờ, nó.");
  assert.equal(glue("Dạ", "em nghe"), "Dạ em nghe");
  // Phụ âm đứng riêng nhưng mảnh sau mở bằng phụ âm: không dán
  assert.equal(glue("k", "biết"), "k biết");
  // Chữ cuối của một câu dài vẫn xét theo từ cuối
  assert.equal(glue("Em thấy Nh", "ưng thế"), "Em thấy Nhưng thế");
});

test("merge.ts: cách nhau > 2 giây KHÔNG gộp, khác người KHÔNG gộp, trần 600 ký tự", () => {
  const merged = mergeTranscriptSegments([
    { speaker_id: "SPK_01", start_sec: 0, end_sec: 2, text: "Đoạn một" },
    { speaker_id: "SPK_01", start_sec: 4.1, end_sec: 6, text: "Đoạn hai cách hơn 2 giây" },
    { speaker_id: "SPK_02", start_sec: 6.5, end_sec: 8, text: "Người khác nói ngay sau" },
  ]);
  assert.equal(merged.length, 3);
  assert.equal(merged[0].text, "Đoạn một");
  assert.equal(merged[1].text, "Đoạn hai cách hơn 2 giây");
  assert.equal(merged[2].text, "Người khác nói ngay sau");

  // Trần 600 ký tự
  const chunk350 = "a".repeat(350);
  const capped = mergeTranscriptSegments([
    { speaker_id: "SPK_01", start_sec: 0, end_sec: 1, text: chunk350 },
    { speaker_id: "SPK_01", start_sec: 1.5, end_sec: 2.5, text: chunk350 },
  ]);
  assert.equal(capped.length, 2);
  assert.ok(capped[0].text.length <= MERGE_CONFIG.maxMergedChars);
  assert.ok(capped[1].text.length <= MERGE_CONFIG.maxMergedChars);
});

test("merge.ts + paginateMergedTranscript: phân trang qua nhiều trang không mất và không lặp đoạn", () => {
  const raw = Array.from({ length: 30 }, (_, i) => ({
    speaker_id: i % 2 === 0 ? "SPK_01" : "SPK_02",
    start_sec: i * 5,
    end_sec: i * 5 + 3,
    text: `Đoạn số ${i + 1}: nội dung ghi chú buổi họp chi tiết để kiểm tra phân trang nhiều lượt.`,
  }));
  const merged = mergeTranscriptSegments(raw);
  assert.equal(merged.length, 30);

  const stability = analyzeTranscriptStability(merged);
  const collected = [];
  let offset = 0;
  let pages = 0;
  while (true) {
    const page = paginateMergedTranscript(merged, {
      offset,
      limitChars: 450,
      resolveSpeaker: (id) => id,
      unstableFlags: stability.unstableFlags,
    });
    assert.equal(page.total_segments, merged.length);
    for (const seg of page.segments) {
      collected.push(seg.text);
    }
    pages += 1;
    if (page.next_offset === null) {
      assert.equal(page.truncated, false);
      break;
    }
    assert.equal(page.truncated, true);
    assert.ok(page.next_offset > offset);
    offset = page.next_offset;
    assert.ok(pages < 100, "Phân trang không được lặp vô hạn");
  }

  assert.ok(pages >= 4, `Phải đi qua nhiều trang (được ${pages})`);
  assert.equal(collected.length, merged.length);
  assert.deepEqual(
    collected,
    merged.map((m) => m.text),
  );
});

test("stability.ts: buổi sạch không có cờ, buổi 20 đoạn xen kẽ 3 người trong 10 giây có cờ & reliability low", () => {
  // Buổi sạch: 2 người nói rõ ràng cách nhau 12 giây mỗi lượt
  const cleanMerged = mergeTranscriptSegments([
    { speaker_id: "SPK_01", start_sec: 0, end_sec: 8, text: "Chào anh, hôm nay ta trao đổi về hợp đồng căn hộ." },
    { speaker_id: "SPK_02", start_sec: 12, end_sec: 22, text: "Vâng, anh muốn xem lại điều khoản thanh toán đợt hai." },
    { speaker_id: "SPK_01", start_sec: 25, end_sec: 35, text: "Em sẽ gửi lại bảng tính chi tiết cho anh trong tuần này." },
    { speaker_id: "SPK_02", start_sec: 40, end_sec: 50, text: "Cảm ơn em, hẹn gặp lại sáng thứ Bảy tuần này." },
  ]);
  const cleanReport = analyzeTranscriptStability(cleanMerged);
  assert.equal(cleanReport.unstableCount, 0);
  assert.equal(cleanReport.reliability, "ok");
  assert.equal(cleanReport.unstableFlags.some(Boolean), false);
  assert.equal(isTimestampUnstable(cleanMerged, cleanReport, 25), false);
  assert.equal(isTimestampUnstable(cleanMerged, cleanReport, null), null);

  // Buổi nhiễu: 20 đoạn xen kẽ 3 người trong 10 giây (mô phỏng fixture)
  const speakers = ["SPK_01", "SPK_02", "SPK_03"];
  const noisyRaw = Array.from({ length: 20 }, (_, i) => ({
    speaker_id: speakers[i % 3],
    start_sec: i * 0.5,
    end_sec: i * 0.5 + 0.4,
    text: i % 2 === 0 ? "Ừ đúng rồi" : "Chờ chút nhé",
  }));
  const noisyMerged = mergeTranscriptSegments(noisyRaw);
  const noisyReport = analyzeTranscriptStability(noisyMerged);
  assert.equal(noisyReport.reliability, "low");
  assert.ok(noisyReport.unstableRatio > STABILITY_CONFIG.lowReliabilityRatio);
  assert.equal(noisyReport.unstableFlags.every(Boolean), true);
  assert.equal(isTimestampUnstable(noisyMerged, noisyReport, 4), true);

  // Kiểm điều kiện (b) riêng: chỉ 2 lần đổi người (< 4), nhưng có 3 đoạn ngắn <= 3 từ xen kẽ A-B-A trong 10s
  const shortAlternating = mergeTranscriptSegments([
    { speaker_id: "SPK_01", start_sec: 0, end_sec: 1, text: "Ừ nhỉ" },
    { speaker_id: "SPK_02", start_sec: 2, end_sec: 3, text: "Đúng rồi" },
    { speaker_id: "SPK_01", start_sec: 4, end_sec: 5, text: "Ok luôn" },
  ]);
  const shortReport = analyzeTranscriptStability(shortAlternating);
  assert.equal(shortReport.unstableCount, 3);
  assert.equal(shortReport.reliability, "low");

  // Không ném lỗi khi MCP_SPEAKER_UNSTABLE_NOTICE kiểm tra tĩnh không chứa placeholder động
  assert.ok(MCP_SPEAKER_UNSTABLE_NOTICE.includes("speaker_unstable"));
  assert.ok(MCP_SPEAKER_UNSTABLE_NOTICE.includes("chưa rõ ai nói"));
});

test("merge.ts & stability.ts: không bao giờ ném lỗi với mảng rỗng, 1 đoạn, start_sec âm/NaN/lộn xộn, và 10.000 đoạn", () => {
  assert.deepEqual(mergeTranscriptSegments([]), []);
  assert.deepEqual(mergeTranscriptSegments(null), []);
  assert.deepEqual(mergeTranscriptSegments(undefined), []);

  const emptyRep = analyzeTranscriptStability([]);
  assert.equal(emptyRep.reliability, "ok");
  assert.equal(emptyRep.unstableCount, 0);

  const single = mergeTranscriptSegments([{ speaker_id: "SPK_01", start_sec: -5, end_sec: -10, text: "Một đoạn duy nhất" }]);
  assert.equal(single.length, 1);
  assert.equal(single[0].start_sec, 0);
  const singleRep = analyzeTranscriptStability(single);
  assert.equal(singleRep.reliability, "ok");

  // start_sec thiếu / NaN / âm / lộn xộn
  const messy = mergeTranscriptSegments([
    { speaker_id: "SPK_02", start_sec: 30, end_sec: 20, text: "Đảo mốc" },
    { speaker_id: "SPK_01", start_sec: Number.NaN, end_sec: undefined, text: "Thiếu mốc" },
    { speaker_id: "SPK_03", start_sec: -3, end_sec: 1, text: "Âm" },
    { speaker_id: "SPK_02", start_sec: 2, end_sec: 3, text: "Bình thường" },
  ]);
  const messyRep = analyzeTranscriptStability(messy);
  assert.equal(messyRep.totalSegments, messy.length);

  // Hiệu năng 10.000 đoạn
  const started = Date.now();
  const tenK = Array.from({ length: 10_000 }, (_, i) => ({
    speaker_id: i % 2 === 0 ? "SPK_01" : "SPK_02",
    start_sec: i * 4,
    end_sec: i * 4 + 2,
    text: `Câu thoại dài hơn ba từ thứ ${i} trong buổi họp rất dài`,
  }));
  const merged10k = mergeTranscriptSegments(tenK);
  const rep10k = analyzeTranscriptStability(merged10k);
  const elapsedMs = Date.now() - started;
  assert.equal(merged10k.length, 10_000);
  assert.equal(rep10k.reliability, "ok");
  assert.equal(rep10k.unstableCount, 0);
  assert.ok(elapsedMs < 1000, `Xử lý 10.000 đoạn quá chậm: ${elapsedMs}ms`);
});

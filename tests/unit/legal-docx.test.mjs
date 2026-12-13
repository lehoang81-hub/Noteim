import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";

import { LAWYER_DRAFT_DISCLAIMER_VI } from "../../lib/lawyer/types.ts";
import { buildClientLetterDocx, buildLegalMinutesDocx } from "../../lib/export/docx/legal.ts";

/** Giải nén gọn entry text/document.xml từ buffer .docx (đối chiếu clinical-docx test). */
function extractZipEntryUtf8(buffer, entryName) {
  const signature = 0x04034b50;
  let offset = 0;
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  while (offset + 30 <= buffer.length) {
    if (view.getUint32(offset, true) !== signature) {
      offset += 1;
      continue;
    }
    const method = view.getUint16(offset + 8, true);
    const compressedSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const name = new TextDecoder().decode(buffer.subarray(offset + 30, offset + 30 + nameLen));
    const dataStart = offset + 30 + nameLen + extraLen;
    const data = buffer.subarray(dataStart, dataStart + compressedSize);
    if (name === entryName) {
      if (method === 0) return new TextDecoder().decode(data);
      if (method === 8) {
        const inflated = inflateRawSync(data);
        return new TextDecoder().decode(inflated);
      }
      return null;
    }
    offset = dataStart + compressedSize;
  }
  return null;
}

const MINUTES_DATA = {
  disclaimer: LAWYER_DRAFT_DISCLAIMER_VI,
  case_info: [{ text: "vụ tranh chấp hợp đồng thuê mặt bằng", source_segment_ids: ["seg-00"], needs_confirmation: [] }],
  parties: [{ name: "bên thuê", role: "Bên thuê mặt bằng", source_segment_ids: ["seg-00"], needs_confirmation: [] }],
  matter_summary: [{ text: "bên thuê đã thanh toán tiền đặt cọc 120 triệu đồng", source_segment_ids: ["seg-00"], needs_confirmation: [] }],
  client_questions: [{ text: "cần chuẩn bị gì", source_segment_ids: ["seg-03"], needs_confirmation: [] }],
  advice_given: [
    { text: "chuẩn bị hợp đồng gốc", source_segment_ids: ["seg-04"], needs_confirmation: [] },
    { text: null, source_quote: "lời gốc", source_segment_ids: ["seg-04"], needs_confirmation: ["numbers"] },
  ],
  documents_mentioned: [{ text: "hợp đồng gốc", source_segment_ids: ["seg-04"], needs_confirmation: [] }],
  tasks: [{ task: "chuẩn bị hợp đồng gốc", owner: "anh khách", source_segment_ids: ["seg-04"], needs_confirmation: [] }],
  risk_flags: [{ quote: "cam kết bồi thường và phạt vi phạm bằng 5%", source_segment_ids: ["seg-02"] }],
  needs_confirmation: [],
  removed_ungrounded_parties: [],
  reviewed_by_lawyer: false,
  reviewed_at: null,
};

const LETTER_DATA = {
  disclaimer: LAWYER_DRAFT_DISCLAIMER_VI,
  greeting: "Kính gửi anh/chị,",
  paragraphs: [{ text: "Buổi làm việc đã thống nhất các nội dung về vụ việc.", source_segment_ids: ["seg-00"], needs_confirmation: [] }],
  preparations: [{ text: "hợp đồng gốc và hóa đơn tiền cọc", source_segment_ids: ["seg-04"], needs_confirmation: [] }],
  needs_confirmation: [],
};

describe("Xuất Word Gói luật sư (Phase 1.7b)", () => {
  it("biên bản tư vấn: có dòng bản nháp ở đầu và chân trang, đủ các mục, khối rủi ro, không XML rác", async () => {
    const buf = await buildLegalMinutesDocx({ dateLabel: "14/12/2026", lawyerName: "LS. Lê Hoàng", data: MINUTES_DATA });
    assert.ok(buf.length > 1000);
    const xml = extractZipEntryUtf8(buf, "word/document.xml");
    assert.ok(xml);
    assert.ok(xml.includes("LƯU Ý BẢN NHÁP"));
    assert.ok(xml.includes("BẢN NHÁP BIÊN BẢN TƯ VẤN"));
    assert.ok(xml.includes("2. Các bên"));
    assert.ok(xml.includes("bên thuê"));
    assert.ok(xml.includes("120 triệu"));
    assert.ok(xml.includes("RỦI RO CẦN LUẬT SƯ KIỂM"));
    assert.ok(xml.includes("cam kết bồi thường"));
    assert.ok(xml.includes(LAWYER_DRAFT_DISCLAIMER_VI));
    // Chân trang cũng có disclaimer
    const footer = extractZipEntryUtf8(buf, "word/footer1.xml");
    assert.ok(footer && footer.includes(LAWYER_DRAFT_DISCLAIMER_VI));
  });

  it("thư gửi khách: lời chào, đoạn nội dung, phần chuẩn bị và dòng bản nháp", async () => {
    const buf = await buildClientLetterDocx({ dateLabel: "14/12/2026", lawyerName: "LS. Lê Hoàng", data: LETTER_DATA });
    assert.ok(buf.length > 1000);
    const xml = extractZipEntryUtf8(buf, "word/document.xml");
    assert.ok(xml);
    assert.ok(xml.includes("THƯ TÓM TẮT GỬI KHÁCH"));
    assert.ok(xml.includes("Kính gửi anh/chị,"));
    assert.ok(xml.includes("hợp đồng gốc và hóa đơn tiền cọc"));
    assert.ok(xml.includes("Trân trọng,"));
    assert.ok(xml.includes(LAWYER_DRAFT_DISCLAIMER_VI));
  });

  it("mục rỗng in rõ chưa được nhắc, không ném lỗi với dữ liệu thiếu", async () => {
    const emptyMinutes = { ...MINUTES_DATA, case_info: [], parties: [], matter_summary: [], tasks: [], risk_flags: [] };
    const buf = await buildLegalMinutesDocx({ dateLabel: "x", lawyerName: null, data: emptyMinutes });
    const xml = extractZipEntryUtf8(buf, "word/document.xml");
    assert.ok(xml.includes("Không được nhắc trong buổi làm việc"));
    assert.ok(!xml.includes("undefined"));
  });
});

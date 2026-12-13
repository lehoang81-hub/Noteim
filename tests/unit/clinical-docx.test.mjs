import assert from "node:assert/strict";
import test from "node:test";
import zlib from "node:zlib";

import { DOCTOR_DRAFT_DISCLAIMER_VI } from "../../lib/doctor/types.ts";
import {
  buildPatientInstructionsDocx,
  buildSoapNoteDocx,
} from "../../lib/export/docx/clinical.ts";

function extractZipEntryUtf8(zipBuf, targetName) {
  let eocdOffset = -1;
  for (let i = zipBuf.length - 22; i >= Math.max(0, zipBuf.length - 65557); i -= 1) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  assert.ok(eocdOffset >= 0, "File .docx không phải ZIP hợp lệ");

  const cdEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  let pos = zipBuf.readUInt32LE(eocdOffset + 16);

  for (let idx = 0; idx < cdEntries; idx += 1) {
    assert.equal(zipBuf.readUInt32LE(pos), 0x02014b50);
    const method = zipBuf.readUInt16LE(pos + 10);
    const compSize = zipBuf.readUInt32LE(pos + 20);
    const nameLen = zipBuf.readUInt16LE(pos + 28);
    const extraLen = zipBuf.readUInt16LE(pos + 30);
    const commentLen = zipBuf.readUInt16LE(pos + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(pos + 42);
    const name = zipBuf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");

    if (name === targetName) {
      const lNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
      const lExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
      const compData = zipBuf.subarray(dataStart, dataStart + compSize);
      if (method === 0) return compData.toString("utf8");
      if (method === 8) return zlib.inflateRawSync(compData).toString("utf8");
      throw new Error(`Unsupported zip method: ${method}`);
    }

    pos += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error(`Không tìm thấy ${targetName} trong .docx`);
}

test("buildSoapNoteDocx tạo file Word hợp lệ, có disclaimer đầu/cuối, dị ứng nổi bật và mục trống đúng chữ", async () => {
  const buf = await buildSoapNoteDocx({
    dateLabel: "13/12/2026",
    doctorName: "BS. Minh",
    data: {
      disclaimer: DOCTOR_DRAFT_DISCLAIMER_VI,
      ly_do_kham: [
        { text: "Sốt 38,5 độ 2 ngày", source_quote: "Sốt 38,5 độ", source_segment_ids: ["seg-1"], needs_confirmation: [] },
      ],
      benh_su: [],
      tien_su_di_ung: {
        has_allergy_mention: true,
        items: [
          {
            text: "Dị ứng Penicillin",
            source_quote: "Dị ứng Penicillin",
            source_segment_ids: ["seg-2"],
            needs_confirmation: ["allergy"],
          },
        ],
      },
      thuoc_dang_dung: [],
      kham_xet_nghiem: {
        chu_quan: [],
        khach_quan: [
          {
            text: null,
            source_quote: "Đo huyết áp 140/90",
            source_segment_ids: ["seg-3"],
            needs_confirmation: ["numbers"],
          },
        ],
      },
      danh_gia: [],
      ke_hoach: [
        { text: "Paracetamol 500mg", source_quote: null, source_segment_ids: ["seg-3"], needs_confirmation: [] },
      ],
      needs_confirmation: ["allergy", "numbers"],
      removed_ungrounded_meds: [],
    },
  });

  assert.ok(Buffer.isBuffer(buf) && buf.length > 1000);
  assert.equal(buf.readUInt32LE(0), 0x04034b50);

  const docXml = extractZipEntryUtf8(buf, "word/document.xml");
  assert.ok(docXml.includes(DOCTOR_DRAFT_DISCLAIMER_VI), "Thiếu disclaimer ở đầu trang");
  assert.ok(docXml.includes("Dị ứng Penicillin"), "Thiếu nội dung dị ứng");
  assert.ok(docXml.includes("Không được nhắc trong buổi khám"), "Thiếu chữ mục trống");
  assert.ok(docXml.includes("Cần bác sĩ kiểm tra lại từ bản ghi âm"), "Thiếu cảnh báo giá trị null");

  const footerXml = extractZipEntryUtf8(buf, "word/footer1.xml");
  assert.ok(footerXml.includes(DOCTOR_DRAFT_DISCLAIMER_VI), "Thiếu disclaimer ở chân trang");
});

test("buildPatientInstructionsDocx tạo file Word hợp lệ, có bảng thuốc, tái khám và disclaimer", async () => {
  const buf = await buildPatientInstructionsDocx({
    dateLabel: "13/12/2026",
    data: {
      disclaimer: DOCTOR_DRAFT_DISCLAIMER_VI,
      thuoc: [
        {
          ten_thuoc: "Paracetamol",
          lieu_dung: null,
          cach_dung: "Uống sau ăn",
          so_ngay: "5 ngày",
          source_segment_ids: ["seg-3"],
          needs_confirmation: ["numbers"],
        },
      ],
      can_kieng: [{ text: "Kiêng đồ lạnh", source_quote: null, source_segment_ids: ["seg-4"], needs_confirmation: [] }],
      dau_hieu_can_di_kham_ngay: [],
      tai_kham: {
        date_iso: "2026-12-25",
        date_text: "25/12/2026",
        confirmed: true,
        note: "Mang đơn cũ",
        source_segment_ids: ["seg-4"],
        needs_confirmation: [],
      },
      needs_confirmation: ["numbers"],
      removed_ungrounded_meds: [],
    },
  });

  assert.ok(Buffer.isBuffer(buf) && buf.length > 1000);
  const docXml = extractZipEntryUtf8(buf, "word/document.xml");
  assert.ok(docXml.includes(DOCTOR_DRAFT_DISCLAIMER_VI));
  assert.ok(docXml.includes("Paracetamol"));
  assert.ok(docXml.includes("Cần bác sĩ kiểm tra lại từ bản ghi âm"));
  assert.ok(docXml.includes("25/12/2026"));
  assert.ok(docXml.includes("Không được nhắc trong buổi khám"));

  const footerXml = extractZipEntryUtf8(buf, "word/footer1.xml");
  assert.ok(footerXml.includes(DOCTOR_DRAFT_DISCLAIMER_VI));
});

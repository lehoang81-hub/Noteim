/**
 * Kiểm thử đơn vị P3-02 — xuất Word (.docx) hồ sơ nhu cầu KTS (`lib/export/docx/needs.ts`).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inflateRawSync } from "node:zlib";

import { KTS_DRAFT_DISCLAIMER_VI, KTS_EXPORT_DISCLAIMER_VI } from "../../lib/kts/types.ts";
import { applyNeedsFieldEdit } from "../../lib/kts/review-validation.ts";
import { buildNeedsProfileDocx } from "../../lib/export/docx/needs.ts";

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
      if (method === 8) return new TextDecoder().decode(inflateRawSync(data));
      return null;
    }
    offset = dataStart + compressedSize;
  }
  return null;
}

function makeProfile(overrides = {}) {
  return {
    disclaimer: KTS_DRAFT_DISCLAIMER_VI,
    members: {
      elders: 2,
      adults: 2,
      kidsUnder10: 1,
      kidsOver10: null,
      helper: null,
      workFromHome: 1,
      pets: 1,
    },
    member_roles: [{ label: "Chị Lan", relation: "vợ", decision_role: "quyết" }],
    daily: { wake: "h530", cook: "2", dish: "fried", nightWake: "elders" },
    priorities: [{ label: "Thông thoáng đón gió", key: "thongThoang" }],
    spaces: [{ key: "goAmToiGian", label: "Phòng khách gỗ ấm", stance: "like" }],
    budget: {
      total_vnd: 4_500_000_000,
      category_hints_vnd: [{ key: "phanTho", label: "Phần thô", amount_vnd: 2_000_000_000 }],
      cut_first: "sanVuon",
    },
    notes: {
      not_accept: "Không làm cầu thang quá dốc",
      current_home: "Nhà cũ ẩm thấp",
    },
    site: {
      stated_facts: [{ text: "Lô đất 5x20m hướng Đông Nam" }],
      needs_verification: ["sổ đỏ", "quy hoạch 1/500"],
    },
    conflicts: [
      {
        topic: "Bếp mở hay kín",
        positions: [
          { who: "Chị Lan", wants: "Bếp mở cho thoáng" },
          { who: "Bà nội", wants: "Bếp kín khỏi mùi" },
        ],
      },
    ],
    field_status: {
      "members.adults": "ai_extracted",
      "budget.total_vnd": "ai_extracted",
      "notes.not_accept": "ai_extracted",
    },
    evidence_index: {
      "members.adults": { quote: "Nhà có hai vợ chồng trẻ", timestamp_sec: 15, speaker: "Chị Lan", speaker_named: true },
      "budget.total_vnd": { quote: "Tầm bốn tỷ rưỡi quay đầu", timestamp_sec: 85, speaker: null, speaker_named: false },
      "notes.not_accept": { quote: "Cầu thang đừng dốc quá", timestamp_sec: 125, speaker: "Chị Lan", speaker_named: true },
    },
    speaker_reliability: "ok",
    removed_fields: [],
    reviewed_at: "2026-12-14T10:30:00.000Z",
    reviewed_by: "00000000-0000-4000-8000-000000000001",
    ...overrides,
  };
}

describe("P3-02: buildNeedsProfileDocx", () => {
  it("có dòng bản nháp ở đầu và chân trang, evidence, trạng thái trường, nhãn KTS đã xem lại và không cụm cấm", async () => {
    const buf = await buildNeedsProfileDocx({ dateLabel: "14/12/2026", data: makeProfile() });
    assert.ok(buf.length > 1000);
    const xml = extractZipEntryUtf8(buf, "word/document.xml");
    assert.ok(xml);
    assert.ok(xml.includes("Bản nháp do AI soạn từ bản ghi âm, hãy đối chiếu với khách"));
    assert.ok(xml.includes(KTS_EXPORT_DISCLAIMER_VI));
    assert.ok(xml.includes("KTS đã xem lại lúc"));
    assert.ok(xml.includes("Nhà có hai vợ chồng trẻ"));
    assert.ok(xml.includes("chưa đặt tên"));
    assert.ok(xml.includes("[Máy trích]"));
    assert.ok(xml.includes("sổ đỏ, quy hoạch 1/500"));
    assert.ok(xml.includes("Bếp mở hay kín"));
    assert.ok(!xml.toLowerCase().includes("đã kiểm tra pháp lý"));
    assert.ok(!xml.toLowerCase().includes("bằng chứng pháp lý"));
    assert.ok(!xml.toLowerCase().includes("đã xác minh"));

    const footer = extractZipEntryUtf8(buf, "word/footer1.xml");
    assert.ok(footer && footer.includes(KTS_EXPORT_DISCLAIMER_VI));
  });

  it("phản ánh giá trị mới sau khi KTS sửa và bỏ nhãn đã xem lại", async () => {
    const edited = applyNeedsFieldEdit(makeProfile(), "budget.total_vnd", 5_200_000_000);
    assert.equal(edited.ok, true);
    if (!edited.ok) return;
    const buf = await buildNeedsProfileDocx({ dateLabel: "14/12/2026", data: edited.data });
    const xml = extractZipEntryUtf8(buf, "word/document.xml");
    assert.ok(xml);
    assert.ok(xml.includes("5.200.000.000"));
    assert.ok(xml.includes("[KTS đã sửa]"));
    assert.ok(xml.includes("Chưa xác nhận xem lại"));
    assert.ok(!xml.includes("KTS đã xem lại lúc"));
  });
});

/**
 * Kiểm thử đơn vị P3-02 — bộ kiểm tra & áp dụng sửa từng trường hồ sơ nhu cầu KTS
 * (`lib/kts/review-validation.ts` và `lib/kts/review-types.ts`).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { KTS_DRAFT_DISCLAIMER_VI } from "../../lib/kts/types.ts";
import { hasArchitectEdits, readReviewMeta } from "../../lib/kts/review-types.ts";
import { applyNeedsFieldEdit } from "../../lib/kts/review-validation.ts";

function sampleProfile(overrides = {}) {
  return {
    disclaimer: KTS_DRAFT_DISCLAIMER_VI,
    members: {
      elders: 2,
      adults: 2,
      kidsUnder10: 1,
      kidsOver10: 0,
      helper: null,
      workFromHome: 1,
      pets: 1,
    },
    member_roles: [
      { label: "Chị Lan", relation: "vợ", decision_role: "quyết" },
      { label: "Anh Minh", relation: "chồng", decision_role: "góp ý" },
    ],
    daily: { wake: "h530", cook: "2", dish: "fried", nightWake: "elders" },
    priorities: [
      { label: "Thoáng mát có gió", key: null },
      { label: "Ánh sáng tự nhiên", key: "anhSangTuNhien" },
    ],
    spaces: [
      { key: null, label: "Phòng bếp", stance: "like" },
    ],
    budget: {
      total_vnd: 4_500_000_000,
      category_hints_vnd: [{ key: null, label: "Phần thô", amount_vnd: 2_000_000_000 }],
      cut_first: "sanVuon",
    },
    notes: {
      not_accept: "Không làm cầu thang quá dốc",
      current_home: "Nhà cũ thiếu sáng",
    },
    site: {
      stated_facts: [{ text: "Đất 5x20m hướng Đông Nam" }],
      needs_verification: ["sổ đỏ", "quy hoạch"],
    },
    conflicts: [
      {
        topic: "Bếp",
        positions: [
          { who: "Chị Lan", wants: "Bếp mở" },
          { who: "Bà nội", wants: "Bếp kín" },
        ],
      },
    ],
    field_status: {
      "members.adults": "ai_extracted",
      "daily.wake": "ai_extracted",
      "budget.total_vnd": "ai_extracted",
      "notes.not_accept": "ai_extracted",
    },
    evidence_index: {
      "members.adults": { quote: "Nhà có hai vợ chồng", timestamp_sec: 12, speaker: "Chị Lan", speaker_named: true },
      "budget.total_vnd": { quote: "Ngân sách khoảng bốn tỷ rưỡi", timestamp_sec: 90, speaker: "Anh Minh", speaker_named: true },
      "notes.not_accept": { quote: "Cầu thang đừng dốc quá", timestamp_sec: 120, speaker: "Chị Lan", speaker_named: true },
    },
    speaker_reliability: "ok",
    removed_fields: [],
    reviewed_at: "2026-12-14T10:00:00.000Z",
    reviewed_by: "00000000-0000-4000-8000-000000000001",
    ...overrides,
  };
}

describe("P3-02: applyNeedsFieldEdit — bảng khóa & kiểm tra giá trị", () => {
  it("từ chối giá trị liệt kê ngoài bảng khóa Archi-Flow (daily, cut_first, priorities, spaces, budget)", () => {
    const base = sampleProfile();
    for (const [path, val] of [
      ["daily.wake", "h8"],
      ["daily.cook", "5"],
      ["daily.dish", "boiled"],
      ["daily.nightWake", "adults"],
      ["budget.cut_first", "maiNha"],
      ["priorities[0]", "khongTonTai"],
      ["priorities[0].key", "khongTonTai"],
      ["spaces[0].key", "hienDai"],
      ["spaces[0].stance", "love"],
      ["budget.category_hints_vnd[0].key", "khongCo"],
    ]) {
      const res = applyNeedsFieldEdit(base, path, val);
      assert.equal(res.ok, false, `Phải từ chối ${path}=${String(val)}`);
      if (!res.ok) assert.equal(res.code, "invalid_enum");
    }
  });

  it("chấp nhận giá trị hợp lệ trong bảng khóa và đặt architect_edited + xóa reviewed_at", () => {
    const base = sampleProfile();
    const res = applyNeedsFieldEdit(base, "daily.wake", "h630");
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.changed, true);
    assert.equal(res.data.daily.wake, "h630");
    assert.equal(res.data.field_status["daily.wake"], "architect_edited");
    assert.equal(res.data.reviewed_at, undefined);
    assert.equal(res.data.reviewed_by, undefined);
    assert.equal(hasArchitectEdits(res.data), true);
  });

  it("cấm cụm 'đã kiểm tra pháp lý' và 'bằng chứng pháp lý' kể cả viết hoa và không dấu", () => {
    const base = sampleProfile();
    const badInputs = [
      "Lô đất đã kiểm tra pháp lý xong",
      "ĐÃ KIỂM TRA PHÁP LÝ đầy đủ",
      "Da kiem tra phap ly",
      "Đây là bằng chứng pháp lý cho studio",
      "BANG CHUNG PHAP LY",
      "Đã xác nhận quy hoạch 1/500",
    ];
    for (const text of badInputs) {
      const r1 = applyNeedsFieldEdit(base, "notes.not_accept", text);
      assert.equal(r1.ok, false, `Phải chặn: ${text}`);
      if (!r1.ok) assert.equal(r1.code, "forbidden_phrase");

      const r2 = applyNeedsFieldEdit(base, "site.stated_facts[0]", text);
      assert.equal(r2.ok, false, `Phải chặn trên site: ${text}`);
      if (!r2.ok) assert.equal(r2.code, "forbidden_phrase");
    }
  });

  it("từ chối văn bản tự do quá 500 ký tự, số thành viên âm/lẻ/quá 30, số tiền <= 0 hoặc lẻ", () => {
    const base = sampleProfile();
    const tooLong = applyNeedsFieldEdit(base, "notes.not_accept", "a".repeat(501));
    assert.equal(tooLong.ok, false);
    if (!tooLong.ok) assert.equal(tooLong.code, "text_too_long");

    for (const badCount of [-1, 31, 2.5, "abc"]) {
      const r = applyNeedsFieldEdit(base, "members.adults", badCount);
      assert.equal(r.ok, false);
      if (!r.ok) assert.equal(r.code, "invalid_number");
    }

    for (const badMoney of [0, -1000, 12.5, "bon ty"]) {
      const r = applyNeedsFieldEdit(base, "budget.total_vnd", badMoney);
      assert.equal(r.ok, false);
      if (!r.ok) assert.equal(r.code, "invalid_number");
    }
  });

  it("giữ nguyên evidence cũ khi KTS sửa trường và cho phép xóa về null (cũng là architect_edited)", () => {
    const base = sampleProfile();
    const res = applyNeedsFieldEdit(base, "budget.total_vnd", null);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.changed, true);
    assert.equal(res.data.budget.total_vnd, null);
    assert.equal(res.data.field_status["budget.total_vnd"], "architect_edited");
    assert.equal(res.data.evidence_index["budget.total_vnd"].quote, "Ngân sách khoảng bốn tỷ rưỡi");
    assert.equal(res.data.reviewed_at, undefined);
  });

  it("sửa trùng giá trị cũ thì không đổi gì (giữ nguyên field_status và reviewed_at)", () => {
    const base = sampleProfile();
    const res = applyNeedsFieldEdit(base, "members.adults", 2);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.changed, false);
    assert.equal(res.data.field_status["members.adults"], "ai_extracted");
    assert.equal(res.data.reviewed_at, "2026-12-14T10:00:00.000Z");
    assert.equal(readReviewMeta(res.data).reviewed_at, "2026-12-14T10:00:00.000Z");
  });

  it("từ chối đường dẫn lạ hoặc vượt chỉ số mảng", () => {
    const base = sampleProfile();
    for (const badPath of ["reviewed_at", "field_status.adults", "members.unknown", "priorities[9]", "notes.other"]) {
      const res = applyNeedsFieldEdit(base, badPath, "abc");
      assert.equal(res.ok, false, `Phải từ chối path ${badPath}`);
      if (!res.ok) assert.equal(res.code, "invalid_path");
    }
  });
});

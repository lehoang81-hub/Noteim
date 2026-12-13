import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { LAWYER_DRAFT_DISCLAIMER_VI } from "../../lib/lawyer/types.ts";
import {
  buildLegalMaskTable,
  maskClientLetterForMcp,
  maskLegalLedgerForMcp,
  maskLegalMinutesForMcp,
  maskLegalText,
} from "../../lib/outputs/legal-mask.ts";

const MINUTES = {
  disclaimer: LAWYER_DRAFT_DISCLAIMER_VI,
  case_info: [{ text: "anh khách trình bày vụ của bên thuê", source_segment_ids: ["seg-00"], needs_confirmation: [] }],
  parties: [
    { name: "bên thuê", role: "Bên thuê mặt bằng", source_segment_ids: ["seg-00"], needs_confirmation: [] },
    { name: "anh khách", role: "Khách hàng", source_segment_ids: ["seg-00"], needs_confirmation: [] },
  ],
  matter_summary: [],
  client_questions: [],
  advice_given: [{ text: "anh khách chuẩn bị hợp đồng gốc", source_segment_ids: ["seg-04"], needs_confirmation: [] }],
  documents_mentioned: [],
  tasks: [{ task: "chuẩn bị hồ sơ", owner: "bên thuê", source_segment_ids: ["seg-04"], needs_confirmation: [] }],
  risk_flags: [{ quote: "cam kết bồi thường của bên thuê", source_segment_ids: ["seg-02"] }],
  needs_confirmation: [],
  removed_ungrounded_parties: [],
  reviewed_by_lawyer: true,
  reviewed_at: "2026-12-13T10:00:00.000Z",
};

const LEDGER = {
  disclaimer: LAWYER_DRAFT_DISCLAIMER_VI,
  entries: [
    {
      obligation: "bên thuê nộp hồ sơ trong 15 ngày kể từ ngày nhận thông báo",
      owner: "bên thuê",
      deadline_text: "trong 15 ngày kể từ ngày nhận thông báo",
      start_anchor_text: "ngày nhận thông báo",
      deadline_iso: "2026-12-25",
      confirmed: true,
      source_segment_ids: ["seg-03"],
      needs_confirmation: [],
    },
  ],
  needs_confirmation: [],
};

describe("Che tên KH-01 cho MCP của Gói luật sư (bước 5)", () => {
  it("bảng mã ổn định, tên dài hơn gán trước, không có mã khi không có tên", () => {
    const table = buildLegalMaskTable(MINUTES, LEDGER);
    assert.equal(table.length, 2);
    // "anh khách" (9 ký tự) dài hơn "bên thuê" (8 ký tự) -> KH-01
    assert.equal(table[0].code, "KH-01");
    assert.equal(table[0].original, "anh khách");
    assert.equal(table[1].code, "KH-02");
    assert.equal(table[1].original, "bên thuê");

    assert.deepEqual(buildLegalMaskTable(null, { disclaimer: LAWYER_DRAFT_DISCLAIMER_VI, entries: [], needs_confirmation: [] }), []);
    assert.doesNotThrow(() => buildLegalMaskTable(undefined, undefined));
  });

  it("biên bản và sổ hạn đã che tên, nguyên văn câu giữ lại", () => {
    const table = buildLegalMaskTable(MINUTES, LEDGER);
    const maskedMinutes = maskLegalMinutesForMcp(MINUTES, table);
    const text = JSON.stringify(maskedMinutes);
    assert.ok(text.includes("KH-02"), "tên bên thuê phải thành KH-02");
    assert.ok(text.includes("KH-01"), "tên anh khách phải thành KH-01");
    assert.ok(!text.includes("bên thuê"), "không còn tên gốc 'bên thuê'");
    assert.ok(!text.includes("anh khách"), "không còn tên gốc 'anh khách'");
    assert.ok(maskedMinutes.case_info[0].text?.includes("KH-02"));
    assert.ok(maskedMinutes.risk_flags[0].quote.includes("KH-02"));
    assert.equal(maskedMinutes.reviewed_by_lawyer, true);

    const maskedLedger = maskLegalLedgerForMcp(LEDGER, table);
    const ledgerText = JSON.stringify(maskedLedger);
    assert.ok(ledgerText.includes("KH-02"));
    assert.ok(!ledgerText.includes("bên thuê"));
    assert.equal(maskedLedger.entries[0].deadline_iso, "2026-12-25");
    assert.doesNotThrow(() => maskLegalMinutesForMcp(MINUTES, []));
    assert.doesNotThrow(() => maskClientLetterForMcp({ disclaimer: LAWYER_DRAFT_DISCLAIMER_VI, greeting: "anh khách thân mến", paragraphs: [], preparations: [], needs_confirmation: [] }, table));
  });
});

describe("maskLegalText ranh giới từ", () => {
  it("che tên ngắn không phá từ khác", () => {
    const out = maskLegalText("An gặp Thanh và Bình An.", [{ code: "KH-01", original: "An" }]);
    assert.equal(out, "KH-01 gặp Thanh và Bình KH-01.");
  });
});

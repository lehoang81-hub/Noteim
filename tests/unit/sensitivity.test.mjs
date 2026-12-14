import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  audioRetentionDays,
  excludedFromSharedBackup,
  hiddenFromMcp,
  legacyFlagsFor,
  neutralTitleKeyFor,
  sensitivityOf,
  shareBlockedErrorCode,
  shareLinkAllowed,
} from "../../lib/data/sensitivity.ts";

describe("Module mức nhạy cảm chung (P3-01 bước 1)", () => {
  it("sensitivityOf: ưu tiên cột mới, suy từ 2 cờ cũ cho dòng cũ, client từ cờ riêng", () => {
    assert.equal(sensitivityOf({ sensitivity: "client" }), "client");
    assert.equal(sensitivityOf({ sensitivity: "medical" }), "medical");
    assert.equal(sensitivityOf({ sensitivity: "privileged" }), "privileged");
    assert.equal(sensitivityOf({ sensitivity: "normal" }), "normal");
    assert.equal(sensitivityOf({ sensitivity: "sai-hình-thức" }), "normal");
    // Dòng cũ chưa có cột — suy từ 2 cờ cũ (medical thắng privileged)
    assert.equal(sensitivityOf({ isHealthData: true }), "medical");
    assert.equal(sensitivityOf({ is_health_data: true, is_privileged: true }), "medical");
    assert.equal(sensitivityOf({ isPrivileged: true }), "privileged");
    assert.equal(sensitivityOf({ is_privileged: true }), "privileged");
    // Cờ client của bản nháp ghi âm (recording-store)
    assert.equal(sensitivityOf({ isClientData: true }), "client");
    assert.equal(sensitivityOf({ is_client_data: true }), "client");
    assert.equal(sensitivityOf({}), "normal");
    assert.equal(sensitivityOf(null), "normal");
    assert.equal(sensitivityOf(undefined), "normal");
    assert.equal(sensitivityOf("string"), "normal");
  });

  it("cột 'normal' mà cờ cũ còn bật → vẫn nhạy cảm (nghiêng về riêng tư)", () => {
    assert.equal(sensitivityOf({ sensitivity: "normal", isHealthData: true }), "medical");
    assert.equal(sensitivityOf({ sensitivity: "normal", is_privileged: true }), "privileged");
    assert.equal(sensitivityOf({ sensitivity: "normal", isHealthData: false, isPrivileged: false }), "normal");
  });

  it("hiddenFromMcp: medical/client luôn ẩn; privileged theo công tắc; normal không ẩn", () => {
    assert.equal(hiddenFromMcp({ sensitivity: "medical" }), true);
    assert.equal(hiddenFromMcp({ sensitivity: "client" }), true);
    // KTS chưa có công tắc MCP — client ẩn bất kể giá trị cờ nào
    assert.equal(hiddenFromMcp({ sensitivity: "client" }, true), true);
    assert.equal(hiddenFromMcp({ sensitivity: "privileged" }), true);
    assert.equal(hiddenFromMcp({ sensitivity: "privileged" }, true), false);
    assert.equal(hiddenFromMcp({ isPrivileged: true }, true), false);
    assert.equal(hiddenFromMcp({ sensitivity: "normal" }), false);
    assert.equal(hiddenFromMcp({}), false);
  });

  it("shareBlockedErrorCode: đúng 3 mã theo mức; normal cho phép", () => {
    assert.equal(shareBlockedErrorCode({ sensitivity: "medical" }), "health_data_not_shareable");
    assert.equal(shareBlockedErrorCode({ isHealthData: true }), "health_data_not_shareable");
    assert.equal(shareBlockedErrorCode({ sensitivity: "privileged" }), "legal_data_not_shareable");
    assert.equal(shareBlockedErrorCode({ isPrivileged: true }), "legal_data_not_shareable");
    assert.equal(shareBlockedErrorCode({ sensitivity: "client" }), "client_data_not_shareable");
    assert.equal(shareBlockedErrorCode({ isClientData: true }), "client_data_not_shareable");
    assert.equal(shareBlockedErrorCode({ sensitivity: "normal" }), null);
    assert.equal(shareLinkAllowed({ sensitivity: "normal" }), true);
    assert.equal(shareLinkAllowed({ sensitivity: "client" }), false);
  });

  it("excludedFromSharedBackup: mọi mức khác normal đều loại khỏi sao lưu chung", () => {
    assert.equal(excludedFromSharedBackup({ sensitivity: "normal" }), false);
    assert.equal(excludedFromSharedBackup({ sensitivity: "client" }), true);
    assert.equal(excludedFromSharedBackup({ isHealthData: true }), true);
    assert.equal(excludedFromSharedBackup({ isPrivileged: true }), true);
  });

  it("audioRetentionDays: medical/lawyer/client theo prefs riêng, normal trả normalFreeDays", () => {
    const row = { sensitivity: "client" };
    assert.equal(audioRetentionDays(row, { ktsDays: 14 }), 14);
    assert.equal(audioRetentionDays(row), 7);
    assert.equal(audioRetentionDays({ sensitivity: "medical" }, { clinicalDays: 9 }), 9);
    assert.equal(audioRetentionDays({ sensitivity: "privileged" }, { legalDays: 3 }), 3);
    assert.equal(audioRetentionDays({ sensitivity: "normal" }, { normalFreeDays: 7 }), 7);
    assert.equal(audioRetentionDays({ sensitivity: "normal" }, { normalFreeDays: null }), null);
  });

  it("legacyFlagsFor: MỘT hàm ghi đồng bộ 2 cờ cũ (client chưa có cờ cũ riêng — cả hai false)", () => {
    assert.deepEqual(legacyFlagsFor("medical"), { isHealthData: true, isPrivileged: false });
    assert.deepEqual(legacyFlagsFor("privileged"), { isHealthData: false, isPrivileged: true });
    assert.deepEqual(legacyFlagsFor("client"), { isHealthData: false, isPrivileged: false });
    assert.deepEqual(legacyFlagsFor("normal"), { isHealthData: false, isPrivileged: false });
  });

  it("neutralTitleKeyFor: medical → clinicalSessionAt, client → clientMeetingSessionAt, còn lại null", () => {
    assert.equal(neutralTitleKeyFor("medical"), "clinicalSessionAt");
    assert.equal(neutralTitleKeyFor("client"), "clientMeetingSessionAt");
    assert.equal(neutralTitleKeyFor("privileged"), null);
    assert.equal(neutralTitleKeyFor("normal"), null);
  });

  it("không bao giờ ném lỗi với đầu vào bất kỳ", () => {
    assert.doesNotThrow(() => sensitivityOf(42));
    assert.doesNotThrow(() => hiddenFromMcp({ sensitivity: { nested: true } }));
    assert.doesNotThrow(() => shareBlockedErrorCode([1, 2]));
    assert.doesNotThrow(() => audioRetentionDays(null, null));
    assert.doesNotThrow(() => legacyFlagsFor(undefined));
    assert.doesNotThrow(() => neutralTitleKeyFor(123));
  });
});

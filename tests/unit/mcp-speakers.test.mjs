import assert from "node:assert/strict";
import test from "node:test";
import { resolveOwnerLabel, resolveSpeakers, speakerLabelMap } from "../../lib/mcp/speakers.ts";

const raw = [
  { id: "SPK_01", is_me: true, contact_id: "c-me", display_name: null, talk_ratio_percent: 63.4 },
  { id: "SPK_02", is_me: false, contact_id: null, display_name: null, talk_ratio_percent: 36 },
  { id: "SPK_03", is_me: false, contact_id: "c-9", display_name: null, talk_ratio_percent: 1 },
  { id: "SPK_04", is_me: false, contact_id: null, display_name: "  Chị Lan\nHR ", talk_ratio_percent: 0 },
];

test("chưa đặt tên: chủ tài khoản được nhận ra, người khác là Người nói N", () => {
  const out = resolveSpeakers(raw);
  assert.equal(out[0].label, "Tôi (chủ tài khoản Noteim)");
  assert.equal(out[0].is_me, true);
  assert.equal(out[0].talk_ratio_percent, 63);
  assert.equal(out[1].label, "Người nói 2");
  assert.equal(out[2].label, "Người nói 3");
});

test("đọc đúng display_name (một dòng) và tên liên hệ", () => {
  const out = resolveSpeakers(raw, new Map([["c-9", "Anh Minh"]]));
  assert.equal(out[2].label, "Anh Minh");
  assert.equal(out[3].label, "Chị Lan HR");
});

test("chủ tài khoản có tên thì giữ tên và vẫn đánh dấu", () => {
  const m = speakerLabelMap([{ id: "SPK_01", is_me: true, display_name: "Hoàng" }]);
  assert.equal(m.get("SPK_01"), "Hoàng (chủ tài khoản Noteim)");
});

test("dữ liệu hỏng không làm sập, nhãn quá dài bị cắt", () => {
  assert.deepEqual(resolveSpeakers(null), []);
  assert.deepEqual(resolveSpeakers([null, 5, { foo: 1 }]), []);
  const long = resolveSpeakers([{ id: "SPK_01", display_name: "x".repeat(500) }]);
  assert.equal(long[0].label.length, 80);
});

test("Việc 4 resolveOwnerLabel: c-me có tên, c-me không tên, liên hệ hợp lệ và contact_id lạ -> null", () => {
  const contacts = new Map([["c-9", "Anh Minh"]]);

  // c-me có tên tài khoản
  assert.equal(
    resolveOwnerLabel("c-me", { contactNames: contacts, ownerDisplayName: "Hoàng" }),
    "Hoàng (chủ tài khoản Noteim)",
  );

  // c-me ưu tiên display_name trên speaker is_me trong buổi nếu có
  assert.equal(
    resolveOwnerLabel("c-me", {
      contactNames: contacts,
      ownerDisplayName: "Hoàng",
      speakers: [{ id: "SPK_01", is_me: true, display_name: "Anh Hoàng" }],
    }),
    "Anh Hoàng (chủ tài khoản Noteim)",
  );

  // c-me không có tên
  assert.equal(
    resolveOwnerLabel("c-me", { contactNames: contacts, ownerDisplayName: null }),
    "Tôi (chủ tài khoản Noteim)",
  );

  // Liên hệ khác có trong bảng contacts
  assert.equal(resolveOwnerLabel("c-9", { contactNames: contacts, ownerDisplayName: "Hoàng" }), "Anh Minh");

  // contact_id lạ -> null (không bịa)
  assert.equal(resolveOwnerLabel("c-khong-ton-tai", { contactNames: contacts, ownerDisplayName: "Hoàng" }), null);
  assert.equal(resolveOwnerLabel(null, { contactNames: contacts, ownerDisplayName: "Hoàng" }), null);
});

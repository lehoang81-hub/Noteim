/**
 * Kiểm thử đơn vị P3-02 — thư tóm tắt gửi khách qua Zalo (`lib/outputs/needs-share.ts`).
 *
 * Kiểm bắt buộc trên cả 3 hồ sơ mẫu `kts_townhouse`, `kts_kitchen`, `kts_change`:
 * - Mở đầu "Chúng tôi hiểu đúng chưa?", cuối thư có dòng bản nháp.
 * - KHÔNG chứa: audio, bản chép, câu trích nguyên văn (evidence), khối `conflicts`,
 *   và vai trò quyết/góp ý (`member_roles` / `decision_role`) của từng người trong nhà.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { KTS_EXPORT_DISCLAIMER_VI } from "../../lib/kts/types.ts";
import { formatNeedsZaloLetter } from "../../lib/outputs/needs-share.ts";
import { validateNeedsProfile } from "../../lib/outputs/needs-validator.ts";

function loadFixtureSegments(name) {
  const raw = JSON.parse(readFileSync(`fixtures/samples/${name}.json`, "utf8"));
  const speakers = new Map(
    (raw.detail?.speakers ?? []).map((s) => [s.id, s.display_name ?? null]),
  );
  return (raw.transcript ?? []).map((seg) => ({
    id: seg.id,
    speaker_id: seg.speaker_id,
    speaker_name: speakers.get(seg.speaker_id) ?? null,
    start_sec: seg.start_sec,
    text: seg.text,
  }));
}

describe("P3-02: formatNeedsZaloLetter — thư Zalo an toàn cho cả 3 hồ sơ mẫu kts_*", () => {
  const fixtureNames = ["kts_townhouse", "kts_kitchen", "kts_change"];

  for (const name of fixtureNames) {
    it(`hồ sơ mẫu ${name}: không lộ evidence, conflicts, member_roles, audio, bản chép`, () => {
      const segments = loadFixtureSegments(name);
      assert.ok(segments.length >= 2, `Fixture ${name} phải có đoạn thoại`);
      const s0 = segments[0];
      const s1 = segments[1];
      const sLast = segments[segments.length - 1];

      // Dựng raw profile có ĐẦY ĐỦ evidence, conflicts, member_roles (quyết/góp ý)
      const raw = {
        needs_profile: {
          members: {
            elders: 2,
            adults: 2,
            kidsUnder10: 1,
            kidsOver10: 0,
            helper: null,
            workFromHome: 1,
            pets: 1,
            source_segment_ids: [s0.id],
          },
          member_roles: [
            { label: "Cô Bảy Nội Bộ", relation: "mẹ chồng", decision_role: "quyết", source_segment_ids: [s0.id] },
            { label: "Chú Tám Nội Bộ", relation: "anh rể", decision_role: "góp ý", source_segment_ids: [s1.id] },
          ],
          daily: { wake: "h530", cook: "2", dish: "fried", nightWake: "elders", source_segment_ids: [s0.id] },
          priorities: [{ label: "Thông thoáng tự nhiên", key: "thongThoang", source_segment_ids: [s0.id] }],
          spaces: [{ label: "Phòng bếp", key: null, stance: "like", source_segment_ids: [s1.id] }],
          budget: {
            total_vnd: null,
            category_hints_vnd: [],
            cut_first: "sanVuon",
            source_segment_ids: [s1.id],
          },
          notes: {
            not_accept: { label: "Không làm cầu thang quá dốc", source_segment_ids: [sLast.id] },
            current_home: { label: null, source_segment_ids: [] },
          },
          site: {
            stated_facts: [{ text: "Mặt tiền 5m hướng Đông Nam", source_segment_ids: [sLast.id] }],
            needs_verification: ["sổ đỏ", "lộ giới"],
          },
          conflicts: [
            {
              topic: "TRANH_LUAN_BEP_NOI_BO",
              positions: [
                { who: "Cô Bảy Nội Bộ", wants: "LAP_TRUONG_RIENG_BEP_KIN", source_segment_ids: [s0.id] },
                { who: "Chị Hai Nội Bộ", wants: "LAP_TRUONG_RIENG_BEP_MO", source_segment_ids: [s1.id] },
              ],
            },
          ],
        },
      };

      const profile = validateNeedsProfile(raw, segments);
      assert.ok(Object.keys(profile.evidence_index).length > 0);
      assert.ok(profile.conflicts.length > 0);
      assert.ok(profile.member_roles.length > 0);

      const letter = formatNeedsZaloLetter(profile);

      // Mở đầu, danh sách cần bổ sung/xác nhận, dòng bản nháp
      assert.ok(letter.startsWith("Chúng tôi hiểu đúng chưa?"));
      assert.ok(letter.includes("Cần anh/chị bổ sung hoặc xác nhận thêm:"));
      assert.ok(letter.includes(KTS_EXPORT_DISCLAIMER_VI));

      // KHÔNG chứa bất kỳ câu trích nguyên văn nào từ evidence_index
      for (const ev of Object.values(profile.evidence_index)) {
        assert.equal(
          letter.includes(ev.quote),
          false,
          `Thư Zalo (${name}) không được chứa evidence quote: ${ev.quote}`,
        );
      }

      // KHÔNG chứa conflicts hay lập trường thành viên
      assert.equal(letter.includes("TRANH_LUAN_BEP_NOI_BO"), false);
      assert.equal(letter.includes("LAP_TRUONG_RIENG_BEP_KIN"), false);
      assert.equal(letter.includes("LAP_TRUONG_RIENG_BEP_MO"), false);

      // KHÔNG chứa vai trò quyết / góp ý hay tên người trong member_roles
      assert.equal(letter.includes("Cô Bảy Nội Bộ"), false);
      assert.equal(letter.includes("Chú Tám Nội Bộ"), false);
      assert.equal(letter.includes("quyết"), false);
      assert.equal(letter.includes("góp ý"), false);

      // KHÔNG chứa audio hay từ khóa bản chép hay cụm cấm pháp lý
      assert.equal(/audio|\.m4a|\.webm|bản chép/i.test(letter), false);
      assert.equal(/đã kiểm tra pháp lý|bằng chứng pháp lý/i.test(letter), false);
    });
  }
});

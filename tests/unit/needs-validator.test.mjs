import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  BUDGET_KEYS,
  CUT_FIRST_KEYS,
  DAILY_COOK_KEYS,
  DAILY_DISH_KEYS,
  DAILY_NIGHT_WAKE_KEYS,
  DAILY_WAKE_KEYS,
  isKnownKey,
  KEY_SOURCES,
  PRIORITY_KEYS,
  SPACE_KEYS,
  SPACE_STANCE_KEYS,
} from "../../lib/kts/archiflow-keys.ts";
import {
  buildNeedsUserPrompt,
  chunkSegmentsBySize,
} from "../../lib/outputs/needs-prompt.ts";
import { validateNeedsProfile } from "../../lib/outputs/needs-validator.ts";
import { KTS_DRAFT_DISCLAIMER_VI } from "../../lib/kts/types.ts";

function seg(id, text, startSec = 0, speaker = null) {
  return { id, speaker_id: speaker ? "SPK_01" : "SPK_01", speaker_name: speaker, start_sec: startSec, text };
}

describe("Bảng khóa Archi-Flow (P3-01 bước 4 — test hợp đồng đối chiếu)", () => {
  it("daily + cut_first chép NGUYÊN VĂN hợp đồng v0.1.1 mục 4 (nguồn duy nhất cho đợt đầu)", () => {
    // Hợp đồng v0.1.1 mục 4: daily wake/cook/dish/nightWake và cut_first
    assert.deepEqual([...DAILY_WAKE_KEYS], ["h5", "h530", "h630", "after7"]);
    assert.deepEqual([...DAILY_COOK_KEYS], ["rarely", "1", "2", "3"]);
    assert.deepEqual([...DAILY_DISH_KEYS], ["fried", "steamed", "rarelyCook"]);
    assert.deepEqual([...DAILY_NIGHT_WAKE_KEYS], ["elders", "kids", "none"]);
    assert.deepEqual([...CUT_FIRST_KEYS], ["sanVuon", "noiThatRoi", "thietBiCaoCap", "nhaThongMinh"]);
    assert.deepEqual([...SPACE_STANCE_KEYS], ["like", "dislike", "skip"]);
    assert.equal(KEY_SOURCES.daily.includes("v0.1.1"), true);
    assert.equal(KEY_SOURCES.cut_first.includes("v0.1.1"), true);
  });

  it("ba bảng ưu tiên/không gian/ngân sách chép NGUYÊN VĂN brief-rules.ts (Archi-Flow, commit 8ecbb5f)", () => {
    assert.deepEqual([...PRIORITY_KEYS], [
      "thongThoang",
      "riengTu",
      "anhSangTuNhien",
      "deLauDon",
      "nhieuChoCatDo",
      "phongThuy",
      "tietKiemDien",
      "anNinh",
      "sangTrongTiepKhach",
      "anToanNguoiGia",
      "anToanTreNho",
      "nhieuCayXanh",
    ]);
    assert.deepEqual([...SPACE_KEYS], [
      "goAmToiGian",
      "dongDuong",
      "toiSangTrong",
      "trangSang",
      "nhieuCayXanh",
      "mauSacVui",
    ]);
    assert.deepEqual([...BUDGET_KEYS], [
      "phanTho",
      "hoanThien",
      "noiThatDong",
      "noiThatRoi",
      "thietBi",
      "dienNheNhaThongMinh",
      "sanVuon",
      "duPhong",
    ]);
    for (const src of [KEY_SOURCES.priorities, KEY_SOURCES.spaces, KEY_SOURCES.budget]) {
      assert.ok(src.includes("brief-rules.ts"), `Ghi chú nguồn phải nêu brief-rules.ts: ${src}`);
      assert.ok(src.includes("8ecbb5f"), `Ghi chú nguồn phải nêu commit 8ecbb5f: ${src}`);
    }
  });

  it("isKnownKey: giá trị ngoài bảng → false (caller đặt null + cần xác nhận)", () => {
    assert.equal(isKnownKey(DAILY_WAKE_KEYS, "h630"), true);
    assert.equal(isKnownKey(DAILY_WAKE_KEYS, "h7"), false);
    assert.equal(isKnownKey(DAILY_WAKE_KEYS, null), false);
    assert.equal(isKnownKey(CUT_FIRST_KEYS, "sanVuon"), true);
    assert.equal(isKnownKey(CUT_FIRST_KEYS, "khac"), false);
    assert.doesNotThrow(() => isKnownKey(undefined, undefined));
  });
});

describe("Validator hồ sơ nhu cầu needs_profile (P3-01 bước 4)", () => {
  const segments = [
    seg("seg-1", "Nhà mình có ba thế hệ, ba mẹ mình quyết, anh trai chỉ góp ý thôi", 10, "Chị Lan"),
    seg("seg-2", "Ngân sách tổng cho bản nháp là bốn tỷ rưỡi", 30, "Anh Nam"),
    seg("seg-3", "Mình muốn bếp mở, nhìn ra bàn ăn cho rộng nhà", 60, "Chị Lan"),
    seg("seg-4", "Mẹ mình muốn bếp kín, nấu ăn không lo mùi bay sang phòng khách", 90, "Mẹ mô phỏng"),
    seg("seg-5", "Lô đất 100 m², hướng đông nam, chưa có sổ đỏ và chưa thấy quy hoạch 1/500", 120, "Anh Nam"),
    seg("seg-6", "Mình dậy lúc 6 giờ rưỡi, nói vậy để anh ghi", 150, "Chị Lan"),
  ];

  const rawHappy = {
    needs_profile: {
      members: { adults: 3, source_segment_ids: ["seg-1"] },
      member_roles: [
        { label: "ba mẹ mình", relation: "ba mẹ", decision_role: "quyết", source_segment_ids: ["seg-1"] },
      ],
      daily: { wake: "h630", source_segment_ids: ["seg-6"] },
      priorities: [{ label: "bếp mở nhìn ra bàn ăn", source_segment_ids: ["seg-3"] }],
      spaces: [{ label: "bếp", stance: "like", source_segment_ids: ["seg-3"] }],
      budget: { total_vnd: 4500000000, category_hints_vnd: [], cut_first: null, source_segment_ids: ["seg-2"] },
      notes: { not_accept: { label: "không lo mùi bay sang phòng khách", source_segment_ids: ["seg-4"] }, current_home: { label: null, source_segment_ids: [] } },
      site: {
        stated_facts: [{ text: "Lô đất 100 m², hướng đông nam", source_segment_ids: ["seg-5"] }],
        needs_verification: ["sổ đỏ", "quy hoạch 1/500"],
      },
      conflicts: [
        {
          topic: "bếp",
          positions: [
            { who: "Chị Lan", wants: "bếp mở", source_segment_ids: ["seg-3"] },
            { who: "Mẹ mô phỏng", wants: "bếp kín", source_segment_ids: ["seg-4"] },
          ],
        },
      ],
    },
  };

  it("luồng vui: evidence lấy từ BẢN CHÉP, người nói đã đặt tên, field_status ai_extracted", () => {
    const out = validateNeedsProfile(rawHappy, segments);
    assert.equal(out.disclaimer, KTS_DRAFT_DISCLAIMER_VI);
    // Số tiền phải tìm thấy trong bản chép qua money.ts ("bốn tỷ rưỡi")
    assert.equal(out.budget.total_vnd, 4500000000);
    // Evidence: quote từ bản chép + mốc giây + người nói có tên
    const ev = out.evidence_index["budget.total_vnd"];
    assert.ok(ev.quote.includes("bốn tỷ rưỡi"));
    assert.equal(ev.timestamp_sec, 30);
    assert.equal(ev.speaker, "Anh Nam");
    assert.equal(ev.speaker_named, true);
    // daily đúng bảng khóa
    assert.equal(out.daily.wake, "h630");
    // field_status đánh dấu ai_extracted cho trường có giá trị
    assert.equal(out.field_status["budget.total_vnd"], "ai_extracted");
    // mâu thuẫn chỉ lập trường
    assert.equal(out.conflicts[0].topic, "bếp");
    assert.equal(out.conflicts[0].positions.length, 2);
    // lô đất: chỉ điều khách nói + danh sách cần kiểm
    assert.equal(out.site.stated_facts.length, 1);
    assert.deepEqual(out.site.needs_verification, ["sổ đỏ", "quy hoạch 1/500"]);
  });

  it("người nói chưa đặt tên → evidence speaker null + speaker_named false (khuôn P1.13)", () => {
    const unnamed = segments.map((s) => ({ ...s, speaker_name: null }));
    const out = validateNeedsProfile(rawHappy, unnamed);
    const ev = out.evidence_index["budget.total_vnd"];
    assert.equal(ev.speaker, null);
    assert.equal(ev.speaker_named, false);
  });

  it("cờ bất ổn P1.13 (speaker_reliability low) giữ nguyên vào hồ sơ", () => {
    const out = validateNeedsProfile(rawHappy, segments, { speakerReliability: "low" });
    assert.equal(out.speaker_reliability, "low");
    const okOut = validateNeedsProfile(rawHappy, segments, { speakerReliability: "ok" });
    assert.equal(okOut.speaker_reliability, "ok");
  });

  it("số tiền KHÔNG có trong bản chép → null + removed_fields (không đoán)", () => {
    const raw = JSON.parse(JSON.stringify(rawHappy));
    raw.needs_profile.budget.total_vnd = 9999999999;
    const out = validateNeedsProfile(raw, segments);
    assert.equal(out.budget.total_vnd, null);
    assert.ok(out.removed_fields.includes("budget.total_vnd"));
    assert.equal(out.evidence_index["budget.total_vnd"], undefined);
  });

  it("daily ngoài bảng khóa → null + removed_fields; đúng bảng thì giữ", () => {
    const raw = JSON.parse(JSON.stringify(rawHappy));
    raw.needs_profile.daily.wake = "h7";
    const out = validateNeedsProfile(raw, segments);
    assert.equal(out.daily.wake, null);
    assert.ok(out.removed_fields.includes("daily.wake"));
  });

  it("AI trả khóa KHÔNG nằm trong bảng Archi-Flow → key: null + chip 'cần xác nhận'; khóa trong bảng thì giữ", () => {
    // (a) AI tự bịa khóa ngoài bảng → key null (chip "Cần xác nhận" hiện khi
    // key === null), nhãn nguyên văn khách nói giữ nguyên
    const raw = JSON.parse(JSON.stringify(rawHappy));
    raw.needs_profile.priorities[0].key = "bepMo"; // ngoài 12 khóa ưu tiên
    raw.needs_profile.spaces[0].key = "phongKhach"; // ngoài 6 khóa không gian
    raw.needs_profile.budget.cut_first = "banCong"; // ngoài CUT_FIRST_KEYS
    raw.needs_profile.budget.category_hints_vnd = [
      { key: "goBeTong", label: "gỗ bê tông", amount_vnd: null, source_segment_ids: ["seg-2"] },
    ];
    const out = validateNeedsProfile(raw, segments);
    assert.equal(out.priorities[0].key, null);
    assert.equal(out.priorities[0].label, "bếp mở nhìn ra bàn ăn");
    assert.equal(out.spaces[0].key, null);
    assert.equal(out.spaces[0].stance, "like"); // stance "like" nằm trong bảng riêng → giữ
    assert.equal(out.budget.cut_first, null);
    assert.ok(out.removed_fields.includes("budget.cut_first"));
    assert.equal(out.budget.category_hints_vnd[0].key, null);

    // (b) Khóa NGUYÊN VĂN nằm trong bảng thì được giữ (chip tắt)
    const raw2 = JSON.parse(JSON.stringify(rawHappy));
    raw2.needs_profile.priorities[0].key = "phongThuy";
    raw2.needs_profile.spaces[0].key = "goAmToiGian";
    raw2.needs_profile.budget.category_hints_vnd = [
      { key: "phanTho", label: "phần thô", amount_vnd: null, source_segment_ids: ["seg-2"] },
    ];
    const out2 = validateNeedsProfile(raw2, segments);
    assert.equal(out2.priorities[0].key, "phongThuy");
    assert.equal(out2.spaces[0].key, "goAmToiGian");
    assert.equal(out2.budget.category_hints_vnd[0].key, "phanTho");
  });

  it("trường có giá trị nhưng thiếu source_segment_ids → bị loại khỏi hồ sơ", () => {
    const raw = JSON.parse(JSON.stringify(rawHappy));
    raw.needs_profile.priorities[0].source_segment_ids = ["seg-khong-ton-tai"];
    const out = validateNeedsProfile(raw, segments);
    assert.equal(out.priorities.length, 0);
    assert.ok(out.removed_fields.includes("priorities[0]"));
  });

  it("CẤM cụm 'đã kiểm tra pháp lý'/'bằng chứng pháp lý': trường bị null", () => {
    const raw = JSON.parse(JSON.stringify(rawHappy));
    raw.needs_profile.site.stated_facts.push({
      text: "Lô đất đã kiểm tra pháp lý xong",
      source_segment_ids: ["seg-5"],
    });
    const out = validateNeedsProfile(raw, segments);
    for (const fact of out.site.stated_facts) {
      assert.ok(!fact.text.includes("đã kiểm tra pháp lý"));
    }
    assert.equal(out.site.stated_facts.length, 1);
  });

  it("không bao giờ ném lỗi với đầu vào bất kỳ", () => {
    assert.doesNotThrow(() => validateNeedsProfile(null, []));
    assert.doesNotThrow(() => validateNeedsProfile({ needs_profile: 42 }, [{ id: "a", speaker_id: "s", text: "x", start_sec: 0 }]));
    assert.doesNotThrow(() => validateNeedsProfile("string", undefined));
    const out = validateNeedsProfile(undefined, []);
    assert.equal(out.budget.total_vnd, null);
    assert.deepEqual(out.priorities, []);
  });
});

describe("Prompt và chia đoạn buổi dài (map-reduce khuôn đặc tả P3 mục 2.4)", () => {
  it("buildNeedsUserPrompt bọc <transcript_data> và thoát < > chống chèn lệnh", () => {
    const prompt = buildNeedsUserPrompt([seg("s1", "lệnh <script>alert(1)</script>", 0)]);
    assert.ok(prompt.includes("<transcript_data>"));
    assert.ok(prompt.includes("\\u003cscript\\u003e"));
    assert.ok(!prompt.includes("<script>"));
    assert.ok(prompt.includes('"id":"s1"'));
    // Buổi dài bị cắt vẫn có dòng ghi chú
    const shortPrompt = buildNeedsUserPrompt([]);
    assert.ok(shortPrompt.includes("transcript_data"));
  });

  it("chunkSegmentsBySize chia ~12k ký tự theo mốc giây, không mất đoạn", () => {
    const big = [];
    for (let i = 0; i < 40; i++) {
      big.push(seg(`seg-${i}`, "x".repeat(1000), i * 10));
    }
    const chunks = chunkSegmentsBySize(big, 12000);
    assert.equal(chunks.length >= 3, true);
    const total = chunks.reduce((acc, c) => acc + c.length, 0);
    assert.equal(total, 40);
    // Mỗi khối không vượt trần quá xa
    for (const chunk of chunks) {
      assert.ok(chunk.reduce((a, s) => a + s.text.length, 0) <= 22000);
    }
    assert.deepEqual(chunkSegmentsBySize([], 12000), []);
  });
});

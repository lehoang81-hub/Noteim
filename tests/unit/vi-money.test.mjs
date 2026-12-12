import assert from "node:assert/strict";
import test from "node:test";

import {
  extractMentionedAmountsVnd,
  MAX_AMOUNT_VND,
  parseVietnameseMoney,
} from "../../lib/vi/money.ts";

/**
 * Bảng kiểm tối thiểu 60 ca tiền kiểu Việt (P1 Phase 1.11):
 * - Củ, triệu, tỷ, nghìn/ngàn/k, trăm, chục, lít (có/không ngữ cảnh tiền), rưỡi, số đọc bằng chữ, số viết.
 * - Ca mơ hồ -> ambiguous: true, amount_vnd: null.
 * - Ca không phải tiền ("hai lít nước") -> amount_vnd: null.
 * - Số cực lớn, số âm, chuỗi rác, chuỗi quá dài -> không ném lỗi.
 */
const MONEY_CASES = [
  // Củ / triệu / tr
  ["hai củ rưỡi", 2_500_000, false],
  ["1 củ", 1_000_000, false],
  ["ba củ", 3_000_000, false],
  ["năm củ hai", 5_200_000, false],
  ["một triệu hai", 1_200_000, false],
  ["hai triệu hai trăm", 2_200_000, false],
  ["hai triệu rưỡi", 2_500_000, false],
  ["một triệu rưỡi", 1_500_000, false],
  ["1tr2", 1_200_000, false],
  ["2tr5", 2_500_000, false],
  ["1,5tr", 1_500_000, false],
  ["1.5tr", 1_500_000, false],
  ["10 triệu", 10_000_000, false],
  ["mười hai triệu", 12_000_000, false],
  ["hai mươi lăm triệu", 25_000_000, false],
  ["một triệu năm mươi nghìn", 1_050_000, false],
  ["ba triệu tư", 3_400_000, false],
  ["4 triệu 8", 4_800_000, false],

  // Tỷ / tỉ
  ["một tỷ rưỡi", 1_500_000_000, false],
  ["một tỉ hai", 1_200_000_000, false],
  ["2 tỷ", 2_000_000_000, false],
  ["2,5 tỷ", 2_500_000_000, false],
  ["3ty5", 3_500_000_000, false],
  ["hai tỷ ba trăm triệu", 2_300_000_000, false],

  // Nghìn / ngàn / k
  ["hai mươi lăm nghìn", 25_000, false],
  ["một trăm linh năm nghìn", 105_000, false],
  ["một trăm lẻ năm ngàn", 105_000, false],
  ["hai trăm nghìn", 200_000, false],
  ["25k", 25_000, false],
  ["250k", 250_000, false],
  ["50,5k", 50_500, false],
  ["200 ngàn", 200_000, false],
  ["mười lăm nghìn", 15_000, false],
  ["bốn mươi tư nghìn", 44_000, false],
  ["hai mươi mốt nghìn", 21_000, false],
  ["35 nghìn rưỡi", 35_500, false],

  // Trăm (ngầm hiểu trăm nghìn) & chục (chục nghìn)
  ["ba trăm rưỡi", 350_000, false],
  ["hai trăm", 200_000, false],
  ["bốn trăm", 400_000, false],
  ["năm trăm rưỡi", 550_000, false],
  ["năm chục", 50_000, false],
  ["hai chục", 20_000, false],
  ["bảy chục", 70_000, false],
  ["ba chục rưỡi", 35_000, false],

  // Lít (100.000) có ngữ cảnh tiền vs không phải tiền
  ["ba lít", 300_000, false],
  ["5 lít", 500_000, false],
  ["trả hai lít", 200_000, false],
  ["mua hết bốn lít rưỡi", 450_000, false],
  ["chuyển ba lít", 300_000, false],
  ["hai lít nước", null, false],
  ["mua 5 lít xăng", null, false],
  ["đổ ba lít dầu", null, false],
  ["uống hai lít sữa", null, false],

  // Số viết đầy đủ
  ["1.500.000", 1_500_000, false],
  ["1,500,000đ", 1_500_000, false],
  ["850.000đ", 850_000, false],
  ["500.000 VND", 500_000, false],
  ["120.000 đồng", 120_000, false],
  ["trả 200000", 200_000, false],

  // Ca mơ hồ -> ambiguous: true, amount_vnd: null
  ["một cọc", null, true],
  ["vài củ", null, true],
  ["mấy củ", null, true],
  ["khoảng hai ba triệu", null, true],
  ["hai ba trăm", null, true],
  ["gần chục triệu", null, true],
  ["tầm 500k", null, true],
  ["hơn 2 triệu", null, true],
  ["1-2 triệu", null, true],
  ["2~3 củ", null, true],
  ["50", null, true],
  ["200", null, true],

  // Ngoại tệ -> không đổi sang VND
  ["50 USD", null, false],
  ["100 đô", null, false],

  // Biên an toàn: số âm, vượt trần, rỗng, rác, quá dài
  ["-500k", null, true],
  ["2000 tỷ", null, true],
  ["", null, true],
  ["   ", null, true],
  ["🚀🎉💸", null, true],
  ["a".repeat(250), null, true],
];

test(`Bảng kiểm tiền tiếng Việt (${MONEY_CASES.length} ca >= 60)`, () => {
  assert.ok(MONEY_CASES.length >= 60, `Cần >= 60 ca, hiện có ${MONEY_CASES.length}`);
  for (const [phrase, expectedAmount, expectedAmbiguous] of MONEY_CASES) {
    const res = parseVietnameseMoney(phrase);
    assert.equal(
      res.amount_vnd,
      expectedAmount,
      `Sai amount_vnd cho "${phrase}": nhận ${res.amount_vnd}, kỳ vọng ${expectedAmount} (reason=${res.reason})`,
    );
    assert.equal(
      res.ambiguous,
      expectedAmbiguous,
      `Sai ambiguous cho "${phrase}": nhận ${res.ambiguous}, kỳ vọng ${expectedAmbiguous} (reason=${res.reason})`,
    );
  }
});

test("extractMentionedAmountsVnd trích đúng tiền trong câu thoại tự nhiên và bỏ cụm mơ hồ / lít nước", () => {
  const s1 = extractMentionedAmountsVnd("Hôm nay mình trả hai củ rưỡi tiền thuê phòng, còn Lan mua năm chục tiền trà đá");
  assert.equal(s1.has(2_500_000), true);
  assert.equal(s1.has(50_000), true);

  const s2 = extractMentionedAmountsVnd("Mua hai lít nước suối và đổ 5 lít xăng");
  assert.equal(s2.has(200_000), false);
  assert.equal(s2.has(500_000), false);

  const s3 = extractMentionedAmountsVnd("Chắc tầm khoảng 2 triệu hoặc vài củ gì đó");
  assert.equal(s3.has(2_000_000), false);
});

test("Thuộc tính: 1000 chuỗi ngẫu nhiên không ném lỗi, không trả số âm và không vượt MAX_AMOUNT_VND", () => {
  const alphabet = "0123456789.,- ktrcủlítchụctrămtỷnghìnrưỡimộthaibabốnnăm nướcxăng🚀$";
  let seed = 20261211;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  for (let i = 0; i < 1000; i += 1) {
    const len = Math.floor(nextRand() * 60);
    let str = "";
    for (let j = 0; j < len; j += 1) {
      str += alphabet[Math.floor(nextRand() * alphabet.length)];
    }
    const res = parseVietnameseMoney(str);
    if (res.amount_vnd !== null) {
      assert.ok(Number.isInteger(res.amount_vnd), `Phải là số nguyên: ${res.amount_vnd}`);
      assert.ok(res.amount_vnd > 0, `Không được <= 0: ${res.amount_vnd}`);
      assert.ok(res.amount_vnd <= MAX_AMOUNT_VND, `Không được vượt trần: ${res.amount_vnd}`);
    }
  }
});

test("Review P1.11: không bỏ rơi chữ số phía sau, không nhầm tầm/tám", () => {
  const cases = [
    ["hai chục triệu", 20_000_000, false],
    ["ba chục củ rưỡi", 35_000_000, false],
    ["1 tỷ 2", 1_200_000_000, false],
    ["một tỷ hai", 1_200_000_000, false],
    ["hai củ tám", 2_800_000, false],
    ["tám triệu", 8_000_000, false],
    ["tám mươi nghìn", 80_000, false],
    ["tám trăm rưỡi nghìn", 850_000, false],
    ["tầm hai triệu", null, true],
    ["tầm 2 củ", null, true],
    ["hai trăm nghìn lẻ năm", null, true],
  ];
  for (const [phrase, amount, ambiguous] of cases) {
    const r = parseVietnameseMoney(phrase);
    assert.equal(r.amount_vnd, amount, `${phrase} -> ${JSON.stringify(r)}`);
    assert.equal(r.ambiguous, ambiguous, `${phrase} ambiguous`);
  }
});

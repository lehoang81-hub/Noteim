/**
 * P3-02 — Bộ dựng file Word (.docx) cho Hồ sơ nhu cầu khách hàng (`needs_profile`)
 * của Gói KTS (khuôn `lib/export/docx/legal.ts` — A4, Times New Roman, thuần JS).
 *
 * Luật an toàn:
 * - Luôn in dòng bản nháp bắt buộc ở ĐẦU TRANG và CHÂN TRANG:
 *   "Bản nháp do AI soạn từ bản ghi âm, hãy đối chiếu với khách trước khi dùng."
 * - Không bao gồm audio, không bao gồm bản chép đầy đủ.
 * - Từng mục kèm trạng thái trường (`Máy trích` / `KTS đã sửa`) và câu khách nói
 *   (evidence ≤200 ký tự + mốc giây + người nói hoặc "chưa đặt tên").
 * - Nhãn "KTS đã xem lại" + thời điểm chỉ hiện khi `reviewed_at` còn hiệu lực.
 * - Cấm tuyệt đối cụm "đã kiểm tra pháp lý", "bằng chứng pháp lý", "đã xác minh".
 */
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";

import { KTS_EXPORT_DISCLAIMER_VI } from "../../kts/types.ts";
import {
  BUDGET_KEY_LABELS_VI,
  CUT_FIRST_LABELS_VI,
  DAILY_FIELD_KEYS,
  DAILY_FIELD_LABELS_VI,
  DAILY_VALUE_LABELS_VI,
  MEMBER_FIELD_KEYS,
  MEMBER_LABELS_VI,
  PRIORITY_KEY_LABELS_VI,
  SPACE_KEY_LABELS_VI,
  SPACE_STANCE_LABELS_VI,
  formatReviewedAtVi,
  formatVnd,
  type ReviewedNeedsProfileData,
} from "../../kts/review-types.ts";
import type { NeedsEvidence } from "../../outputs/types.ts";

function stripXmlControlChars(input: string): string {
  return input.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
}

const FONT_NAME = "Times New Roman";
const SIZE_BODY = 24; // 12pt
const SIZE_SMALL = 20; // 10pt
const SIZE_HEADING = 26; // 13pt
const SIZE_TITLE = 32; // 16pt

const A4_WIDTH = 11906;
const A4_HEIGHT = 16838;
const MARGIN_LEFT = 1440;
const MARGIN_RIGHT = 1134;
const MARGIN_TOP = 1134;
const MARGIN_BOTTOM = 1134;

function run(
  text: string,
  opts: { bold?: boolean; italics?: boolean; size?: number; color?: string } = {},
): TextRun {
  return new TextRun({
    text: stripXmlControlChars(text),
    font: FONT_NAME,
    size: opts.size ?? SIZE_BODY,
    bold: opts.bold,
    italics: opts.italics,
    color: opts.color,
  });
}

function para(
  children: TextRun[],
  opts: {
    alignment?: (typeof AlignmentType)[keyof typeof AlignmentType];
    before?: number;
    after?: number;
    indentLeft?: number;
  } = {},
): Paragraph {
  return new Paragraph({
    alignment: opts.alignment,
    spacing: { line: 280, before: opts.before ?? 0, after: opts.after ?? 80 },
    indent: opts.indentLeft ? { left: opts.indentLeft } : undefined,
    children,
  });
}

function formatSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

function statusTag(data: ReviewedNeedsProfileData, path: string): string {
  const st = data.field_status?.[path];
  if (st === "architect_edited") return "[KTS đã sửa]";
  if (st === "client_confirmed") return "[Khách đã xác nhận]";
  if (st === "ai_extracted") return "[Máy trích]";
  return "";
}

function evidencePara(ev: NeedsEvidence | undefined): Paragraph | null {
  if (!ev || !ev.quote?.trim()) return null;
  const quote = ev.quote.trim().slice(0, 200);
  const speaker = ev.speaker_named && ev.speaker?.trim() ? ev.speaker.trim() : "chưa đặt tên";
  return para(
    [
      run(`Câu khách nói (${formatSec(ev.timestamp_sec)}, ${speaker}): "${quote}"`, {
        italics: true,
        size: SIZE_SMALL,
        color: "555555",
      }),
    ],
    { indentLeft: 480, after: 60 },
  );
}

function disclaimerBox(disclaimer: string): Table {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: {
      top: { style: BorderStyle.SINGLE, size: 6, color: "B45309" },
      bottom: { style: BorderStyle.SINGLE, size: 6, color: "B45309" },
      left: { style: BorderStyle.SINGLE, size: 12, color: "B45309" },
      right: { style: BorderStyle.SINGLE, size: 6, color: "B45309" },
      insideHorizontal: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
      insideVertical: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
    },
    rows: [
      new TableRow({
        children: [
          new TableCell({
            shading: { type: ShadingType.CLEAR, fill: "FEF3C7", color: "auto" },
            margins: { top: 100, bottom: 100, left: 160, right: 160 },
            children: [
              para(
                [
                  run("LƯU Ý BẢN NHÁP: ", { bold: true, size: SIZE_SMALL, color: "92400E" }),
                  run(disclaimer, { bold: true, size: SIZE_SMALL, color: "92400E" }),
                ],
                { after: 0 },
              ),
            ],
          }),
        ],
      }),
    ],
  });
}

function buildFooter(disclaimer: string): Footer {
  return new Footer({
    children: [
      para([run(disclaimer, { italics: true, size: SIZE_SMALL, color: "666666" })], {
        alignment: AlignmentType.CENTER,
        after: 0,
      }),
    ],
  });
}

function sectionHeading(title: string): Paragraph {
  return para([run(title, { bold: true, size: SIZE_HEADING })], { before: 140, after: 60 });
}

export type NeedsProfileDocxInput = {
  dateLabel: string;
  data: ReviewedNeedsProfileData;
};

export async function buildNeedsProfileDocx(input: NeedsProfileDocxInput): Promise<Buffer> {
  const disclaimer = KTS_EXPORT_DISCLAIMER_VI;
  const { data } = input;
  const reviewedLabel = formatReviewedAtVi(data.reviewed_at);

  const children: Array<Paragraph | Table> = [
    disclaimerBox(disclaimer),
    para([run("BẢN NHÁP HỒ SƠ NHU CẦU KHÁCH HÀNG", { bold: true, size: SIZE_TITLE })], {
      alignment: AlignmentType.CENTER,
      before: 180,
      after: 60,
    }),
    para(
      [
        run(`Ngày làm việc: ${input.dateLabel}`, { italics: true, size: SIZE_SMALL, color: "555555" }),
        run("   |   ", { size: SIZE_SMALL, color: "888888" }),
        reviewedLabel
          ? run(`KTS đã xem lại lúc ${reviewedLabel}`, { bold: true, size: SIZE_SMALL, color: "166534" })
          : run("Chưa xác nhận xem lại", { italics: true, size: SIZE_SMALL, color: "B45309" }),
      ],
      { alignment: AlignmentType.CENTER, after: 140 },
    ),
  ];

  if (data.speaker_reliability === "low") {
    children.push(
      para(
        [
          run(
            "Lưu ý buổi ghi âm có nhiều người nói chồng: tên người nói có thể chưa chính xác, cần đối chiếu khi nghe lại.",
            { italics: true, size: SIZE_SMALL, color: "B45309" },
          ),
        ],
        { after: 100 },
      ),
    );
  }

  /* 1. Thành viên nhà */
  children.push(sectionHeading("1. Thành viên gia đình"));
  const memberItems = MEMBER_FIELD_KEYS.filter(
    (k) => data.members[k] !== null || data.field_status[`members.${k}`] === "architect_edited",
  );
  if (memberItems.length === 0) {
    children.push(para([run("Chưa có thông tin (cần xác nhận với khách).", { italics: true, color: "666666" })], { indentLeft: 280 }));
  } else {
    for (const k of memberItems) {
      const val = data.members[k];
      const path = `members.${k}`;
      const st = statusTag(data, path);
      children.push(
        para(
          [
            run(`- ${MEMBER_LABELS_VI[k]}: ${val === null ? "[Cần xác nhận]" : String(val)}`),
            ...(st ? [run(` ${st}`, { size: SIZE_SMALL, color: "555555" })] : []),
          ],
          { indentLeft: 280, after: 40 },
        ),
      );
      const evP = evidencePara(data.evidence_index[path]);
      if (evP) children.push(evP);
    }
  }

  /* 2. Vai trò quyết định */
  children.push(sectionHeading("2. Vai trò trao đổi trong gia đình"));
  if (data.member_roles.length === 0) {
    children.push(para([run("Chưa ghi nhận vai trò cụ thể.", { italics: true, color: "666666" })], { indentLeft: 280 }));
  } else {
    data.member_roles.forEach((r, i) => {
      const path = `member_roles[${i}]`;
      const st = statusTag(data, path);
      const rel = r.relation ? ` (${r.relation})` : "";
      const role = r.decision_role ? ` - ${r.decision_role}` : " - [Cần xác nhận]";
      children.push(
        para(
          [
            run(`- ${r.label}${rel}${role}`),
            ...(st ? [run(` ${st}`, { size: SIZE_SMALL, color: "555555" })] : []),
          ],
          { indentLeft: 280, after: 40 },
        ),
      );
      const evP = evidencePara(data.evidence_index[path]);
      if (evP) children.push(evP);
    });
  }

  /* 3. Sinh hoạt hằng ngày */
  children.push(sectionHeading("3. Sinh hoạt hằng ngày"));
  const dailyItems = DAILY_FIELD_KEYS.filter(
    (k) => data.daily[k] !== null || data.field_status[`daily.${k}`] === "architect_edited",
  );
  if (dailyItems.length === 0) {
    children.push(para([run("Chưa có thông tin sinh hoạt hằng ngày (cần xác nhận).", { italics: true, color: "666666" })], { indentLeft: 280 }));
  } else {
    for (const k of dailyItems) {
      const val = data.daily[k];
      const path = `daily.${k}`;
      const st = statusTag(data, path);
      const display = val ? `${DAILY_VALUE_LABELS_VI[val] ?? val} (${val})` : "[Cần xác nhận]";
      children.push(
        para(
          [
            run(`- ${DAILY_FIELD_LABELS_VI[k]}: ${display}`),
            ...(st ? [run(` ${st}`, { size: SIZE_SMALL, color: "555555" })] : []),
          ],
          { indentLeft: 280, after: 40 },
        ),
      );
      const evP = evidencePara(data.evidence_index[path]);
      if (evP) children.push(evP);
    }
  }

  /* 4. Ưu tiên */
  children.push(sectionHeading("4. Ưu tiên (theo thứ tự khách nói)"));
  if (data.priorities.length === 0) {
    children.push(para([run("Chưa ghi nhận ưu tiên.", { italics: true, color: "666666" })], { indentLeft: 280 }));
  } else {
    data.priorities.forEach((pr, i) => {
      const path = `priorities[${i}]`;
      const st = statusTag(data, path);
      const keyLabel = pr.key
        ? ` [Khóa: ${PRIORITY_KEY_LABELS_VI[pr.key] ?? pr.key}]`
        : " [Cần xác nhận khóa]";
      children.push(
        para(
          [
            run(`${i + 1}. ${pr.label}`),
            run(keyLabel, { size: SIZE_SMALL, color: pr.key ? "166534" : "B45309" }),
            ...(st ? [run(` ${st}`, { size: SIZE_SMALL, color: "555555" })] : []),
          ],
          { indentLeft: 280, after: 40 },
        ),
      );
      const evP = evidencePara(data.evidence_index[path]);
      if (evP) children.push(evP);
    });
  }

  /* 5. Không gian */
  children.push(sectionHeading("5. Không gian & phong cách"));
  if (data.spaces.length === 0) {
    children.push(para([run("Chưa ghi nhận không gian.", { italics: true, color: "666666" })], { indentLeft: 280 }));
  } else {
    data.spaces.forEach((sp, i) => {
      const path = `spaces[${i}]`;
      const st = statusTag(data, path);
      const stanceTxt = sp.stance ? ` - ${SPACE_STANCE_LABELS_VI[sp.stance] ?? sp.stance}` : "";
      const keyTxt = sp.key ? ` [Khóa: ${SPACE_KEY_LABELS_VI[sp.key] ?? sp.key}]` : " [Cần xác nhận khóa]";
      children.push(
        para(
          [
            run(`- ${sp.label}${stanceTxt}`),
            run(keyTxt, { size: SIZE_SMALL, color: sp.key ? "166534" : "B45309" }),
            ...(st ? [run(` ${st}`, { size: SIZE_SMALL, color: "555555" })] : []),
          ],
          { indentLeft: 280, after: 40 },
        ),
      );
      const evP = evidencePara(data.evidence_index[path]);
      if (evP) children.push(evP);
    });
  }

  /* 6. Ngân sách */
  children.push(sectionHeading("6. Ngân sách"));
  const totalSt = statusTag(data, "budget.total_vnd");
  children.push(
    para(
      [
        run(
          `- Tổng ngân sách: ${data.budget.total_vnd !== null ? formatVnd(data.budget.total_vnd) : "[Cần xác nhận]"}`,
        ),
        ...(totalSt ? [run(` ${totalSt}`, { size: SIZE_SMALL, color: "555555" })] : []),
      ],
      { indentLeft: 280, after: 40 },
    ),
  );
  const totalEv = evidencePara(data.evidence_index["budget.total_vnd"]);
  if (totalEv) children.push(totalEv);

  data.budget.category_hints_vnd.forEach((h, i) => {
    const path = `budget.category_hints_vnd[${i}]`;
    const st = statusTag(data, path);
    const amt = h.amount_vnd !== null ? `: ${formatVnd(h.amount_vnd)}` : " [Cần xác nhận số tiền]";
    const keyTxt = h.key ? ` [Khóa: ${BUDGET_KEY_LABELS_VI[h.key] ?? h.key}]` : " [Cần xác nhận khóa]";
    children.push(
      para(
        [
          run(`- Hạng mục ${h.label}${amt}`),
          run(keyTxt, { size: SIZE_SMALL, color: h.key ? "166534" : "B45309" }),
          ...(st ? [run(` ${st}`, { size: SIZE_SMALL, color: "555555" })] : []),
        ],
        { indentLeft: 280, after: 40 },
      ),
    );
    const evP = evidencePara(data.evidence_index[path]);
    if (evP) children.push(evP);
  });

  const cutSt = statusTag(data, "budget.cut_first");
  if (data.budget.cut_first || cutSt) {
    const cutDisplay = data.budget.cut_first
      ? `${CUT_FIRST_LABELS_VI[data.budget.cut_first] ?? data.budget.cut_first} (${data.budget.cut_first})`
      : "[Cần xác nhận]";
    children.push(
      para(
        [
          run(`- Hạng mục cắt trước nếu thiếu ngân sách: ${cutDisplay}`),
          ...(cutSt ? [run(` ${cutSt}`, { size: SIZE_SMALL, color: "555555" })] : []),
        ],
        { indentLeft: 280, after: 40 },
      ),
    );
    const cutEv = evidencePara(data.evidence_index["budget.cut_first"]);
    if (cutEv) children.push(cutEv);
  }

  /* 7. Ghi chú nguyên văn */
  children.push(sectionHeading("7. Điều khách không chấp nhận & nhà hiện tại"));
  const notAcceptSt = statusTag(data, "notes.not_accept");
  children.push(
    para(
      [
        run(`- Không chấp nhận: ${data.notes.not_accept ?? "[Cần xác nhận]"}`),
        ...(notAcceptSt ? [run(` ${notAcceptSt}`, { size: SIZE_SMALL, color: "555555" })] : []),
      ],
      { indentLeft: 280, after: 40 },
    ),
  );
  const naEv = evidencePara(data.evidence_index["notes.not_accept"]);
  if (naEv) children.push(naEv);

  const curHomeSt = statusTag(data, "notes.current_home");
  if (data.notes.current_home || curHomeSt) {
    children.push(
      para(
        [
          run(`- Nhà hiện tại: ${data.notes.current_home ?? "[Cần xác nhận]"}`),
          ...(curHomeSt ? [run(` ${curHomeSt}`, { size: SIZE_SMALL, color: "555555" })] : []),
        ],
        { indentLeft: 280, after: 40 },
      ),
    );
    const chEv = evidencePara(data.evidence_index["notes.current_home"]);
    if (chEv) children.push(chEv);
  }

  /* 8. Lô đất */
  children.push(sectionHeading("8. Lô đất (điều khách nói, cần kiểm tra thực tế)"));
  if (data.site.stated_facts.length === 0) {
    children.push(para([run("Chưa ghi nhận thông tin lô đất.", { italics: true, color: "666666" })], { indentLeft: 280 }));
  } else {
    data.site.stated_facts.forEach((f, i) => {
      const path = `site.stated_facts[${i}]`;
      const st = statusTag(data, path);
      children.push(
        para(
          [
            run(`- ${f.text}`),
            ...(st ? [run(` ${st}`, { size: SIZE_SMALL, color: "555555" })] : []),
          ],
          { indentLeft: 280, after: 40 },
        ),
      );
      const evP = evidencePara(data.evidence_index[path]);
      if (evP) children.push(evP);
    });
  }
  if (data.site.needs_verification.length > 0) {
    children.push(
      para(
        [
          run("Cần kiểm tra: ", { bold: true, color: "B45309" }),
          run(data.site.needs_verification.join(", ")),
        ],
        { indentLeft: 280, after: 80 },
      ),
    );
  }

  /* 9. Mâu thuẫn (chỉ ghi lập trường, không phán đúng sai) */
  if (data.conflicts.length > 0) {
    children.push(sectionHeading("9. Mâu thuẫn giữa các thành viên (chỉ ghi lập trường)"));
    data.conflicts.forEach((c, ci) => {
      children.push(para([run(c.topic, { bold: true })], { indentLeft: 280, after: 40 }));
      c.positions.forEach((p, pi) => {
        const path = `conflicts[${ci}].positions[${pi}]`;
        children.push(
          para([run(`- ${p.who ? `${p.who}: ` : ""}${p.wants}`)], { indentLeft: 420, after: 30 }),
        );
        const evP = evidencePara(data.evidence_index[path]);
        if (evP) children.push(evP);
      });
    });
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: { width: A4_WIDTH, height: A4_HEIGHT },
            margin: {
              top: MARGIN_TOP,
              right: MARGIN_RIGHT,
              bottom: MARGIN_BOTTOM,
              left: MARGIN_LEFT,
            },
          },
        },
        footers: {
          default: buildFooter(disclaimer),
        },
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}

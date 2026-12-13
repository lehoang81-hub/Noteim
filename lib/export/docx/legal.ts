/**
 * P1 Phase 1.7b — Bộ dựng file Word (.docx) cho Gói luật sư:
 * - `buildLegalMinutesDocx`: Bản nháp biên bản tư vấn (A4, Times New Roman).
 * - `buildClientLetterDocx`: Thư tóm tắt gửi khách (giọng lịch sự, dễ đọc).
 *
 * Luật an toàn:
 * - Luôn in dòng lưu ý bản nháp ở đầu trang VÀ chân trang (không thể gỡ).
 * - Mục trống in rõ "Không được nhắc trong buổi làm việc".
 * - Giá trị null / số liệu lệch in rõ "Cần luật sư kiểm tra lại từ bản ghi âm".
 * - Khối "Rủi ro cần luật sư kiểm" chỉ in nguyên văn câu, không kèm giải thích pháp lý.
 * - Thuần JS, không đụng DB.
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

import { LAWYER_DRAFT_DISCLAIMER_VI } from "../../lawyer/types.ts";
import type {
  ClientLetterOutputData,
  LegalBullet,
  LegalMinutesOutputData,
} from "../../outputs/types.ts";

function stripXmlControlChars(input: string): string {
  return input.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
}

const FONT_NAME = "Times New Roman";
const SIZE_BODY = 26; // 13pt
const SIZE_SMALL = 22; // 11pt
const SIZE_HEADING = 28; // 14pt
const SIZE_TITLE = 32; // 16pt

const A4_WIDTH = 11906;
const A4_HEIGHT = 16838;
const MARGIN_LEFT = 1701;
const MARGIN_RIGHT = 1134;
const MARGIN_TOP = 1134;
const MARGIN_BOTTOM = 1134;

const NOT_MENTIONED_VI = "Không được nhắc trong buổi làm việc";
const NEEDS_LAWYER_CHECK_VI = "Cần luật sư kiểm tra lại từ bản ghi âm";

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
    spacing: { line: 290, before: opts.before ?? 0, after: opts.after ?? 100 },
    indent: opts.indentLeft ? { left: opts.indentLeft } : undefined,
    children,
  });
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
      para([run(disclaimer, { italics: true, size: 20, color: "666666" })], {
        alignment: AlignmentType.CENTER,
        after: 0,
      }),
    ],
  });
}

function renderBullets(items: LegalBullet[]): Paragraph[] {
  if (!items || items.length === 0) {
    return [para([run(NOT_MENTIONED_VI, { italics: true, color: "666666" })], { indentLeft: 320, after: 80 })];
  }
  return items.map((item) => {
    if (!item.text || !item.text.trim()) {
      const quoteSuffix = item.source_quote ? ` (Lời gốc: "${item.source_quote.slice(0, 180)}")` : "";
      return para(
        [
          run(`- [${NEEDS_LAWYER_CHECK_VI}]`, { bold: true, color: "B91C1C" }),
          ...(quoteSuffix ? [run(quoteSuffix, { italics: true, size: SIZE_SMALL, color: "555555" })] : []),
        ],
        { indentLeft: 320, after: 60 },
      );
    }
    const suffix = item.needs_confirmation.length > 0 ? ` [${NEEDS_LAWYER_CHECK_VI}]` : "";
    return para(
      [
        run(`- ${item.text.trim()}`),
        ...(suffix ? [run(suffix, { bold: true, size: SIZE_SMALL, color: "B45309" })] : []),
      ],
      { indentLeft: 320, after: 60 },
    );
  });
}

export type LegalMinutesDocxInput = {
  dateLabel: string;
  lawyerName?: string | null;
  officeName?: string | null;
  data: LegalMinutesOutputData;
};

export async function buildLegalMinutesDocx(input: LegalMinutesDocxInput): Promise<Buffer> {
  const disclaimer = LAWYER_DRAFT_DISCLAIMER_VI;
  const children: Array<Paragraph | Table> = [
    disclaimerBox(disclaimer),
    para([run("BẢN NHÁP BIÊN BẢN TƯ VẤN", { bold: true, size: SIZE_TITLE })], {
      alignment: AlignmentType.CENTER,
      before: 180,
      after: 60,
    }),
    para(
      [
        run(`Ngày làm việc: ${input.dateLabel}`, { italics: true, size: SIZE_SMALL, color: "555555" }),
        ...(input.lawyerName?.trim()
          ? [run(`   |   Luật sư: ${input.lawyerName.trim()}`, { italics: true, size: SIZE_SMALL, color: "555555" })]
          : []),
        ...(input.officeName?.trim()
          ? [run(`   |   Đơn vị: ${input.officeName.trim()}`, { italics: true, size: SIZE_SMALL, color: "555555" })]
          : []),
      ],
      { alignment: AlignmentType.CENTER, after: 180 },
    ),
  ];

  const sections: Array<{ title: string; bullets: LegalBullet[] }> = [
    { title: "1. Thông tin vụ việc", bullets: input.data.case_info },
    { title: "3. Tóm tắt sự việc khách kể", bullets: input.data.matter_summary },
    { title: "4. Câu hỏi khách đặt ra", bullets: input.data.client_questions },
    { title: "5. Nội dung luật sư đã tư vấn", bullets: input.data.advice_given },
    { title: "6. Tài liệu/chứng cứ được nhắc", bullets: input.data.documents_mentioned },
  ];

  // 2. Các bên
  children.push(para([run("2. Các bên", { bold: true, size: SIZE_HEADING })], { before: 140, after: 60 }));
  const parties = input.data.parties ?? [];
  if (parties.length === 0) {
    children.push(para([run(NOT_MENTIONED_VI, { italics: true, color: "666666" })], { indentLeft: 320, after: 80 }));
  } else {
    for (const p of parties) {
      children.push(
        para(
          [run(`- ${p.name}${p.role ? ` (${p.role})` : ""}${p.needs_confirmation.length > 0 ? ` [${NEEDS_LAWYER_CHECK_VI}]` : ""}`)],
          { indentLeft: 320, after: 60 },
        ),
      );
    }
  }

  for (const sec of sections) {
    children.push(para([run(sec.title, { bold: true, size: SIZE_HEADING })], { before: 140, after: 60 }));
    children.push(...renderBullets(sec.bullets));
  }

  // 7. Việc cần làm
  children.push(para([run("7. Việc cần làm", { bold: true, size: SIZE_HEADING })], { before: 140, after: 60 }));
  const tasks = input.data.tasks ?? [];
  if (tasks.length === 0) {
    children.push(para([run(NOT_MENTIONED_VI, { italics: true, color: "666666" })], { indentLeft: 320, after: 80 }));
  } else {
    for (const t of tasks) {
      if (!t.task || !t.task.trim()) {
        children.push(para([run(`- [${NEEDS_LAWYER_CHECK_VI}]`, { bold: true, color: "B91C1C" })], { indentLeft: 320, after: 60 }));
        continue;
      }
      const ownerSuffix = t.owner ? ` (người làm: ${t.owner})` : "";
      const suffix =
        t.needs_confirmation.length > 0 || !t.task ? ` [${NEEDS_LAWYER_CHECK_VI}]` : "";
      children.push(
        para(
          [
            run(`- ${t.task.trim()}${ownerSuffix}`),
            ...(suffix ? [run(suffix, { bold: true, size: SIZE_SMALL, color: "B45309" })] : []),
          ],
          { indentLeft: 320, after: 60 },
        ),
      );
    }
  }

  // Khối Rủi ro cần luật sư kiểm (chỉ nguyên văn, không giải thích)
  const risks = (input.data.risk_flags ?? []).slice(0, 15);
  if (risks.length > 0) {
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: {
          top: { style: BorderStyle.SINGLE, size: 6, color: "DC2626" },
          bottom: { style: BorderStyle.SINGLE, size: 6, color: "DC2626" },
          left: { style: BorderStyle.SINGLE, size: 12, color: "DC2626" },
          right: { style: BorderStyle.SINGLE, size: 6, color: "DC2626" },
          insideHorizontal: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
          insideVertical: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
        },
        rows: [
          new TableRow({
            children: [
              new TableCell({
                shading: { type: ShadingType.CLEAR, fill: "FEE2E2", color: "auto" },
                margins: { top: 100, bottom: 100, left: 160, right: 160 },
                children: [
                  para([run("RỦI RO CẦN LUẬT SƯ KIỂM (chỉ gắn nhãn, chưa kết luận)", { bold: true, color: "991B1B" })], { after: 60 }),
                  ...risks.map((r) =>
                    para([run(`- ${r.quote}`, { color: "7F1D1D" })], { indentLeft: 200, after: 40 }),
                  ),
                ],
              }),
            ],
          }),
        ],
      }),
    );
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

export type ClientLetterDocxInput = {
  dateLabel: string;
  lawyerName?: string | null;
  data: ClientLetterOutputData;
};

export async function buildClientLetterDocx(input: ClientLetterDocxInput): Promise<Buffer> {
  const disclaimer = LAWYER_DRAFT_DISCLAIMER_VI;
  const children: Array<Paragraph | Table> = [
    disclaimerBox(disclaimer),
    para([run("THƯ TÓM TẮT GỬI KHÁCH (BẢN NHÁP)", { bold: true, size: SIZE_TITLE })], {
      alignment: AlignmentType.CENTER,
      before: 180,
      after: 60,
    }),
    para([run(`Ngày làm việc: ${input.dateLabel}`, { italics: true, size: SIZE_SMALL, color: "555555" })], {
      alignment: AlignmentType.CENTER,
      after: 180,
    }),
  ];

  const greeting =
    input.data.greeting && input.data.greeting.trim()
      ? input.data.greeting.trim()
      : "Kính gửi anh/chị,";
  children.push(para([run(greeting)], { after: 120 }));

  const paragraphs = input.data.paragraphs ?? [];
  for (const p of paragraphs) {
    if (!p.text || !p.text.trim()) continue;
    const suffix = p.needs_confirmation.length > 0 ? ` [${NEEDS_LAWYER_CHECK_VI}]` : "";
    children.push(
      para(
        [
          run(p.text.trim()),
          ...(suffix ? [run(suffix, { bold: true, size: SIZE_SMALL, color: "B45309" })] : []),
        ],
        { after: 120 },
      ),
    );
  }
  if (paragraphs.every((p) => !p.text || !p.text.trim())) {
    children.push(para([run(NOT_MENTIONED_VI, { italics: true, color: "666666" })], { after: 120 }));
  }

  const preparations = (input.data.preparations ?? []).filter((p) => p.text && p.text.trim());
  if (preparations.length > 0) {
    children.push(para([run("Anh/chị cần chuẩn bị:", { bold: true })], { before: 120, after: 60 }));
    children.push(...renderBullets(preparations));
  }

  children.push(para([run("Trân trọng,", { italics: true })], { before: 180, after: 60 }));
  if (input.lawyerName?.trim()) {
    children.push(para([run(input.lawyerName.trim(), { italics: true })], { after: 0 }));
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

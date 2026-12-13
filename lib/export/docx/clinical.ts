/**
 * P1 Phase 1.7a — Bộ dựng file Word (.docx) cho Gói bác sĩ:
 * - `buildSoapNoteDocx`: Bản nháp bệnh án mẫu SOAP (A4, Times New Roman).
 * - `buildPatientInstructionsDocx`: Bản dặn dò bệnh nhân (dễ đọc, bảng thuốc gọn).
 *
 * Luật an toàn:
 * - Luôn in dòng lưu ý bản nháp ở đầu trang VÀ chân trang (không thể gỡ).
 * - Mục trống in rõ "Không được nhắc trong buổi khám".
 * - Giá trị null / số liệu lệch in rõ "Cần bác sĩ kiểm tra lại từ bản ghi âm".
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

import { DOCTOR_DRAFT_DISCLAIMER_VI } from "../../doctor/types.ts";
import type {
  ClinicalBullet,
  PatientInstructionsOutputData,
  SoapNoteOutputData,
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

const NOT_MENTIONED_VI = "Không được nhắc trong buổi khám";
const NEEDS_DOCTOR_CHECK_VI = "Cần bác sĩ kiểm tra lại từ bản ghi âm";

const THIN_BORDERS = {
  top: { style: BorderStyle.SINGLE, size: 4, color: "CCCCCC" },
  bottom: { style: BorderStyle.SINGLE, size: 4, color: "CCCCCC" },
  left: { style: BorderStyle.SINGLE, size: 4, color: "CCCCCC" },
  right: { style: BorderStyle.SINGLE, size: 4, color: "CCCCCC" },
  insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: "CCCCCC" },
  insideVertical: { style: BorderStyle.SINGLE, size: 4, color: "CCCCCC" },
} as const;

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
              para([
                run("LƯU Ý BẢN NHÁP: ", { bold: true, size: SIZE_SMALL, color: "92400E" }),
                run(disclaimer, { bold: true, size: SIZE_SMALL, color: "92400E" }),
              ], { after: 0 }),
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

function renderBullets(items: ClinicalBullet[]): Paragraph[] {
  if (!items || items.length === 0) {
    return [para([run(NOT_MENTIONED_VI, { italics: true, color: "666666" })], { indentLeft: 320, after: 80 })];
  }
  return items.map((item) => {
    if (!item.text || !item.text.trim()) {
      const quoteSuffix = item.source_quote ? ` (Lời gốc: "${item.source_quote.slice(0, 180)}")` : "";
      return para(
        [
          run(`- [${NEEDS_DOCTOR_CHECK_VI}]`, { bold: true, color: "B91C1C" }),
          ...(quoteSuffix ? [run(quoteSuffix, { italics: true, size: SIZE_SMALL, color: "555555" })] : []),
        ],
        { indentLeft: 320, after: 60 },
      );
    }
    const suffix =
      item.needs_confirmation.length > 0 ? ` [${NEEDS_DOCTOR_CHECK_VI}]` : "";
    return para(
      [
        run(`- ${item.text.trim()}`),
        ...(suffix ? [run(suffix, { bold: true, size: SIZE_SMALL, color: "B45309" })] : []),
      ],
      { indentLeft: 320, after: 60 },
    );
  });
}

function formatIsoDdMmYyyy(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export type SoapNoteDocxInput = {
  dateLabel: string;
  doctorName?: string | null;
  clinicName?: string | null;
  data: SoapNoteOutputData;
};

export async function buildSoapNoteDocx(input: SoapNoteDocxInput): Promise<Buffer> {
  const disclaimer = DOCTOR_DRAFT_DISCLAIMER_VI;
  const children: Array<Paragraph | Table> = [
    disclaimerBox(disclaimer),
    para([run("BẢN NHÁP BỆNH ÁN KHÁM BỆNH (MẪU SOAP)", { bold: true, size: SIZE_TITLE })], {
      alignment: AlignmentType.CENTER,
      before: 180,
      after: 60,
    }),
    para(
      [
        run(`Ngày khám: ${input.dateLabel}`, { italics: true, size: SIZE_SMALL, color: "555555" }),
        ...(input.doctorName?.trim()
          ? [run(`   |   Bác sĩ: ${input.doctorName.trim()}`, { italics: true, size: SIZE_SMALL, color: "555555" })]
          : []),
        ...(input.clinicName?.trim()
          ? [run(`   |   Cơ sở: ${input.clinicName.trim()}`, { italics: true, size: SIZE_SMALL, color: "555555" })]
          : []),
      ],
      { alignment: AlignmentType.CENTER, after: 180 },
    ),
  ];

  // Khối nổi bật Tiền sử dị ứng / Chống chỉ định
  const allergyItems = input.data.tien_su_di_ung?.items ?? [];
  const allergyParagraphs: Paragraph[] =
    allergyItems.length > 0
      ? allergyItems.map((b) =>
          para([run(`- ${b.text?.trim() || b.source_quote || NEEDS_DOCTOR_CHECK_VI}`, { bold: true, color: "991B1B" })], {
            indentLeft: 200,
            after: 40,
          }),
        )
      : [para([run(NOT_MENTIONED_VI, { italics: true, color: "555555" })], { after: 0 })];

  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: {
        top: { style: BorderStyle.SINGLE, size: 6, color: input.data.tien_su_di_ung?.has_allergy_mention ? "DC2626" : "CCCCCC" },
        bottom: { style: BorderStyle.SINGLE, size: 6, color: input.data.tien_su_di_ung?.has_allergy_mention ? "DC2626" : "CCCCCC" },
        left: { style: BorderStyle.SINGLE, size: 12, color: input.data.tien_su_di_ung?.has_allergy_mention ? "DC2626" : "CCCCCC" },
        right: { style: BorderStyle.SINGLE, size: 6, color: input.data.tien_su_di_ung?.has_allergy_mention ? "DC2626" : "CCCCCC" },
        insideHorizontal: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
        insideVertical: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
      },
      rows: [
        new TableRow({
          children: [
            new TableCell({
              shading: {
                type: ShadingType.CLEAR,
                fill: input.data.tien_su_di_ung?.has_allergy_mention ? "FEE2E2" : "F9FAFB",
                color: "auto",
              },
              margins: { top: 100, bottom: 100, left: 160, right: 160 },
              children: [
                para(
                  [
                    run("TIỀN SỬ DỊ ỨNG / CHỐNG CHỈ ĐỊNH", {
                      bold: true,
                      size: SIZE_BODY,
                      color: input.data.tien_su_di_ung?.has_allergy_mention ? "991B1B" : "374151",
                    }),
                  ],
                  { after: 60 },
                ),
                ...allergyParagraphs,
              ],
            }),
          ],
        }),
      ],
    }),
  );

  const sections: Array<{ title: string; bullets: ClinicalBullet[] }> = [
    { title: "1. Lý do khám", bullets: input.data.ly_do_kham },
    { title: "2. Bệnh sử", bullets: input.data.benh_su },
    { title: "3. Thuốc đang dùng", bullets: input.data.thuoc_dang_dung },
    { title: "4a. Khám và xét nghiệm (Chủ quan - S)", bullets: input.data.kham_xet_nghiem.chu_quan },
    { title: "4b. Khám và xét nghiệm (Khách quan - O)", bullets: input.data.kham_xet_nghiem.khach_quan },
    { title: "5. Đánh giá của bác sĩ (A)", bullets: input.data.danh_gia },
    { title: "6. Kế hoạch (P)", bullets: input.data.ke_hoach },
  ];

  for (const sec of sections) {
    children.push(para([run(sec.title, { bold: true, size: SIZE_HEADING })], { before: 140, after: 60 }));
    children.push(...renderBullets(sec.bullets));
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

export type PatientInstructionsDocxInput = {
  dateLabel: string;
  doctorName?: string | null;
  clinicName?: string | null;
  data: PatientInstructionsOutputData;
};

export async function buildPatientInstructionsDocx(input: PatientInstructionsDocxInput): Promise<Buffer> {
  const disclaimer = DOCTOR_DRAFT_DISCLAIMER_VI;
  const children: Array<Paragraph | Table> = [
    disclaimerBox(disclaimer),
    para([run("BẢN DẶN DÒ BỆNH NHÂN", { bold: true, size: SIZE_TITLE })], {
      alignment: AlignmentType.CENTER,
      before: 180,
      after: 60,
    }),
    para(
      [
        run(`Ngày khám: ${input.dateLabel}`, { italics: true, size: SIZE_SMALL, color: "555555" }),
        ...(input.doctorName?.trim()
          ? [run(`   |   Bác sĩ: ${input.doctorName.trim()}`, { italics: true, size: SIZE_SMALL, color: "555555" })]
          : []),
        ...(input.clinicName?.trim()
          ? [run(`   |   Cơ sở: ${input.clinicName.trim()}`, { italics: true, size: SIZE_SMALL, color: "555555" })]
          : []),
      ],
      { alignment: AlignmentType.CENTER, after: 180 },
    ),
  ];

  // 1. Bảng thuốc
  children.push(para([run("1. Thuốc và cách dùng", { bold: true, size: SIZE_HEADING })], { before: 80, after: 80 }));
  if (input.data.thuoc.length === 0) {
    children.push(para([run(NOT_MENTIONED_VI, { italics: true, color: "666666" })], { indentLeft: 320, after: 100 }));
  } else {
    const rows: TableRow[] = [
      new TableRow({
        tableHeader: true,
        children: [
          new TableCell({
            width: { size: 30, type: WidthType.PERCENTAGE },
            children: [para([run("Tên thuốc", { bold: true, size: SIZE_SMALL })], { after: 40 })],
          }),
          new TableCell({
            width: { size: 22, type: WidthType.PERCENTAGE },
            children: [para([run("Liều dùng", { bold: true, size: SIZE_SMALL })], { after: 40 })],
          }),
          new TableCell({
            width: { size: 30, type: WidthType.PERCENTAGE },
            children: [para([run("Cách dùng", { bold: true, size: SIZE_SMALL })], { after: 40 })],
          }),
          new TableCell({
            width: { size: 18, type: WidthType.PERCENTAGE },
            children: [para([run("Số ngày", { bold: true, size: SIZE_SMALL })], { after: 40 })],
          }),
        ],
      }),
      ...input.data.thuoc.map(
        (m) =>
          new TableRow({
            children: [
              new TableCell({
                children: [para([run(m.ten_thuoc, { bold: true, size: SIZE_SMALL })], { after: 40 })],
              }),
              new TableCell({
                children: [
                  para(
                    [
                      run(m.lieu_dung || NEEDS_DOCTOR_CHECK_VI, {
                        size: SIZE_SMALL,
                        italics: !m.lieu_dung,
                        color: m.lieu_dung ? undefined : "B91C1C",
                      }),
                    ],
                    { after: 40 },
                  ),
                ],
              }),
              new TableCell({
                children: [
                  para(
                    [
                      run(m.cach_dung || NEEDS_DOCTOR_CHECK_VI, {
                        size: SIZE_SMALL,
                        italics: !m.cach_dung,
                        color: m.cach_dung ? undefined : "666666",
                      }),
                    ],
                    { after: 40 },
                  ),
                ],
              }),
              new TableCell({
                children: [
                  para(
                    [
                      run(m.so_ngay || NEEDS_DOCTOR_CHECK_VI, {
                        size: SIZE_SMALL,
                        italics: !m.so_ngay,
                        color: m.so_ngay ? undefined : "666666",
                      }),
                    ],
                    { after: 40 },
                  ),
                ],
              }),
            ],
          }),
      ),
    ];
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: THIN_BORDERS,
        rows,
      }),
    );
  }

  // 2. Cần kiêng
  children.push(para([run("2. Điều cần lưu ý và kiêng", { bold: true, size: SIZE_HEADING })], { before: 140, after: 60 }));
  children.push(...renderBullets(input.data.can_kieng));

  // 3. Dấu hiệu cần đi khám ngay
  children.push(
    para([run("3. Dấu hiệu cần quay lại khám ngay", { bold: true, size: SIZE_HEADING })], { before: 140, after: 60 }),
  );
  children.push(...renderBullets(input.data.dau_hieu_can_di_kham_ngay));

  // 4. Hẹn tái khám
  children.push(para([run("4. Hẹn tái khám", { bold: true, size: SIZE_HEADING })], { before: 140, after: 60 }));
  if (!input.data.tai_kham) {
    children.push(para([run(NOT_MENTIONED_VI, { italics: true, color: "666666" })], { indentLeft: 320, after: 100 }));
  } else {
    const tk = input.data.tai_kham;
    const dateDisplay = tk.date_iso
      ? `${formatIsoDdMmYyyy(tk.date_iso)}${tk.confirmed ? "" : ` (${NEEDS_DOCTOR_CHECK_VI})`}`
      : tk.date_text
        ? `${tk.date_text} (${NEEDS_DOCTOR_CHECK_VI})`
        : NEEDS_DOCTOR_CHECK_VI;
    children.push(para([run(`- Thời gian: ${dateDisplay}`)], { indentLeft: 320, after: 60 }));
    if (tk.note) {
      children.push(para([run(`- Ghi chú: ${tk.note}`)], { indentLeft: 320, after: 60 }));
    }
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

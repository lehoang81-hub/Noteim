/**
 * P1 Phase 1.10 — Bộ dựng file Word (.docx) Biên bản họp theo khuôn mẫu văn bản hành chính Việt Nam.
 *
 * Thuần JS (dùng thư viện `docx`), KHÔNG đụng DB, test độc lập được.
 * Hỗ trợ 3 mẫu:
 * - `agency`: Cơ quan / doanh nghiệp
 * - `neighborhood`: Tổ dân phố / khu phố
 * - `parents`: Họp phụ huynh / lớp học
 */
import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";

import type {
  MeetingMinutesContent,
  MeetingMinutesMeta,
  MeetingMinutesTemplate,
} from "../../outputs/types";

const FONT_NAME = "Times New Roman";
const SIZE_BODY = 26; // 13pt (half-points)
const SIZE_SMALL = 24; // 12pt
const SIZE_TITLE = 28; // 14pt
const DOTS = "……………";
const SHORT_DOTS = "……";

// Khổ A4 (twips): 210mm x 297mm; lề trái 3cm (1701), phải/trên/dưới 2cm (1134)
const A4_WIDTH = 11906;
const A4_HEIGHT = 16838;
const MARGIN_LEFT = 1701;
const MARGIN_RIGHT = 1134;
const MARGIN_TOP = 1134;
const MARGIN_BOTTOM = 1134;

const NO_BORDERS = {
  top: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
  bottom: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
  left: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
  right: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
  insideHorizontal: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
  insideVertical: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
} as const;

const THIN_BORDERS = {
  top: { style: BorderStyle.SINGLE, size: 4, color: "333333" },
  bottom: { style: BorderStyle.SINGLE, size: 4, color: "333333" },
  left: { style: BorderStyle.SINGLE, size: 4, color: "333333" },
  right: { style: BorderStyle.SINGLE, size: 4, color: "333333" },
  insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: "333333" },
  insideVertical: { style: BorderStyle.SINGLE, size: 4, color: "333333" },
} as const;

/** Loại ký tự điều khiển không hợp lệ trong XML 1.0 (giữ nguyên dấu tiếng Việt, &, <, >, ", emoji). */
export function stripXmlControlChars(input: string): string {
  return input.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
}

function cleanText(value: string | null | undefined, fallback = DOTS): string {
  if (typeof value !== "string") return fallback;
  const trimmed = stripXmlControlChars(value).trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function run(
  text: string,
  opts: { bold?: boolean; italics?: boolean; size?: number } = {},
): TextRun {
  return new TextRun({
    text: stripXmlControlChars(text),
    font: FONT_NAME,
    size: opts.size ?? SIZE_BODY,
    bold: opts.bold,
    italics: opts.italics,
  });
}

function bodyPara(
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
    spacing: {
      line: 300, // ~1.25x
      before: opts.before ?? 0,
      after: opts.after ?? 100,
    },
    indent: opts.indentLeft ? { left: opts.indentLeft } : undefined,
    children,
  });
}

function toRoman(num: number): string {
  const map: Array<[number, string]> = [
    [10, "X"],
    [9, "IX"],
    [5, "V"],
    [4, "IV"],
    [1, "I"],
  ];
  let n = Math.max(1, num);
  let out = "";
  for (const [val, sym] of map) {
    while (n >= val) {
      out += sym;
      n -= val;
    }
  }
  return out;
}

function formatDateLine(locality: string | null | undefined, dateIso: string | null | undefined): string {
  const place = cleanText(locality, DOTS);
  if (dateIso && /^\d{4}-\d{2}-\d{2}$/.test(dateIso)) {
    const [y, m, d] = dateIso.split("-");
    return `${place}, ngày ${d} tháng ${m} năm ${y}`;
  }
  return `${place}, ngày ${SHORT_DOTS} tháng ${SHORT_DOTS} năm ${SHORT_DOTS}`;
}

function buildHeaderTable(meta: MeetingMinutesMeta): Table {
  const governing = meta.governing_body ? cleanText(meta.governing_body, "").toUpperCase() : "";
  const org = cleanText(meta.organization, DOTS).toUpperCase();
  const docNum = meta.document_number
    ? `Số: ${cleanText(meta.document_number, SHORT_DOTS)}`
    : `Số: ${SHORT_DOTS}/BB-${SHORT_DOTS}`;
  const dateLine = formatDateLine(meta.locality, meta.date_iso);

  const leftChildren: Paragraph[] = [];
  if (governing) {
    leftChildren.push(
      bodyPara([run(governing, { size: SIZE_SMALL })], {
        alignment: AlignmentType.CENTER,
        after: 20,
      }),
    );
  }
  leftChildren.push(
    bodyPara([run(org, { bold: true, size: SIZE_SMALL })], {
      alignment: AlignmentType.CENTER,
      after: 20,
    }),
    bodyPara([run("──────────", { size: 20 })], {
      alignment: AlignmentType.CENTER,
      after: 40,
    }),
    bodyPara([run(docNum, { size: SIZE_SMALL })], {
      alignment: AlignmentType.CENTER,
      after: 0,
    }),
  );

  const rightChildren: Paragraph[] = [
    bodyPara([run("CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM", { bold: true, size: SIZE_SMALL })], {
      alignment: AlignmentType.CENTER,
      after: 20,
    }),
    bodyPara([run("Độc lập – Tự do – Hạnh phúc", { bold: true, size: SIZE_BODY })], {
      alignment: AlignmentType.CENTER,
      after: 20,
    }),
    bodyPara([run("──────────────", { size: 20 })], {
      alignment: AlignmentType.CENTER,
      after: 40,
    }),
    bodyPara([run(dateLine, { italics: true, size: SIZE_SMALL })], {
      alignment: AlignmentType.CENTER,
      after: 0,
    }),
  ];

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: NO_BORDERS,
    rows: [
      new TableRow({
        children: [
          new TableCell({
            width: { size: 42, type: WidthType.PERCENTAGE },
            borders: NO_BORDERS,
            children: leftChildren,
          }),
          new TableCell({
            width: { size: 58, type: WidthType.PERCENTAGE },
            borders: NO_BORDERS,
            children: rightChildren,
          }),
        ],
      }),
    ],
  });
}

function buildTasksTable(tasks: MeetingMinutesContent["viec_can_lam"]): Table {
  const rows: TableRow[] = [
    new TableRow({
      tableHeader: true,
      children: [
        new TableCell({
          width: { size: 10, type: WidthType.PERCENTAGE },
          children: [bodyPara([run("STT", { bold: true, size: SIZE_SMALL })], { alignment: AlignmentType.CENTER, after: 40 })],
        }),
        new TableCell({
          width: { size: 55, type: WidthType.PERCENTAGE },
          children: [bodyPara([run("Nội dung công việc", { bold: true, size: SIZE_SMALL })], { alignment: AlignmentType.CENTER, after: 40 })],
        }),
        new TableCell({
          width: { size: 35, type: WidthType.PERCENTAGE },
          children: [bodyPara([run("Người phụ trách – Hạn", { bold: true, size: SIZE_SMALL })], { alignment: AlignmentType.CENTER, after: 40 })],
        }),
      ],
    }),
  ];

  if (tasks.length === 0) {
    rows.push(
      new TableRow({
        children: [
          new TableCell({
            children: [bodyPara([run("1", { size: SIZE_SMALL })], { alignment: AlignmentType.CENTER, after: 40 })],
          }),
          new TableCell({
            children: [bodyPara([run(DOTS, { size: SIZE_SMALL })], { after: 40 })],
          }),
          new TableCell({
            children: [bodyPara([run(DOTS, { size: SIZE_SMALL })], { after: 40 })],
          }),
        ],
      }),
    );
  } else {
    tasks.forEach((item, idx) => {
      const owner = cleanText(item.nguoi_phu_trach, DOTS);
      const due = cleanText(item.han, DOTS);
      rows.push(
        new TableRow({
          children: [
            new TableCell({
              children: [
                bodyPara([run(String(idx + 1), { size: SIZE_SMALL })], {
                  alignment: AlignmentType.CENTER,
                  after: 40,
                }),
              ],
            }),
            new TableCell({
              children: [bodyPara([run(cleanText(item.viec), { size: SIZE_SMALL })], { after: 40 })],
            }),
            new TableCell({
              children: [bodyPara([run(`${owner} – ${due}`, { size: SIZE_SMALL })], { after: 40 })],
            }),
          ],
        }),
      );
    });
  }

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: THIN_BORDERS,
    rows,
  });
}

function buildSignatureTable(
  data: MeetingMinutesContent,
  template: MeetingMinutesTemplate,
): Table {
  const rightTitle = template === "parents" ? "CHỦ TRÌ / GIÁO VIÊN CHỦ NHIỆM" : "CHỦ TRÌ";
  const secretaryName = data.thu_ky ? cleanText(data.thu_ky, "") : "";
  const chairName = data.chu_tri ? cleanText(data.chu_tri, "") : "";

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: NO_BORDERS,
    rows: [
      new TableRow({
        children: [
          new TableCell({
            width: { size: 50, type: WidthType.PERCENTAGE },
            borders: NO_BORDERS,
            children: [
              bodyPara([run("THƯ KÝ", { bold: true, size: SIZE_BODY })], {
                alignment: AlignmentType.CENTER,
                before: 200,
                after: 20,
              }),
              bodyPara([run("(Ký, ghi rõ họ tên)", { italics: true, size: SIZE_SMALL })], {
                alignment: AlignmentType.CENTER,
                after: 800,
              }),
              bodyPara([run(secretaryName || DOTS, { bold: Boolean(secretaryName), size: SIZE_BODY })], {
                alignment: AlignmentType.CENTER,
                after: 0,
              }),
            ],
          }),
          new TableCell({
            width: { size: 50, type: WidthType.PERCENTAGE },
            borders: NO_BORDERS,
            children: [
              bodyPara([run(rightTitle, { bold: true, size: SIZE_BODY })], {
                alignment: AlignmentType.CENTER,
                before: 200,
                after: 20,
              }),
              bodyPara([run("(Ký, ghi rõ họ tên)", { italics: true, size: SIZE_SMALL })], {
                alignment: AlignmentType.CENTER,
                after: 800,
              }),
              bodyPara([run(chairName || DOTS, { bold: Boolean(chairName), size: SIZE_BODY })], {
                alignment: AlignmentType.CENTER,
                after: 0,
              }),
            ],
          }),
        ],
      }),
    ],
  });
}

export async function buildMeetingMinutesDocx(
  data: MeetingMinutesContent,
  meta: MeetingMinutesMeta,
  template: MeetingMinutesTemplate,
): Promise<Buffer> {
  const children: Array<Paragraph | Table> = [buildHeaderTable(meta)];

  // Tiêu đề trung tâm theo từng mẫu
  if (template === "parents") {
    const classLabel = cleanText(meta.extra_unit, SHORT_DOTS);
    children.push(
      bodyPara([run(`BIÊN BẢN HỌP PHỤ HUYNH LỚP ${classLabel}`, { bold: true, size: SIZE_TITLE })], {
        alignment: AlignmentType.CENTER,
        before: 280,
        after: 60,
      }),
      bodyPara([run(`Năm học: ${cleanText(meta.school_year, DOTS)}`, { italics: true, size: SIZE_BODY })], {
        alignment: AlignmentType.CENTER,
        after: 60,
      }),
    );
  } else if (template === "neighborhood") {
    children.push(
      bodyPara([run("BIÊN BẢN HỌP", { bold: true, size: SIZE_TITLE })], {
        alignment: AlignmentType.CENTER,
        before: 280,
        after: 60,
      }),
      bodyPara(
        [
          run(
            `Tổ dân phố số ${cleanText(meta.extra_unit, SHORT_DOTS)}, phường/xã ${cleanText(meta.organization, DOTS)}`,
            { italics: true, size: SIZE_BODY },
          ),
        ],
        {
          alignment: AlignmentType.CENTER,
          after: 60,
        },
      ),
    );
  } else {
    children.push(
      bodyPara([run("BIÊN BẢN HỌP", { bold: true, size: SIZE_TITLE })], {
        alignment: AlignmentType.CENTER,
        before: 280,
        after: 60,
      }),
    );
  }

  if (data.ten_cuoc_hop && data.ten_cuoc_hop.trim()) {
    children.push(
      bodyPara([run(`Về việc: ${cleanText(data.ten_cuoc_hop)}`, { bold: true, size: SIZE_BODY })], {
        alignment: AlignmentType.CENTER,
        after: 180,
      }),
    );
  } else {
    children.push(
      bodyPara([run(`Về việc: ${DOTS}`, { bold: true, size: SIZE_BODY })], {
        alignment: AlignmentType.CENTER,
        after: 180,
      }),
    );
  }

  // Thông tin chung
  const chairLabel = template === "parents" ? "Giáo viên chủ nhiệm / Chủ trì: " : "Chủ trì: ";
  const attendeesText =
    data.thanh_phan.length > 0 ? data.thanh_phan.map((p) => cleanText(p, "")).filter(Boolean).join(", ") || DOTS : DOTS;
  const absentText =
    data.vang_mat.length > 0 ? data.vang_mat.map((p) => cleanText(p, "")).filter(Boolean).join(", ") || DOTS : DOTS;

  children.push(
    bodyPara([run("1. Thời gian: ", { bold: true }), run(cleanText(data.thoi_gian))]),
    bodyPara([run("2. Địa điểm: ", { bold: true }), run(cleanText(data.dia_diem))]),
    bodyPara([run(`3. ${chairLabel}`, { bold: true }), run(cleanText(data.chu_tri))]),
    bodyPara([run("4. Thư ký: ", { bold: true }), run(cleanText(data.thu_ky))]),
    bodyPara([run("5. Thành phần tham dự: ", { bold: true }), run(attendeesText)]),
    bodyPara([run("6. Vắng mặt: ", { bold: true }), run(absentText)], { after: 180 }),
  );

  // Nội dung cuộc họp
  const contentHeading =
    template === "neighborhood"
      ? "NỘI DUNG CUỘC HỌP VÀ Ý KIẾN CÁC HỘ DÂN"
      : template === "parents"
        ? "NỘI DUNG CUỘC HỌP, Ý KIẾN GIÁO VIÊN CHỦ NHIỆM VÀ KIẾN NGHỊ CỦA PHỤ HUYNH"
        : "NỘI DUNG CUỘC HỌP";

  children.push(bodyPara([run(contentHeading, { bold: true })], { before: 120, after: 100 }));

  if (data.noi_dung.length === 0) {
    children.push(bodyPara([run(`I. ${DOTS}`, { bold: true })]));
    children.push(bodyPara([run(`- ${DOTS}`)], { indentLeft: 360 }));
  } else {
    data.noi_dung.forEach((sec, idx) => {
      children.push(
        bodyPara([run(`${toRoman(idx + 1)}. ${cleanText(sec.van_de)}`, { bold: true })], {
          before: 80,
          after: 60,
        }),
      );
      if (sec.y_kien.length === 0) {
        children.push(bodyPara([run(`- ${DOTS}`)], { indentLeft: 360 }));
      } else {
        for (const opinion of sec.y_kien) {
          children.push(bodyPara([run(`- ${cleanText(opinion)}`)], { indentLeft: 360, after: 60 }));
        }
      }
    });
  }

  // Kết luận
  children.push(bodyPara([run("KẾT LUẬN", { bold: true })], { before: 160, after: 80 }));
  if (data.ket_luan.length === 0) {
    children.push(bodyPara([run(`- ${DOTS}`)], { indentLeft: 360 }));
  } else {
    for (const item of data.ket_luan) {
      children.push(bodyPara([run(`- ${cleanText(item)}`)], { indentLeft: 360, after: 60 }));
    }
  }

  // Công việc cần làm
  children.push(
    bodyPara([run("CÔNG VIỆC CẦN LÀM", { bold: true })], { before: 160, after: 100 }),
    buildTasksTable(data.viec_can_lam),
  );

  // Dòng kết thúc + chữ ký đối xứng
  children.push(
    bodyPara([run(`Cuộc họp kết thúc vào lúc ${DOTS} cùng ngày.`, { italics: true })], {
      before: 200,
      after: 120,
    }),
    buildSignatureTable(data, template),
  );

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
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}

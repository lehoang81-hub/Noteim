/**
 * P1 Phase 1.10 — Bộ dựng file Word (.docx) chung cho Bản tóm tắt (`summary`)
 * và Bản chép lời (`transcript`). Thuần JS, không đụng DB.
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

export const MAX_DOCX_TRANSCRIPT_SEGMENTS = 5000;
export const MAX_DOCX_TRANSCRIPT_CHARS = 1_500_000;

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

function formatSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) {
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export type SummaryDocxInput = {
  title: string;
  dateLabel: string;
  executiveSummary: string | null;
  topics: Array<{
    title: string;
    bullets: Array<{ text: string; timestamp_sec?: number }>;
  }>;
  actionItems: Array<{
    task: string;
    assignee?: string | null;
    due_date?: string | null;
    done?: boolean;
  }>;
};

export async function buildSummaryDocx(input: SummaryDocxInput): Promise<Buffer> {
  const children: Array<Paragraph | Table> = [
    para([run(input.title.trim() || "Tóm tắt buổi ghi âm", { bold: true, size: SIZE_TITLE })], {
      after: 60,
    }),
    para([run(`Ngày: ${input.dateLabel}`, { italics: true, size: SIZE_SMALL, color: "555555" })], {
      after: 200,
    }),
  ];

  if (input.executiveSummary && input.executiveSummary.trim()) {
    children.push(
      para([run("Tóm tắt chính", { bold: true, size: SIZE_HEADING })], { before: 80, after: 80 }),
      para([run(input.executiveSummary.trim())], { after: 160 }),
    );
  }

  if (input.topics.length > 0) {
    children.push(
      para([run("Các nội dung chính", { bold: true, size: SIZE_HEADING })], { before: 80, after: 80 }),
    );
    for (const topic of input.topics) {
      children.push(para([run(topic.title.trim(), { bold: true })], { before: 60, after: 60 }));
      for (const b of topic.bullets) {
        const prefix = typeof b.timestamp_sec === "number" ? `[${formatSec(b.timestamp_sec)}] ` : "";
        children.push(
          para([run(`- ${prefix}${b.text.trim()}`)], { indentLeft: 320, after: 60 }),
        );
      }
    }
  }

  if (input.actionItems.length > 0) {
    children.push(
      para([run("Việc cần làm", { bold: true, size: SIZE_HEADING })], { before: 140, after: 80 }),
    );
    const rows: TableRow[] = [
      new TableRow({
        tableHeader: true,
        children: [
          new TableCell({
            width: { size: 10, type: WidthType.PERCENTAGE },
            children: [para([run("STT", { bold: true, size: SIZE_SMALL })], { alignment: AlignmentType.CENTER, after: 40 })],
          }),
          new TableCell({
            width: { size: 55, type: WidthType.PERCENTAGE },
            children: [para([run("Công việc", { bold: true, size: SIZE_SMALL })], { after: 40 })],
          }),
          new TableCell({
            width: { size: 35, type: WidthType.PERCENTAGE },
            children: [para([run("Phụ trách / Hạn", { bold: true, size: SIZE_SMALL })], { after: 40 })],
          }),
        ],
      }),
      ...input.actionItems.map((item, idx) => {
        const statusMark = item.done ? "[X] " : "";
        const metaParts = [item.assignee?.trim(), item.due_date?.trim()].filter(Boolean);
        return new TableRow({
          children: [
            new TableCell({
              children: [para([run(String(idx + 1), { size: SIZE_SMALL })], { alignment: AlignmentType.CENTER, after: 40 })],
            }),
            new TableCell({
              children: [para([run(`${statusMark}${item.task.trim()}`, { size: SIZE_SMALL })], { after: 40 })],
            }),
            new TableCell({
              children: [para([run(metaParts.join(" – ") || "……………", { size: SIZE_SMALL })], { after: 40 })],
            }),
          ],
        });
      }),
    ];
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: THIN_BORDERS,
        rows,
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
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}

export type TranscriptDocxInput = {
  title: string;
  dateLabel: string;
  uncertaintyNote?: string | null;
  segments: Array<{
    speakerLabel: string;
    startSec: number;
    text: string;
  }>;
};

export async function buildTranscriptDocx(input: TranscriptDocxInput): Promise<Buffer> {
  if (input.segments.length > MAX_DOCX_TRANSCRIPT_SEGMENTS) {
    throw new Error("export_too_large");
  }
  let totalChars = 0;
  for (const s of input.segments) {
    totalChars += s.text.length + s.speakerLabel.length;
    if (totalChars > MAX_DOCX_TRANSCRIPT_CHARS) {
      throw new Error("export_too_large");
    }
  }

  const children: Paragraph[] = [
    para([run(input.title.trim() || "Bản chép lời", { bold: true, size: SIZE_TITLE })], {
      after: 60,
    }),
    para([run(`Ngày: ${input.dateLabel}`, { italics: true, size: SIZE_SMALL, color: "555555" })], {
      after: 140,
    }),
  ];

  if (input.uncertaintyNote && input.uncertaintyNote.trim()) {
    children.push(
      para(
        [
          run("Lưu ý nhận dạng người nói: ", { bold: true, size: SIZE_SMALL }),
          run(input.uncertaintyNote.trim(), { italics: true, size: SIZE_SMALL }),
        ],
        { after: 160 },
      ),
    );
  }

  if (input.segments.length === 0) {
    children.push(para([run("Chưa có nội dung bản chép lời.", { italics: true })]));
  } else {
    for (const seg of input.segments) {
      children.push(
        para(
          [
            run(`[${formatSec(seg.startSec)}] `, { size: SIZE_SMALL, color: "555555" }),
            run(`${seg.speakerLabel}: `, { bold: true }),
            run(seg.text.trim()),
          ],
          { after: 80 },
        ),
      );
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
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}

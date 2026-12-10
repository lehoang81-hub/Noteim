/**
 * Hàm thuần tạo file lịch RFC 5545 (.ics) và liên kết mẫu Google Calendar
 * cho các việc có hạn (`due_date`) đã xác nhận trong `action_items` (P1 Phase 1.6 — B).
 *
 * Nguyên tắc bảo mật & chuẩn:
 * - Chỉ đưa `SUMMARY` (≤ 120 ký tự) và `DESCRIPTION` ("Từ Noteim" + người phụ trách nếu có).
 * - KHÔNG kèm bản chữ, tiêu đề buổi hay liên kết nội bộ.
 * - Sự kiện cả ngày (`VALUE=DATE`), `DTEND` = ngày hôm sau (`YYYYMMDD+1`).
 * - Escape ký tự đặc biệt RFC 5545 (`\`, `;`, `,`, xuống dòng) và gập dòng theo giới hạn 75 byte UTF-8.
 */

export const ICS_SUMMARY_MAX_LEN = 120;
const ICS_MAX_OCTETS = 75;

export interface CalendarTaskInput {
  task: string;
  owner: string | null;
  due_date: string;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Kiểm tra `due_date` hợp lệ (YYYY-MM-DD có thật trên lịch) và không nằm trong `needs_confirmation`. */
export function isActionItemDueDateConfirmed(item: {
  due_date: string | null;
  needs_confirmation?: string[];
}): item is { due_date: string; needs_confirmation?: string[] } {
  if (!item.due_date) return false;
  if (item.needs_confirmation?.includes("due_date")) return false;
  return parseIsoDateParts(item.due_date) !== null;
}

function parseIsoDateParts(iso: string): { year: number; month: number; day: number } | null {
  const m = ISO_DATE_RE.exec(iso.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function toYyyyMmDd(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}${pad2(month)}${pad2(day)}`;
}

/** Cộng đúng 1 ngày lịch (xử lý cuối tháng, cuối năm, năm nhuận 29/02). */
export function addOneDayYyyyMmDd(isoDate: string): { start: string; end: string } {
  const parts = parseIsoDateParts(isoDate);
  if (!parts) {
    throw new Error("invalid_due_date");
  }
  const start = toYyyyMmDd(parts.year, parts.month, parts.day);
  const next = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + 1));
  const end = toYyyyMmDd(
    next.getUTCFullYear(),
    next.getUTCMonth() + 1,
    next.getUTCDate(),
  );
  return { start, end };
}

/** Chuẩn hóa SUMMARY (bỏ xuống dòng/tab, cắt ≤ 120 ký tự). */
export function buildCalendarSummary(task: string): string {
  return task
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, ICS_SUMMARY_MAX_LEN)
    .trim();
}

/** Chuẩn hóa DESCRIPTION tối thiểu: "Từ Noteim" + người phụ trách nếu có. Không kèm bản chữ/tiêu đề buổi. */
export function buildCalendarDescription(owner: string | null): string {
  const cleanOwner = owner
    ? owner
        .replace(/[\r\n\t]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 80)
    : "";
  return cleanOwner ? `Từ Noteim\nPhụ trách: ${cleanOwner}` : "Từ Noteim";
}

/** Escape giá trị TEXT theo RFC 5545 §3.3.11: `\` -> `\\`, `;` -> `\;`, `,` -> `\,`, newline -> `\n`. */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

/** Gập dòng theo RFC 5545 §3.1: mỗi dòng tối đa 75 byte UTF-8, dòng tiếp theo bắt đầu bằng 1 dấu cách. */
export function foldIcsLine(line: string, maxOctets = ICS_MAX_OCTETS): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= maxOctets) return line;

  const chunks: string[] = [];
  let current = "";
  let currentBytes = 0;
  let limit = maxOctets;

  for (const ch of line) {
    const chBytes = encoder.encode(ch).length;
    if (currentBytes + chBytes > limit && current.length > 0) {
      chunks.push(current);
      current = ` ${ch}`;
      currentBytes = 1 + chBytes;
      limit = maxOctets;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current.length > 0) chunks.push(current);
  return chunks.join("\r\n");
}

function formatUtcDtstamp(date: Date): string {
  return (
    `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}` +
    `T${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`
  );
}

function randomUid(): string {
  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.randomUUID === "function") {
    return `${globalThis.crypto.randomUUID()}@noteim`;
  }
  return `noteim-${Date.now()}-${Math.random().toString(16).slice(2)}@noteim`;
}

export function buildIcs(
  item: CalendarTaskInput,
  opts?: { uid?: string; dtstamp?: Date },
): string {
  const { start, end } = addOneDayYyyyMmDd(item.due_date);
  const summary = buildCalendarSummary(item.task);
  const description = buildCalendarDescription(item.owner);
  const uid = opts?.uid ?? randomUid();
  const dtstamp = formatUtcDtstamp(opts?.dtstamp ?? new Date());

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Noteim//ActionItem//VI",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${dtstamp}`,
    `DTSTART;VALUE=DATE:${start}`,
    `DTEND;VALUE=DATE:${end}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  return `${lines.map((l) => foldIcsLine(l)).join("\r\n")}\r\n`;
}

export function buildGoogleCalendarUrl(item: CalendarTaskInput): string {
  const { start, end } = addOneDayYyyyMmDd(item.due_date);
  const summary = buildCalendarSummary(item.task);
  const description = buildCalendarDescription(item.owner);
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: summary,
    dates: `${start}/${end}`,
    details: description,
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

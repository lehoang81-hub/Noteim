/**
 * Hàm thuần định dạng dòng gửi sang ChiaMoney và văn bản chia sẻ cho POI/Incident
 * (P1 Phase 1.5 — docs/P1-5-dac-ta-noi-app.md mục 2.2 & 2.3).
 *
 * Nguyên tắc:
 * - Không gọi API ngoài, không đụng DB, không dùng AI.
 * - Che số có từ 9 chữ số trở lên (số điện thoại, số tài khoản).
 * - Không ghép `cho X` cho `participants` (vì bên ChiaMoney `cho X` nghĩa là trả hộ X).
 * - Khi gửi nhiều: tối đa 40 dòng và 4000 ký tự; vượt thì báo lỗi rõ, không cắt ngầm.
 */
import type {
  ExpenseIntentData,
  IncidentIntentData,
  PoiIntentData,
} from "./types";

export const CHIAMONEY_MAX_LINES = 40;
export const CHIAMONEY_MAX_CHARS = 4000;
export const CHIAMONEY_NOTE_MAX_LEN = 60;

export type ChiaMoneyWarningCode =
  | "missing_amount"
  | "non_vnd_currency"
  | "select_participants";

export interface ChiaMoneyLineResult {
  line: string;
  warnings: string[];
  warningCodes: ChiaMoneyWarningCode[];
}

export type ChiaMoneyBatchResult =
  | {
      ok: true;
      text: string;
      lineCount: number;
      charCount: number;
      warnings: string[];
      warningCodes: ChiaMoneyWarningCode[];
    }
  | {
      ok: false;
      error: "empty" | "missing_amount" | "too_many_lines" | "too_many_chars";
      lineCount: number;
      charCount: number;
    };

/** Che mọi chuỗi số có từ 9 chữ số trở lên (SĐT, số tài khoản), kể cả có dấu cách/chấm/gạch. */
export function maskSensitiveNumbers(input: string): string {
  // Bắt chuỗi bắt đầu và kết thúc bằng chữ số, xen giữa có thể có khoảng trắng/dấu chấm/dấu gạch
  return input.replace(/\d[\d.\-\s]{7,}\d|\d{9,}/g, (match) => {
    const digits = match.replace(/\D/g, "");
    if (digits.length >= 9) return "***";
    return match;
  });
}

/**
 * Bỏ các cụm giống SỐ TIỀN khỏi phần nội dung (ví dụ "850k", "1tr2", "850.000", "120 nghìn", "25 USD").
 * Lý do: bộ tách dòng của ChiaMoney cộng mọi số tiền trên một dòng, nên ghi chú "ăn lẩu 850k"
 * cộng số tiền "850.000" bị đọc thành 850.850. Giữ số lượng nhỏ ("2 tô", "x3") và ngày đã tách riêng.
 */
export function stripMoneyLikeTokens(input: string): string {
  return input
    // Số + đơn vị tiền: 850k, 850 k, 1tr2, 1,5tr, 120 nghìn, 2 triệu, 3 củ, 50đ, 25 usd
    .replace(
      /(?<![\p{L}\d])\d+(?:[.,]\d+)*\s*(?:k|nghìn|nghin|ngàn|ngan|tr(?:iệu|ieu)?\d*|củ|cu|đồng|dong|đ|vnd|usd|eur|\$)(?![\p{L}])/giu,
      " ",
    )
    // Số có dấu chấm/phẩy nghìn: 850.000, 1,200,000
    .replace(/(?<![\p{L}\d])\d{1,3}(?:[.,]\d{3})+(?![\p{L}\d])/gu, " ")
    // Số trơn từ 4 chữ số trở lên (dễ bị đọc thành tiền)
    .replace(/(?<![\p{L}\d/])\d{4,}(?![\p{L}\d/])/gu, " ")
    // Ngày dd/mm trong ghi chú (ngày đã đặt đầu dòng)
    .replace(/(?<![\d])\d{1,2}\/\d{1,2}(?:\/\d{2,4})?(?![\d])/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function sanitizeInlineText(raw: string): string {
  const cleaned = raw
    .replace(/[\r\n\t|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return maskSensitiveNumbers(cleaned);
}

/** Định dạng ngày ISO (`YYYY-MM-DD` hoặc ISO timestamp) sang `dd/mm` theo múi giờ chỉ định. */
function formatDateDdMm(rawDate: string | null | undefined, tz: string): string | null {
  if (!rawDate) return null;
  const trimmed = rawDate.trim();
  if (!trimmed) return null;

  // Ngày lịch thuần YYYY-MM-DD -> lấy trực tiếp dd/mm không bị lệch múi giờ
  const plainMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (plainMatch) {
    const year = Number(plainMatch[1]);
    const month = Number(plainMatch[2]);
    const day = Number(plainMatch[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const probe = new Date(Date.UTC(year, month - 1, day));
    if (
      probe.getUTCFullYear() !== year ||
      probe.getUTCMonth() !== month - 1 ||
      probe.getUTCDate() !== day
    ) {
      return null;
    }
    return `${plainMatch[3]}/${plainMatch[2]}`;
  }

  // ISO datetime đầy đủ -> chuyển theo múi giờ (mặc định Asia/Ho_Chi_Minh)
  const parsed = new Date(trimmed);
  if (!Number.isFinite(parsed.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    day: "2-digit",
    month: "2-digit",
  }).formatToParts(parsed);
  const dd = parts.find((p) => p.type === "day")?.value;
  const mm = parts.find((p) => p.type === "month")?.value;
  if (!dd || !mm) return null;
  return `${dd}/${mm}`;
}

function formatVndInteger(amount: number): string {
  const rounded = Math.round(amount);
  return rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

export function canSendToChiaMoney(data: ExpenseIntentData): boolean {
  return (
    typeof data.amount_vnd === "number" &&
    Number.isFinite(data.amount_vnd) &&
    data.amount_vnd > 0
  );
}

export function formatChiaMoneyLine(
  data: ExpenseIntentData,
  opts: { tz: "Asia/Ho_Chi_Minh" } = { tz: "Asia/Ho_Chi_Minh" },
): ChiaMoneyLineResult {
  const warnings: string[] = [];
  const warningCodes: ChiaMoneyWarningCode[] = [];

  if (!canSendToChiaMoney(data)) {
    return {
      line: "",
      warnings: ["Cần xác nhận số tiền trước khi gửi sang ChiaMoney"],
      warningCodes: ["missing_amount"],
    };
  }

  const parts: string[] = [];

  // 1. Ngày (dd/mm theo giờ VN)
  const datePart = formatDateDdMm(data.date, opts.tz);
  if (datePart) parts.push(datePart);

  // 2. Nội dung: note, fallback category; bỏ \r\n\t|, che số >= 9 chữ số, rút gọn tối đa 60 ký tự
  const rawDesc =
    data.note && data.note.trim().length > 0
      ? data.note
      : data.category && data.category.trim().length > 0
        ? data.category
        : "";
  const sanitizedDesc = stripMoneyLikeTokens(sanitizeInlineText(rawDesc))
    .slice(0, CHIAMONEY_NOTE_MAX_LEN)
    .trim();
  if (sanitizedDesc) parts.push(sanitizedDesc);

  // 3. Số tiền
  const currency = (data.currency ?? "VND").trim().toUpperCase() || "VND";
  const amount = data.amount_vnd as number;
  if (currency === "VND") {
    parts.push(formatVndInteger(amount));
  } else {
    parts.push(`${amount} ${currency}`);
    warnings.push("ChiaMoney sẽ hỏi lại tỷ giá");
    warningCodes.push("non_vnd_currency");
  }

  // 4. Người trả
  const payer = data.payer ? sanitizeInlineText(data.payer) : "";
  if (payer) {
    parts.push(`${payer} trả`);
  }

  // 5. Người cùng chia: KHÔNG ghép `cho X`, chỉ thêm cảnh báo nếu có dữ liệu
  const hasParticipants =
    Array.isArray(data.participants) &&
    data.participants.some((p) => typeof p === "string" && p.trim().length > 0);
  if (hasParticipants) {
    warnings.push("Chọn người cùng chia trong ChiaMoney");
    warningCodes.push("select_participants");
  }

  return {
    line: parts.join(" "),
    warnings,
    warningCodes,
  };
}

export function formatChiaMoneyBatch(
  items: ExpenseIntentData[],
  opts: { tz: "Asia/Ho_Chi_Minh" } = { tz: "Asia/Ho_Chi_Minh" },
): ChiaMoneyBatchResult {
  if (items.length === 0) {
    return { ok: false, error: "empty", lineCount: 0, charCount: 0 };
  }
  if (items.length > CHIAMONEY_MAX_LINES) {
    return {
      ok: false,
      error: "too_many_lines",
      lineCount: items.length,
      charCount: 0,
    };
  }

  const lines: string[] = [];
  const warningSet = new Set<string>();
  const codeSet = new Set<ChiaMoneyWarningCode>();

  for (const item of items) {
    const res = formatChiaMoneyLine(item, opts);
    if (!res.line || res.warningCodes.includes("missing_amount")) {
      return { ok: false, error: "missing_amount", lineCount: items.length, charCount: 0 };
    }
    lines.push(res.line);
    for (const w of res.warnings) warningSet.add(w);
    for (const c of res.warningCodes) codeSet.add(c);
  }

  const text = lines.join("\n");
  if (text.length > CHIAMONEY_MAX_CHARS) {
    return {
      ok: false,
      error: "too_many_chars",
      lineCount: lines.length,
      charCount: text.length,
    };
  }

  return {
    ok: true,
    text,
    lineCount: lines.length,
    charCount: text.length,
    warnings: [...warningSet],
    warningCodes: [...codeSet],
  };
}

/**
 * Chuẩn hóa URL mở ChiaMoney: chỉ trả về `${origin}/share-target`,
 * KHÔNG bao giờ gắn query hay hash để không rò nội dung lên URL.
 */
export function getChiaMoneyShareUrl(rawBaseUrl: string | undefined): string | null {
  if (!rawBaseUrl) return null;
  const trimmed = rawBaseUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return `${parsed.origin}/share-target`;
  } catch {
    return null;
  }
}

/**
 * Định dạng văn bản dễ đọc cho thẻ `poi` (mục 2.3) để dán vào Zalo hoặc gửi ban quản lý.
 * Tọa độ CHỈ đính kèm khi người dùng đã xác nhận `use_session_geo = true` và buổi có vị trí.
 */
export function formatPoiPlainText(
  data: PoiIntentData,
  sessionGeo?: { lat: number; lng: number } | null,
  prefix = "Điểm",
): string {
  const parts: string[] = [];
  const name = data.name ? sanitizeInlineText(data.name) : "";
  if (name) {
    parts.push(`${prefix}: ${name}`);
  } else {
    parts.push(`${prefix}:`);
  }

  const note = data.note ? sanitizeInlineText(data.note) : "";
  if (note) parts.push(note);

  if (
    data.use_session_geo &&
    sessionGeo &&
    Number.isFinite(sessionGeo.lat) &&
    Number.isFinite(sessionGeo.lng)
  ) {
    parts.push(`${sessionGeo.lat.toFixed(5)}, ${sessionGeo.lng.toFixed(5)}`);
  }

  return parts.join(" - ");
}

/**
 * Định dạng văn bản dễ đọc cho thẻ `incident` (mục 2.3) để dán vào Zalo hoặc gửi ban quản lý.
 */
export function formatIncidentPlainText(
  data: IncidentIntentData,
  labels?: {
    prefix?: string;
    severity?: Record<"low" | "medium" | "high", string>;
  },
): string {
  const prefix = labels?.prefix ?? "Sự cố";
  const sevMap = labels?.severity ?? {
    low: "Thấp",
    medium: "Trung bình",
    high: "Cao",
  };
  const parts: string[] = [];
  const summary = data.summary ? sanitizeInlineText(data.summary) : "";
  parts.push(summary ? `${prefix}: ${summary}` : `${prefix}:`);

  if (data.severity && sevMap[data.severity]) {
    parts.push(sevMap[data.severity]);
  }
  if (data.location_text) {
    const loc = sanitizeInlineText(data.location_text);
    if (loc) parts.push(loc);
  }
  if (data.time_text) {
    const tm = sanitizeInlineText(data.time_text);
    if (tm) parts.push(tm);
  }

  return parts.join(" - ");
}

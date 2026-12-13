/**
 * P1 Phase 1.7b — Kiểu dữ liệu và hàm làm sạch thuần cho Gói luật sư.
 * Không đụng DB, không bao giờ ném lỗi với đầu vào bất kỳ.
 *
 * Ghi chú cờ: buổi luật sư dùng cột MỚI `sessions.is_privileged` (không tái dùng
 * `is_health_data`): thêm cột có DEFAULT là an toàn nhất cho prod (không đổi tên
 * cột đang có, không đổi ngữ nghĩa dữ liệu cũ, ứng dụng cũ không vỡ khi deploy).
 * Cơ chế cấu hình tương tự `doctor_prefs` nhưng đặt trong jsonb riêng
 * `users.lawyer_prefs` để hai gói không ghi đè cấu hình của nhau.
 */
import { z } from "zod";

export const DEFAULT_LEGAL_RETENTION_DAYS = 7;
export const MIN_LEGAL_RETENTION_DAYS = 1;
export const MAX_LEGAL_RETENTION_DAYS = 365;
export const MAX_CUSTOM_LEGAL_TERMS = 200;
export const MAX_CUSTOM_TERM_LENGTH = 60;

/** Hằng số riêng của Gói luật sư (khác bản bác sĩ — bắt buộc gắn vào mọi đầu ra). */
export const LAWYER_DRAFT_DISCLAIMER_VI =
  "Bản nháp do AI soạn từ bản ghi âm. Cần luật sư kiểm tra và xác nhận trước khi dùng.";

export const LawyerPrefsSchema = z.object({
  enabled: z.boolean().default(false),
  default_retention_days: z
    .number()
    .int()
    .min(MIN_LEGAL_RETENTION_DAYS)
    .max(MAX_LEGAL_RETENTION_DAYS)
    .default(DEFAULT_LEGAL_RETENTION_DAYS),
  custom_terms: z.array(z.string().max(MAX_CUSTOM_TERM_LENGTH)).max(MAX_CUSTOM_LEGAL_TERMS).default([]),
  lawyer_display_name: z.string().trim().max(120).nullable().optional().default(null),
});

export type LawyerPrefs = z.infer<typeof LawyerPrefsSchema>;

export const DEFAULT_LAWYER_PREFS: LawyerPrefs = {
  enabled: false,
  default_retention_days: DEFAULT_LEGAL_RETENTION_DAYS,
  custom_terms: [],
  lawyer_display_name: null,
};

/**
 * Làm sạch một thuật ngữ pháp lý riêng do luật sư nhập:
 * - Loại ký tự điều khiển, `<`, `>`, dấu ngoặc kép/backtick, xuống dòng.
 * - Gộp khoảng trắng, cắt tối đa 60 ký tự.
 * - Bỏ chuỗi rỗng hoặc chỉ toàn dấu câu.
 * Không bao giờ ném lỗi.
 */
export function sanitizeCustomLegalTerm(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const cleaned = raw
      .replace(/[\u0000-\u001F\u007F<>`"'\\]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_CUSTOM_TERM_LENGTH)
      .trim();
    if (!cleaned) return null;
    if (!/[\p{L}\p{N}]/u.test(cleaned)) return null;
    return cleaned;
  } catch {
    return null;
  }
}

/**
 * Chuẩn hóa danh sách từ riêng của luật sư: làm sạch từng mục, khử trùng không phân biệt
 * hoa/thường theo tiếng Việt, giữ thứ tự nhập và cắt tối đa 200 từ. Không bao giờ ném lỗi.
 */
export function sanitizeCustomLegalTerms(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= MAX_CUSTOM_LEGAL_TERMS) break;
    const clean = sanitizeCustomLegalTerm(item);
    if (!clean) continue;
    const key = clean.toLocaleLowerCase("vi");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

/** Chuẩn hóa đối tượng `lawyer_prefs` đọc từ DB hoặc request client; không bao giờ ném lỗi. */
export function normalizeLawyerPrefs(raw: unknown): LawyerPrefs {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_LAWYER_PREFS, custom_terms: [] };
  }
  const obj = raw as Record<string, unknown>;
  const enabled = obj.enabled === true;
  const rawDays = Number(obj.default_retention_days);
  const default_retention_days =
    Number.isFinite(rawDays) &&
    rawDays >= MIN_LEGAL_RETENTION_DAYS &&
    rawDays <= MAX_LEGAL_RETENTION_DAYS
      ? Math.round(rawDays)
      : DEFAULT_LEGAL_RETENTION_DAYS;
  const custom_terms = sanitizeCustomLegalTerms(obj.custom_terms);
  const rawName = typeof obj.lawyer_display_name === "string"
    ? obj.lawyer_display_name
        .replace(/[\u0000-\u001F\u007F<>]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 120)
    : "";
  return {
    enabled,
    default_retention_days,
    custom_terms,
    lawyer_display_name: rawName || null,
  };
}

/**
 * P1 Phase 1.7a — Kiểu dữ liệu và hàm làm sạch thuần cho Gói bác sĩ.
 * Không đụng DB, không bao giờ ném lỗi với đầu vào bất kỳ.
 */
import { z } from "zod";

export const DEFAULT_CLINICAL_RETENTION_DAYS = 7;
export const MIN_CLINICAL_RETENTION_DAYS = 1;
export const MAX_CLINICAL_RETENTION_DAYS = 365;
export const MAX_CUSTOM_MEDICAL_TERMS = 200;
export const MAX_CUSTOM_TERM_LENGTH = 60;

export const DOCTOR_DRAFT_DISCLAIMER_VI =
  "Bản nháp do AI soạn từ bản ghi âm. Cần bác sĩ kiểm tra và xác nhận trước khi dùng.";

export const DoctorPrefsSchema = z.object({
  enabled: z.boolean().default(false),
  default_retention_days: z
    .number()
    .int()
    .min(MIN_CLINICAL_RETENTION_DAYS)
    .max(MAX_CLINICAL_RETENTION_DAYS)
    .default(DEFAULT_CLINICAL_RETENTION_DAYS),
  custom_terms: z.array(z.string().max(MAX_CUSTOM_TERM_LENGTH)).max(MAX_CUSTOM_MEDICAL_TERMS).default([]),
  doctor_display_name: z.string().trim().max(120).nullable().optional().default(null),
});

export type DoctorPrefs = z.infer<typeof DoctorPrefsSchema>;

export const DEFAULT_DOCTOR_PREFS: DoctorPrefs = {
  enabled: false,
  default_retention_days: DEFAULT_CLINICAL_RETENTION_DAYS,
  custom_terms: [],
  doctor_display_name: null,
};

/**
 * Làm sạch một thuật ngữ y khoa riêng do bác sĩ nhập:
 * - Loại ký tự điều khiển, `<`, `>`, dấu ngoặc kép/backtick, xuống dòng.
 * - Gộp khoảng trắng, cắt tối đa 60 ký tự.
 * - Bỏ chuỗi rỗng hoặc chỉ toàn dấu câu.
 * Không bao giờ ném lỗi.
 */
export function sanitizeCustomMedicalTerm(raw: unknown): string | null {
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
 * Chuẩn hóa danh sách từ riêng của bác sĩ: làm sạch từng mục, khử trùng không phân biệt
 * hoa/thường theo tiếng Việt, giữ thứ tự nhập và cắt tối đa 200 từ. Không bao giờ ném lỗi.
 */
export function sanitizeCustomMedicalTerms(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= MAX_CUSTOM_MEDICAL_TERMS) break;
    const clean = sanitizeCustomMedicalTerm(item);
    if (!clean) continue;
    const key = clean.toLocaleLowerCase("vi");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

/** Chuẩn hóa đối tượng `doctor_prefs` đọc từ DB hoặc request client; không bao giờ ném lỗi. */
export function normalizeDoctorPrefs(raw: unknown): DoctorPrefs {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_DOCTOR_PREFS, custom_terms: [] };
  }
  const obj = raw as Record<string, unknown>;
  const enabled = obj.enabled === true;
  const rawDays = Number(obj.default_retention_days);
  const default_retention_days =
    Number.isFinite(rawDays) &&
    rawDays >= MIN_CLINICAL_RETENTION_DAYS &&
    rawDays <= MAX_CLINICAL_RETENTION_DAYS
      ? Math.round(rawDays)
      : DEFAULT_CLINICAL_RETENTION_DAYS;
  const custom_terms = sanitizeCustomMedicalTerms(obj.custom_terms);
  const rawName = typeof obj.doctor_display_name === "string"
    ? obj.doctor_display_name
        .replace(/[\u0000-\u001F\u007F<>]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 120)
    : "";
  return {
    enabled,
    default_retention_days,
    custom_terms,
    doctor_display_name: rawName || null,
  };
}

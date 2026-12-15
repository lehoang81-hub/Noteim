/**
 * P3-01 — Kiểu dữ liệu và hàm làm sạch thuần cho Gói KTS (chế độ "Buổi khách
 * hàng của studio"). Không đụng DB, không bao giờ ném lỗi với đầu vào bất kỳ.
 *
 * Cơ chế cấu hình khuôn `lawyer_prefs`: jsonb riêng `users.kts_prefs` để các
 * gói không ghi đè cấu hình của nhau. Mức nhạy cảm của buổi là 'client' theo
 * `lib/data/sensitivity.ts`; dòng bản nháp bắt buộc gắn vào mọi đầu ra
 * (hằng số riêng, khác bản luật sư/bác sĩ).
 */
import { z } from "zod";

export const DEFAULT_KTS_RETENTION_DAYS = 7;
export const MIN_KTS_RETENTION_DAYS = 1;
export const MAX_KTS_RETENTION_DAYS = 365;
export const MAX_CUSTOM_KTS_TERMS = 200;
export const MAX_CUSTOM_KTS_TERM_LENGTH = 60;

/** Hằng số riêng của Gói KTS (đặc tả P3 mục 15) — bắt buộc gắn vào mọi đầu ra. */
export const KTS_DRAFT_DISCLAIMER_VI =
  "Bản nháp do AI soạn từ bản ghi âm. Hãy đối chiếu với khách trước khi dùng.";

/** Dòng bản nháp bắt buộc cho Word và thư Zalo (đặc tả P3 mục 11, P3-02). */
export const KTS_EXPORT_DISCLAIMER_VI =
  "Bản nháp do AI soạn từ bản ghi âm, hãy đối chiếu với khách trước khi dùng.";

/**
 * Siêu dữ liệu xác nhận xem lại nội bộ studio (P3-02).
 * CHÚ Ý HỢP ĐỒNG v0.1.1: hai trường này chỉ dùng nội bộ Noteim (lưu trong JSONB
 * `session_outputs.data`), KHÔNG được đưa vào bất kỳ payload gửi ra ngoài nào.
 */
export type NeedsProfileReviewMeta = {
  reviewed_at?: string | null;
  reviewed_by?: string | null;
};

export const KtsPrefsSchema = z.object({
  enabled: z.boolean().default(false),
  default_retention_days: z
    .number()
    .int()
    .min(MIN_KTS_RETENTION_DAYS)
    .max(MAX_KTS_RETENTION_DAYS)
    .default(DEFAULT_KTS_RETENTION_DAYS),
  custom_terms: z.array(z.string().max(MAX_CUSTOM_KTS_TERM_LENGTH)).max(MAX_CUSTOM_KTS_TERMS).default([]),
});

export type KtsPrefs = z.infer<typeof KtsPrefsSchema>;

export const DEFAULT_KTS_PREFS: KtsPrefs = {
  enabled: false,
  default_retention_days: DEFAULT_KTS_RETENTION_DAYS,
  custom_terms: [],
};

/**
 * Làm sạch một từ riêng ngành xây dựng do studio nhập:
 * - Loại ký tự điều khiển, `<`, `>`, dấu ngoặc kép/backtick, xuống dòng.
 * - Gộp khoảng trắng, cắt tối đa 60 ký tự.
 * - Bỏ chuỗi rỗng hoặc chỉ toàn dấu câu.
 * Không bao giờ ném lỗi.
 */
export function sanitizeCustomKtsTerm(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const cleaned = raw
      .replace(/[\u0000-\u001F\u007F<>`"'\\]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_CUSTOM_KTS_TERM_LENGTH)
      .trim();
    if (!cleaned) return null;
    if (!/[\p{L}\p{N}]/u.test(cleaned)) return null;
    return cleaned;
  } catch {
    return null;
  }
}

/**
 * Chuẩn hóa danh sách từ riêng của studio: làm sạch từng mục, khử trùng không
 * phân biệt hoa/thường theo tiếng Việt, giữ thứ tự nhập và cắt tối đa 200 từ.
 * Không bao giờ ném lỗi.
 */
export function sanitizeCustomKtsTerms(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= MAX_CUSTOM_KTS_TERMS) break;
    const clean = sanitizeCustomKtsTerm(item);
    if (!clean) continue;
    const key = clean.toLocaleLowerCase("vi");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

/** Đọc `users.kts_prefs` an toàn: sai hình dạng → trả DEFAULT; không bao giờ ném lỗi. */
export function normalizeKtsPrefs(raw: unknown): KtsPrefs {
  try {
    const parsed = KtsPrefsSchema.parse(raw ?? {});
    return {
      enabled: parsed.enabled === true,
      default_retention_days: parsed.default_retention_days,
      custom_terms: sanitizeCustomKtsTerms(parsed.custom_terms),
    };
  } catch {
    return { ...DEFAULT_KTS_PREFS };
  }
}

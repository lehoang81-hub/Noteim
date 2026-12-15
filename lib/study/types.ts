/**
 * P2-01 — Kiểu dữ liệu và hàm làm sạch thuần cho Gói sinh viên (chế độ "Buổi học").
 * Không đụng DB, không bao giờ ném lỗi với đầu vào bất kỳ (khuôn `lib/kts/types.ts`).
 *
 * Cơ chế cấu hình khuôn `lawyer_prefs`/`kts_prefs`: jsonb riêng `users.student_prefs`
 * để các gói không ghi đè cấu hình của nhau. Buổi học là buổi BÌNH THƯỜNG về nhạy
 * cảm (`sessions.sensitivity = 'normal'`, đặc tả P2 mục 7/9.4) — KHÔNG thêm cột
 * nhạy cảm, KHÔNG ẩn khỏi MCP. Dòng bản nháp bắt buộc gắn vào mọi đầu ra.
 */
import { z } from "zod";

export const MAX_CUSTOM_STUDENT_TERMS = 200;
export const MAX_CUSTOM_STUDENT_TERM_LENGTH = 60;

/** Nhận biết "đây là buổi học" bằng MẪU hệ thống đã có — KHÔNG thêm cột vào `sessions`. */
export const STUDY_TEMPLATE_ID = "student_lecture";

/** Dòng bản nháp bắt buộc trên màn và mọi bản xuất/chép (đặc tả P2 mục 2.3). */
export const STUDY_DRAFT_DISCLAIMER_VI =
  "Bản nháp do AI soạn từ bản ghi âm, hãy đối chiếu với bài giảng.";

export const StudentPrefsSchema = z.object({
  enabled: z.boolean().default(false),
  /** Mốc nhắc đồng ý nhẹ ("xin phép giảng viên và theo quy định của trường") lần đầu bật. */
  consent_at: z.string().max(40).nullable().default(null),
  custom_terms: z
    .array(z.string().max(MAX_CUSTOM_STUDENT_TERM_LENGTH))
    .max(MAX_CUSTOM_STUDENT_TERMS)
    .default([]),
});

export type StudentPrefs = z.infer<typeof StudentPrefsSchema>;

export const DEFAULT_STUDENT_PREFS: StudentPrefs = {
  enabled: false,
  consent_at: null,
  custom_terms: [],
};

/**
 * Làm sạch một từ riêng do sinh viên nhập: loại ký tự điều khiển, `<`, `>`,
 * dấu ngoặc kép/backtick, xuống dòng; gộp khoảng trắng, cắt tối đa 60 ký tự;
 * bỏ chuỗi rỗng hoặc chỉ toàn dấu câu. Không bao giờ ném lỗi.
 */
export function sanitizeCustomStudentTerm(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const cleaned = raw
      .replace(/[\u0000-\u001F\u007F<>`"'\\]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_CUSTOM_STUDENT_TERM_LENGTH)
      .trim();
    if (!cleaned) return null;
    if (!/[\p{L}\p{N}]/u.test(cleaned)) return null;
    return cleaned;
  } catch {
    return null;
  }
}

/**
 * Chuẩn hóa danh sách từ riêng của sinh viên: làm sạch từng mục, khử trùng
 * không phân biệt hoa/thường theo tiếng Việt, giữ thứ tự nhập, tối đa 200 từ.
 * Không bao giờ ném lỗi.
 */
export function sanitizeCustomStudentTerms(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= MAX_CUSTOM_STUDENT_TERMS) break;
    const clean = sanitizeCustomStudentTerm(item);
    if (!clean) continue;
    const key = clean.toLocaleLowerCase("vi");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

/** Đọc `users.student_prefs` an toàn: sai hình dạng → trả DEFAULT; không bao giờ ném lỗi. */
export function normalizeStudentPrefs(raw: unknown): StudentPrefs {
  try {
    const parsed = StudentPrefsSchema.parse(raw ?? {});
    return {
      enabled: parsed.enabled === true,
      consent_at: typeof parsed.consent_at === "string" ? parsed.consent_at : null,
      custom_terms: sanitizeCustomStudentTerms(parsed.custom_terms),
    };
  } catch {
    return { ...DEFAULT_STUDENT_PREFS };
  }
}

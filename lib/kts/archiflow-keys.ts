/**
 * P3-01 — Bảng khóa liệt kê của Archi-Flow dùng cho hồ sơ nhu cầu (`needs_profile`).
 *
 * NGUỒN SỰ THẬT: đặc tả P3 mục 4 yêu cầu chép NGUYÊN VĂN từ
 * `src/lib/brief-rules.ts` của repo Archi-Flow (`lehoang81-hub/tuvanthietkenhanh`)
 * và có test hợp đồng đối chiếu — KHÔNG chép từ mô tả hợp đồng.
 *
 * ⚠️ CAN-HỌI (P3-01): repo Archi-Flow là repo riêng và sandbox hiện không có
 * quyền đọc (git clone hỏi mật khẩu, trang repo 404). Trong PR này:
 * - `DAILY_*` và `CUT_FIRST_KEYS`: chép NGUYÊN VĂN từ hợp đồng v0.1.1 mục 4
 *   (bảng đầy đủ có trong hợp đồng — bốn giá trị wake, bốn cook, ba dish,
 *   ba nightWake, bốn cut_first).
 * - `PRIORITY_KEYS`, `SPACE_KEYS`, `BUDGET_KEYS`: ĐỂ BẢNG RỖNG, kèm cờ
 *   `ARCHIFLOW_KEYS_PENDING_SOURCE = true`. Không bịa khóa: validator sẽ đưa
 *   mọi giá trị ưu tiên/không gian/ngân sách về null + "cần xác nhận" cho tới
 *   khi chủ dự án dán nguyên văn `brief-rules.ts` để thay ba bảng này.
 * Thay bảng = thay đúng một dòng mỗi bảng, test hợp đồng trong
 * `tests/unit/needs-validator.test.mjs` sẽ đối chiếu lại khi có nguồn.
 */

/** Cờ: ba bảng khóa (ưu tiên / không gian / ngân sách) CHƯA có nguồn nguyên văn. */
export const ARCHIFLOW_KEYS_PENDING_SOURCE = true;

/** Ghi chú nguồn cho từng bảng (in vào báo cáo + comment test). */
export const KEY_SOURCES = {
  daily: "docs/contracts/lien-app-v0.1.md mục 4 (v0.1.1) — chép nguyên văn",
  cut_first: "docs/contracts/lien-app-v0.1.md mục 4 (v0.1.1) — chép nguyên văn",
  priorities: "CHƯA CÓ NGUỒN — cần src/lib/brief-rules.ts của Archi-Flow (can-hoi)",
  spaces: "CHƯA CÓ NGUỒN — cần src/lib/brief-rules.ts của Archi-Flow (can-hoi)",
  budget: "CHƯA CÓ NGUỒN — cần src/lib/brief-rules.ts của Archi-Flow (can-hoi)",
} as const;

/* ---------- daily — giá trị liệt kê hợp đồng v0.1.1 mục 4 (nguyên văn) ---------- */

export const DAILY_WAKE_KEYS: readonly string[] = ["h5", "h530", "h630", "after7"];
export const DAILY_COOK_KEYS: readonly string[] = ["rarely", "1", "2", "3"];
export const DAILY_DISH_KEYS: readonly string[] = ["fried", "steamed", "rarelyCook"];
export const DAILY_NIGHT_WAKE_KEYS: readonly string[] = ["elders", "kids", "none"];

/* ---------- cut_first — giá trị liệt kê hợp đồng v0.1.1 mục 4 (nguyên văn) ---------- */

export const CUT_FIRST_KEYS: readonly string[] = [
  "sanVuon",
  "noiThatRoi",
  "thietBiCaoCap",
  "nhaThongMinh",
];

/* ---------- Ba bảng CHƯA có nguồn nguyên văn — rỗng an toàn ---------- */

/**
 * 12 khóa ưu tiên của Archi-Flow. RỖNG CHỜ NGUỒN: mọi giá trị ưu tiên AI trích
 * sẽ có `key: null` + chip "cần xác nhận" (không đoán) cho tới khi thay bảng.
 */
export const PRIORITY_KEYS: readonly string[] = [];

/**
 * 6 khóa không gian của Archi-Flow (giá trị stance là `like|dislike|skip`).
 * RỖNG CHỜ NGUỒN — khóa nào không nằm trong bảng sẽ có `key: null`.
 */
export const SPACE_KEYS: readonly string[] = [];

/** Giá trị stance của không gian (nguyên văn hợp đồng v0.1.1 mục 4). */
export const SPACE_STANCE_KEYS: readonly string[] = ["like", "dislike", "skip"];

/**
 * 8 khóa ngân sách (`BUDGET_KEYS`) của Archi-Flow. RỖNG CHỜ NGUỒN: gợi ý tiền
 * theo hạng mục chỉ giữ nhãn nguyên văn khách nói (key null) + "cần xác nhận".
 */
export const BUDGET_KEYS: readonly string[] = [];

/**
 * Kiểm một giá trị có nằm trong bảng khóa hay không — thuần, không ném lỗi.
 * Giá trị ngoài bảng → caller đặt null + "cần xác nhận" (đặc tả P3 mục 4).
 */
export function isKnownKey(table: readonly string[], value: unknown): boolean {
  if (typeof value !== "string") return false;
  const v = value.trim();
  if (!v) return false;
  return table.includes(v);
}

/**
 * P3-01 — Bảng khóa liệt kê của Archi-Flow dùng cho hồ sơ nhu cầu (`needs_profile`).
 *
 * NGUỒN SỰ THẬT: đặc tả P3 mục 4 — chép NGUYÊN VĂN từ
 * `src/lib/brief-rules.ts` của repo Archi-Flow (`lehoang81-hub/tuvanthietkenhanh`),
 * và có test hợp đồng đối chiếu — KHÔNG chép từ mô tả hợp đồng.
 *
 * Nguồn ba bảng ưu tiên/không gian/ngân sách: chủ dự án cung cấp NGUYÊN VĂN từ
 * `src/lib/brief-rules.ts`, commit `8ecbb5f` (2026-12-14) — chép đúng thứ tự,
 * không sửa. Bảng daily/cut_first chép NGUYÊN VĂN hợp đồng liên app v0.1.1
 * mục 4 (docs/contracts/lien-app-v0.1.md — cùng nguồn brief-rules.ts).
 * Test hợp đồng trong `tests/unit/needs-validator.test.mjs` đối chiếu từng bảng.
 * Giá trị ngoài bảng → caller đặt null + "cần xác nhận" (không đoán).
 */

/** Ghi chú nguồn cho từng bảng (in vào báo cáo + comment test). */
export const KEY_SOURCES = {
  daily: "docs/contracts/lien-app-v0.1.md mục 4 (v0.1.1) — chép nguyên văn",
  cut_first: "docs/contracts/lien-app-v0.1.md mục 4 (v0.1.1) — chép nguyên văn",
  priorities:
    "src/lib/brief-rules.ts của Archi-Flow, commit 8ecbb5f — nguyên văn chủ dự án cung cấp (2026-12-14)",
  spaces:
    "src/lib/brief-rules.ts của Archi-Flow, commit 8ecbb5f — nguyên văn chủ dự án cung cấp (2026-12-14)",
  budget:
    "src/lib/brief-rules.ts của Archi-Flow, commit 8ecbb5f — nguyên văn chủ dự án cung cấp (2026-12-14)",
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

/* ---------- priorities — 12 khóa ưu tiên (brief-rules.ts @8ecbb5f, nguyên văn) ---------- */

export const PRIORITY_KEYS: readonly string[] = [
  "thongThoang",
  "riengTu",
  "anhSangTuNhien",
  "deLauDon",
  "nhieuChoCatDo",
  "phongThuy",
  "tietKiemDien",
  "anNinh",
  "sangTrongTiepKhach",
  "anToanNguoiGia",
  "anToanTreNho",
  "nhieuCayXanh",
];

/* ---------- spaces — 6 khóa không gian (brief-rules.ts @8ecbb5f, nguyên văn) ---------- */

export const SPACE_KEYS: readonly string[] = [
  "goAmToiGian",
  "dongDuong",
  "toiSangTrong",
  "trangSang",
  "nhieuCayXanh",
  "mauSacVui",
];

/** Giá trị stance của không gian (nguyên văn hợp đồng v0.1.1 mục 4). */
export const SPACE_STANCE_KEYS: readonly string[] = ["like", "dislike", "skip"];

/* ---------- budget — 8 khóa hạng mục (brief-rules.ts @8ecbb5f, nguyên văn) ---------- */

export const BUDGET_KEYS: readonly string[] = [
  "phanTho",
  "hoanThien",
  "noiThatDong",
  "noiThatRoi",
  "thietBi",
  "dienNheNhaThongMinh",
  "sanVuon",
  "duPhong",
];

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

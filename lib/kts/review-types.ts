/**
 * P3-02 — Kiểu dữ liệu và nhãn hiển thị tiếng Việt cho luồng KTS xem lại, sửa,
 * xác nhận hồ sơ nhu cầu (`needs_profile`).
 *
 * Không sửa `lib/outputs/types.ts` (luật chống đè file với P2-01).
 * Mọi bảng khóa liệt kê đều lấy từ `lib/kts/archiflow-keys.ts`.
 */
import type { NeedsProfileOutputData } from "../outputs/types.ts";
import type { NeedsProfileReviewMeta } from "./types.ts";

export type ReviewedNeedsProfileData = NeedsProfileOutputData & NeedsProfileReviewMeta;

export type NeedsReviewOutputResponse = {
  id: string;
  session_id: string;
  kind: "needs_profile";
  status: "ready";
  data: ReviewedNeedsProfileData;
  updated_at: string;
  created_at: string;
};

export type NeedsReviewEditResult = {
  changed: boolean;
  output: NeedsReviewOutputResponse;
};

export const MEMBER_FIELD_KEYS = [
  "elders",
  "adults",
  "kidsUnder10",
  "kidsOver10",
  "helper",
  "workFromHome",
  "pets",
] as const;

export type MemberFieldKey = (typeof MEMBER_FIELD_KEYS)[number];

export const DAILY_FIELD_KEYS = ["wake", "cook", "dish", "nightWake"] as const;
export type DailyFieldKey = (typeof DAILY_FIELD_KEYS)[number];

export const MEMBER_LABELS_VI: Record<MemberFieldKey, string> = {
  elders: "Người lớn tuổi",
  adults: "Người lớn",
  kidsUnder10: "Trẻ dưới 10 tuổi",
  kidsOver10: "Trẻ trên 10 tuổi",
  helper: "Người giúp việc",
  workFromHome: "Làm việc tại nhà",
  pets: "Thú cưng",
};

export const DAILY_FIELD_LABELS_VI: Record<DailyFieldKey, string> = {
  wake: "Giờ thức dậy",
  cook: "Tần suất nấu ăn",
  dish: "Món hay nấu",
  nightWake: "Đêm có ai dậy",
};

export const DAILY_VALUE_LABELS_VI: Record<string, string> = {
  h5: "5h00",
  h530: "5h30",
  h630: "6h30",
  after7: "Sau 7h",
  rarely: "Ít nấu",
  "1": "1 bữa/ngày",
  "2": "2 bữa/ngày",
  "3": "3 bữa/ngày",
  fried: "Chiên xào nhiều",
  steamed: "Luộc hấp nhẹ",
  rarelyCook: "Ít nấu ăn",
  elders: "Người lớn tuổi",
  kids: "Trẻ nhỏ",
  none: "Không có",
};

export const CUT_FIRST_LABELS_VI: Record<string, string> = {
  sanVuon: "Sân vườn",
  noiThatRoi: "Nội thất rời",
  thietBiCaoCap: "Thiết bị cao cấp",
  nhaThongMinh: "Nhà thông minh",
};

export const PRIORITY_KEY_LABELS_VI: Record<string, string> = {
  thongThoang: "Thông thoáng",
  riengTu: "Riêng tư",
  anhSangTuNhien: "Ánh sáng tự nhiên",
  deLauDon: "Dễ lau dọn",
  nhieuChoCatDo: "Nhiều chỗ cất đồ",
  phongThuy: "Phong thủy",
  tietKiemDien: "Tiết kiệm điện",
  anNinh: "An ninh",
  sangTrongTiepKhach: "Sang trọng tiếp khách",
  anToanNguoiGia: "An toàn người già",
  anToanTreNho: "An toàn trẻ nhỏ",
  nhieuCayXanh: "Nhiều cây xanh",
};

export const SPACE_KEY_LABELS_VI: Record<string, string> = {
  goAmToiGian: "Gỗ ấm tối giản",
  dongDuong: "Đông Dương",
  toiSangTrong: "Tối sang trọng",
  trangSang: "Trắng sáng",
  nhieuCayXanh: "Nhiều cây xanh",
  mauSacVui: "Màu sắc vui",
};

export const SPACE_STANCE_LABELS_VI: Record<string, string> = {
  like: "Thích",
  dislike: "Không thích",
  skip: "Bỏ qua",
};

export const BUDGET_KEY_LABELS_VI: Record<string, string> = {
  phanTho: "Phần thô",
  hoanThien: "Hoàn thiện",
  noiThatDong: "Nội thất đóng",
  noiThatRoi: "Nội thất rời",
  thietBi: "Thiết bị",
  dienNheNhaThongMinh: "Điện nhẹ và nhà thông minh",
  sanVuon: "Sân vườn",
  duPhong: "Dự phòng",
};

/** Trích siêu dữ liệu xem lại nội bộ từ JSONB `data` mà không tin kiểu lạ. */
export function readReviewMeta(raw: unknown): { reviewed_at: string | null; reviewed_by: string | null } {
  if (!raw || typeof raw !== "object") return { reviewed_at: null, reviewed_by: null };
  const obj = raw as Record<string, unknown>;
  const reviewedAt = typeof obj.reviewed_at === "string" && obj.reviewed_at.trim() ? obj.reviewed_at.trim() : null;
  const reviewedBy = typeof obj.reviewed_by === "string" && obj.reviewed_by.trim() ? obj.reviewed_by.trim() : null;
  if (!reviewedAt || !reviewedBy) return { reviewed_at: null, reviewed_by: null };
  return { reviewed_at: reviewedAt, reviewed_by: reviewedBy };
}

/** Kiểm tra hồ sơ có ít nhất một trường do KTS đã sửa tay hay không. */
export function hasArchitectEdits(data: NeedsProfileOutputData | null | undefined): boolean {
  if (!data?.field_status) return false;
  return Object.values(data.field_status).some((status) => status === "architect_edited");
}

/** Định dạng thời điểm xem lại theo giờ Việt Nam (UTC+7): DD/MM/YYYY HH:mm. */
export function formatReviewedAtVi(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const vn = new Date(ms + 7 * 60 * 60 * 1000);
  const dd = String(vn.getUTCDate()).padStart(2, "0");
  const mm = String(vn.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = vn.getUTCFullYear();
  const hh = String(vn.getUTCHours()).padStart(2, "0");
  const mi = String(vn.getUTCMinutes()).padStart(2, "0");
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
}

/** Định dạng số tiền VND dạng 4.500.000.000 đ (an toàn với mọi số nguyên dương). */
export function formatVnd(amount: number): string {
  return `${new Intl.NumberFormat("vi-VN").format(Math.round(amount))} đ`;
}

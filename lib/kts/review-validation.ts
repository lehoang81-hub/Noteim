/**
 * P3-02 — Kiểm tra và áp dụng thao tác sửa từng trường trên hồ sơ nhu cầu (`needs_profile`).
 *
 * Thuần (không đụng DB), server là nơi duy nhất gọi để quyết định hợp lệ:
 * - Giá trị liệt kê kiểm bằng đúng bảng khóa Archi-Flow (`lib/kts/archiflow-keys.ts`);
 *   ngoài bảng → lỗi 400 với mã cố định và giải thích rõ.
 * - Số thành viên: số nguyên trong [0, 30] hoặc null.
 * - Số tiền VND: số nguyên dương (<= 1.000 tỷ) hoặc null.
 * - Văn bản tự do: tối đa 500 ký tự, cấm tuyệt đối cụm "đã kiểm tra pháp lý",
 *   "bằng chứng pháp lý", "đã xác nhận quy hoạch" (không phân biệt hoa/thường, bỏ dấu).
 * - Sửa trùng giá trị cũ → `changed: false`, KHÔNG đổi `field_status` và KHÔNG xóa `reviewed_at`.
 * - Sửa khác giá trị cũ → `field_status[path] = "architect_edited"`, GIỮ NGUYÊN
 *   `evidence_index` cũ để tra cứu, và XÓA `reviewed_at` / `reviewed_by`.
 */
import {
  BUDGET_KEYS,
  CUT_FIRST_KEYS,
  DAILY_COOK_KEYS,
  DAILY_DISH_KEYS,
  DAILY_NIGHT_WAKE_KEYS,
  DAILY_WAKE_KEYS,
  PRIORITY_KEYS,
  SPACE_KEYS,
  SPACE_STANCE_KEYS,
  isKnownKey,
} from "./archiflow-keys.ts";
import { hasForbiddenNeedsPhrase } from "../outputs/needs-validator.ts";
import type { ReviewedNeedsProfileData } from "./review-types.ts";

export const MAX_FREE_TEXT_LENGTH = 500;
export const MAX_MEMBER_COUNT = 30;
export const MAX_BUDGET_VND = 1_000_000_000_000; // 1.000 tỷ VND

export type NeedsEditValidationErrorCode =
  | "invalid_path"
  | "invalid_enum"
  | "invalid_number"
  | "text_too_long"
  | "forbidden_phrase"
  | "invalid_value";

export type NeedsEditResult =
  | {
      ok: true;
      changed: boolean;
      canonicalPath: string;
      data: ReviewedNeedsProfileData;
    }
  | {
      ok: false;
      code: NeedsEditValidationErrorCode;
      message: string;
    };

const FORBIDDEN_MESSAGE =
  "Không được dùng cụm \"đã kiểm tra pháp lý\" hay \"bằng chứng pháp lý\" trong hồ sơ nhu cầu. Noteim chỉ lưu bản ghi xác nhận nội bộ của studio.";

const DAILY_TABLE_MAP: Record<string, readonly string[]> = {
  wake: DAILY_WAKE_KEYS,
  cook: DAILY_COOK_KEYS,
  dish: DAILY_DISH_KEYS,
  nightWake: DAILY_NIGHT_WAKE_KEYS,
};

const MEMBER_KEYS_SET = new Set([
  "elders",
  "adults",
  "kidsUnder10",
  "kidsOver10",
  "helper",
  "workFromHome",
  "pets",
]);

function fail(code: NeedsEditValidationErrorCode, message: string): NeedsEditResult {
  return { ok: false, code, message };
}

function validateFreeText(
  raw: unknown,
  opts: { maxLength?: number; nullable?: boolean; fieldLabel?: string } = {},
): { ok: true; value: string | null } | { ok: false; code: NeedsEditValidationErrorCode; message: string } {
  const max = opts.maxLength ?? MAX_FREE_TEXT_LENGTH;
  if (raw === null || raw === undefined) {
    if (opts.nullable === false) {
      return { ok: false, code: "invalid_value", message: `Trường ${opts.fieldLabel ?? "này"} không được để trống.` };
    }
    return { ok: true, value: null };
  }
  if (typeof raw !== "string") {
    return { ok: false, code: "invalid_value", message: "Giá trị phải là chuỗi văn bản." };
  }
  const trimmed = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
  if (!trimmed) {
    if (opts.nullable === false) {
      return { ok: false, code: "invalid_value", message: `Trường ${opts.fieldLabel ?? "này"} không được để trống.` };
    }
    return { ok: true, value: null };
  }
  if (trimmed.length > max) {
    return { ok: false, code: "text_too_long", message: `Văn bản tối đa ${max} ký tự.` };
  }
  if (hasForbiddenNeedsPhrase(trimmed)) {
    return { ok: false, code: "forbidden_phrase", message: FORBIDDEN_MESSAGE };
  }
  return { ok: true, value: trimmed };
}

function validateMemberCount(
  raw: unknown,
): { ok: true; value: number | null } | { ok: false; code: NeedsEditValidationErrorCode; message: string } {
  if (raw === null || raw === undefined || raw === "") {
    return { ok: true, value: null };
  }
  if (typeof raw === "boolean") {
    return { ok: false, code: "invalid_number", message: `Số thành viên phải là số nguyên từ 0 đến ${MAX_MEMBER_COUNT}.` };
  }
  const num = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim()) : Number.NaN;
  if (!Number.isInteger(num) || num < 0 || num > MAX_MEMBER_COUNT) {
    return { ok: false, code: "invalid_number", message: `Số thành viên phải là số nguyên từ 0 đến ${MAX_MEMBER_COUNT}.` };
  }
  return { ok: true, value: num };
}

function validatePositiveVnd(
  raw: unknown,
): { ok: true; value: number | null } | { ok: false; code: NeedsEditValidationErrorCode; message: string } {
  if (raw === null || raw === undefined || raw === "") {
    return { ok: true, value: null };
  }
  if (typeof raw === "boolean") {
    return { ok: false, code: "invalid_number", message: "Số tiền phải là số nguyên dương tính theo VND." };
  }
  const num = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim()) : Number.NaN;
  if (!Number.isInteger(num) || num <= 0 || num > MAX_BUDGET_VND) {
    return { ok: false, code: "invalid_number", message: "Số tiền phải là số nguyên dương tính theo VND." };
  }
  return { ok: true, value: num };
}

function validateEnum(
  raw: unknown,
  table: readonly string[],
  label: string,
): { ok: true; value: string | null } | { ok: false; code: NeedsEditValidationErrorCode; message: string } {
  if (raw === null || raw === undefined || raw === "") {
    return { ok: true, value: null };
  }
  if (typeof raw !== "string") {
    return { ok: false, code: "invalid_enum", message: `Giá trị ${label} không nằm trong bảng khóa cho phép.` };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (!isKnownKey(table, trimmed)) {
    return {
      ok: false,
      code: "invalid_enum",
      message: `Giá trị "${trimmed}" của ${label} không nằm trong bảng khóa Archi-Flow (${table.join(", ")}).`,
    };
  }
  return { ok: true, value: trimmed };
}

function cloneData(src: ReviewedNeedsProfileData): ReviewedNeedsProfileData {
  return structuredClone(src);
}

function finalizeChanged(
  next: ReviewedNeedsProfileData,
  canonicalPath: string,
): NeedsEditResult {
  next.field_status = {
    ...next.field_status,
    [canonicalPath]: "architect_edited",
  };
  // Sửa bất kỳ trường nào thì xóa nhãn "đã xem lại" (P3-02 mục A & B)
  delete next.reviewed_at;
  delete next.reviewed_by;
  return { ok: true, changed: true, canonicalPath, data: next };
}

function unchanged(current: ReviewedNeedsProfileData, canonicalPath: string): NeedsEditResult {
  return { ok: true, changed: false, canonicalPath, data: current };
}

/**
 * Kiểm tra đường dẫn và giá trị sửa tay, trả bản dữ liệu mới nếu hợp lệ.
 * Không bao giờ sửa trực tiếp object đầu vào `current`.
 */
export function applyNeedsFieldEdit(
  current: ReviewedNeedsProfileData,
  rawPath: string,
  value: unknown,
): NeedsEditResult {
  const path = typeof rawPath === "string" ? rawPath.trim() : "";
  if (!path || path.length > 100) {
    return fail("invalid_path", "Đường dẫn trường không hợp lệ.");
  }

  /* 1. members.<key> */
  const memberMatch = path.match(/^members\.([a-zA-Z0-9]+)$/);
  if (memberMatch) {
    const key = memberMatch[1];
    if (!MEMBER_KEYS_SET.has(key)) {
      return fail("invalid_path", `Không có trường thành viên "${key}".`);
    }
    const parsed = validateMemberCount(value);
    if (!parsed.ok) return parsed;
    const memberKey = key as keyof ReviewedNeedsProfileData["members"];
    if (current.members[memberKey] === parsed.value) {
      return unchanged(current, path);
    }
    const next = cloneData(current);
    next.members[memberKey] = parsed.value;
    return finalizeChanged(next, path);
  }

  /* 2. daily.<key> */
  const dailyMatch = path.match(/^daily\.([a-zA-Z0-9]+)$/);
  if (dailyMatch) {
    const key = dailyMatch[1];
    const table = DAILY_TABLE_MAP[key];
    if (!table) {
      return fail("invalid_path", `Không có trường sinh hoạt "${key}".`);
    }
    const parsed = validateEnum(value, table, `daily.${key}`);
    if (!parsed.ok) return parsed;
    const dailyKey = key as keyof ReviewedNeedsProfileData["daily"];
    if (current.daily[dailyKey] === parsed.value) {
      return unchanged(current, path);
    }
    const next = cloneData(current);
    next.daily[dailyKey] = parsed.value;
    return finalizeChanged(next, path);
  }

  /* 3. budget.total_vnd */
  if (path === "budget.total_vnd") {
    const parsed = validatePositiveVnd(value);
    if (!parsed.ok) return parsed;
    if (current.budget.total_vnd === parsed.value) {
      return unchanged(current, path);
    }
    const next = cloneData(current);
    next.budget.total_vnd = parsed.value;
    return finalizeChanged(next, path);
  }

  /* 4. budget.cut_first */
  if (path === "budget.cut_first") {
    const parsed = validateEnum(value, CUT_FIRST_KEYS, "budget.cut_first");
    if (!parsed.ok) return parsed;
    if (current.budget.cut_first === parsed.value) {
      return unchanged(current, path);
    }
    const next = cloneData(current);
    next.budget.cut_first = parsed.value;
    return finalizeChanged(next, path);
  }

  /* 5. budget.category_hints_vnd[i] hoặc sub-field (.key, .amount_vnd, .label) */
  const hintMatch = path.match(/^budget\.category_hints_vnd\[(\d+)\](?:\.(key|amount_vnd|label))?$/);
  if (hintMatch) {
    const idx = Number(hintMatch[1]);
    const sub = hintMatch[2];
    if (!Number.isInteger(idx) || idx < 0 || idx >= current.budget.category_hints_vnd.length) {
      return fail("invalid_path", "Không tìm thấy hạng mục ngân sách cần sửa.");
    }
    const item = current.budget.category_hints_vnd[idx];
    const canonical = `budget.category_hints_vnd[${idx}]`;

    if (sub === "key") {
      const parsed = validateEnum(value, BUDGET_KEYS, "khóa hạng mục ngân sách");
      if (!parsed.ok) return parsed;
      if (item.key === parsed.value) return unchanged(current, canonical);
      const next = cloneData(current);
      next.budget.category_hints_vnd[idx].key = parsed.value;
      return finalizeChanged(next, canonical);
    }
    if (sub === "amount_vnd") {
      const parsed = validatePositiveVnd(value);
      if (!parsed.ok) return parsed;
      if (item.amount_vnd === parsed.value) return unchanged(current, canonical);
      const next = cloneData(current);
      next.budget.category_hints_vnd[idx].amount_vnd = parsed.value;
      return finalizeChanged(next, canonical);
    }
    if (sub === "label") {
      const parsed = validateFreeText(value, { maxLength: 120, nullable: false, fieldLabel: "tên hạng mục" });
      if (!parsed.ok) return parsed;
      if (item.label === parsed.value) return unchanged(current, canonical);
      const next = cloneData(current);
      next.budget.category_hints_vnd[idx].label = parsed.value as string;
      return finalizeChanged(next, canonical);
    }

    // Sửa cả mục budget.category_hints_vnd[i]
    if (value === null) {
      if (item.key === null && item.amount_vnd === null) return unchanged(current, canonical);
      const next = cloneData(current);
      next.budget.category_hints_vnd[idx].key = null;
      next.budget.category_hints_vnd[idx].amount_vnd = null;
      return finalizeChanged(next, canonical);
    }
    if (!value || typeof value !== "object") {
      return fail("invalid_value", "Giá trị hạng mục ngân sách không hợp lệ.");
    }
    const obj = value as Record<string, unknown>;
    const nextKey = "key" in obj ? validateEnum(obj.key, BUDGET_KEYS, "khóa hạng mục ngân sách") : { ok: true as const, value: item.key };
    if (!nextKey.ok) return nextKey;
    const nextAmt = "amount_vnd" in obj ? validatePositiveVnd(obj.amount_vnd) : { ok: true as const, value: item.amount_vnd };
    if (!nextAmt.ok) return nextAmt;
    const nextLbl =
      "label" in obj
        ? validateFreeText(obj.label, { maxLength: 120, nullable: false, fieldLabel: "tên hạng mục" })
        : { ok: true as const, value: item.label };
    if (!nextLbl.ok) return nextLbl;

    if (item.key === nextKey.value && item.amount_vnd === nextAmt.value && item.label === nextLbl.value) {
      return unchanged(current, canonical);
    }
    const next = cloneData(current);
    next.budget.category_hints_vnd[idx] = {
      key: nextKey.value,
      label: nextLbl.value as string,
      amount_vnd: nextAmt.value,
    };
    return finalizeChanged(next, canonical);
  }

  /* 6. priorities[i] hoặc priorities[i].key / priorities[i].label */
  const priorityMatch = path.match(/^priorities\[(\d+)\](?:\.(key|label))?$/);
  if (priorityMatch) {
    const idx = Number(priorityMatch[1]);
    const sub = priorityMatch[2];
    if (!Number.isInteger(idx) || idx < 0 || idx >= current.priorities.length) {
      return fail("invalid_path", "Không tìm thấy mục ưu tiên cần sửa.");
    }
    const item = current.priorities[idx];
    const canonical = `priorities[${idx}]`;

    if (sub === "key") {
      const parsed = validateEnum(value, PRIORITY_KEYS, "khóa ưu tiên");
      if (!parsed.ok) return parsed;
      if (item.key === parsed.value) return unchanged(current, canonical);
      const next = cloneData(current);
      next.priorities[idx].key = parsed.value;
      return finalizeChanged(next, canonical);
    }
    if (sub === "label") {
      const parsed = validateFreeText(value, { maxLength: 200, nullable: false, fieldLabel: "nhãn ưu tiên" });
      if (!parsed.ok) return parsed;
      if (item.label === parsed.value) return unchanged(current, canonical);
      const next = cloneData(current);
      next.priorities[idx].label = parsed.value as string;
      return finalizeChanged(next, canonical);
    }

    // Sửa priorities[i]: chấp nhận null (xóa khóa về null), chuỗi khóa trong PRIORITY_KEYS, hoặc { key, label }
    if (value === null) {
      if (item.key === null) return unchanged(current, canonical);
      const next = cloneData(current);
      next.priorities[idx].key = null;
      return finalizeChanged(next, canonical);
    }
    if (typeof value === "string") {
      const parsed = validateEnum(value, PRIORITY_KEYS, "khóa ưu tiên");
      if (!parsed.ok) return parsed;
      if (item.key === parsed.value) return unchanged(current, canonical);
      const next = cloneData(current);
      next.priorities[idx].key = parsed.value;
      return finalizeChanged(next, canonical);
    }
    if (!value || typeof value !== "object") {
      return fail("invalid_value", "Giá trị ưu tiên không hợp lệ.");
    }
    const obj = value as Record<string, unknown>;
    const nextKey = "key" in obj ? validateEnum(obj.key, PRIORITY_KEYS, "khóa ưu tiên") : { ok: true as const, value: item.key };
    if (!nextKey.ok) return nextKey;
    const nextLbl =
      "label" in obj
        ? validateFreeText(obj.label, { maxLength: 200, nullable: false, fieldLabel: "nhãn ưu tiên" })
        : { ok: true as const, value: item.label };
    if (!nextLbl.ok) return nextLbl;

    if (item.key === nextKey.value && item.label === nextLbl.value) {
      return unchanged(current, canonical);
    }
    const next = cloneData(current);
    next.priorities[idx] = { key: nextKey.value, label: nextLbl.value as string };
    return finalizeChanged(next, canonical);
  }

  /* 7. spaces[i] hoặc spaces[i].key / .stance / .label */
  const spaceMatch = path.match(/^spaces\[(\d+)\](?:\.(key|stance|label))?$/);
  if (spaceMatch) {
    const idx = Number(spaceMatch[1]);
    const sub = spaceMatch[2];
    if (!Number.isInteger(idx) || idx < 0 || idx >= current.spaces.length) {
      return fail("invalid_path", "Không tìm thấy mục không gian cần sửa.");
    }
    const item = current.spaces[idx];
    const canonical = `spaces[${idx}]`;

    if (sub === "key") {
      const parsed = validateEnum(value, SPACE_KEYS, "khóa không gian");
      if (!parsed.ok) return parsed;
      if (item.key === parsed.value) return unchanged(current, canonical);
      const next = cloneData(current);
      next.spaces[idx].key = parsed.value;
      return finalizeChanged(next, canonical);
    }
    if (sub === "stance") {
      const parsed = validateEnum(value, SPACE_STANCE_KEYS, "mức độ thích không gian");
      if (!parsed.ok) return parsed;
      if (item.stance === parsed.value) return unchanged(current, canonical);
      const next = cloneData(current);
      next.spaces[idx].stance = parsed.value as "like" | "dislike" | "skip" | null;
      return finalizeChanged(next, canonical);
    }
    if (sub === "label") {
      const parsed = validateFreeText(value, { maxLength: 120, nullable: false, fieldLabel: "tên không gian" });
      if (!parsed.ok) return parsed;
      if (item.label === parsed.value) return unchanged(current, canonical);
      const next = cloneData(current);
      next.spaces[idx].label = parsed.value as string;
      return finalizeChanged(next, canonical);
    }

    if (value === null) {
      if (item.key === null && item.stance === null) return unchanged(current, canonical);
      const next = cloneData(current);
      next.spaces[idx].key = null;
      next.spaces[idx].stance = null;
      return finalizeChanged(next, canonical);
    }
    if (!value || typeof value !== "object") {
      return fail("invalid_value", "Giá trị không gian không hợp lệ.");
    }
    const obj = value as Record<string, unknown>;
    const nextKey = "key" in obj ? validateEnum(obj.key, SPACE_KEYS, "khóa không gian") : { ok: true as const, value: item.key };
    if (!nextKey.ok) return nextKey;
    const nextStance =
      "stance" in obj
        ? validateEnum(obj.stance, SPACE_STANCE_KEYS, "mức độ thích không gian")
        : { ok: true as const, value: item.stance };
    if (!nextStance.ok) return nextStance;
    const nextLbl =
      "label" in obj
        ? validateFreeText(obj.label, { maxLength: 120, nullable: false, fieldLabel: "tên không gian" })
        : { ok: true as const, value: item.label };
    if (!nextLbl.ok) return nextLbl;

    if (item.key === nextKey.value && item.stance === nextStance.value && item.label === nextLbl.value) {
      return unchanged(current, canonical);
    }
    const next = cloneData(current);
    next.spaces[idx] = {
      key: nextKey.value,
      label: nextLbl.value as string,
      stance: nextStance.value as "like" | "dislike" | "skip" | null,
    };
    return finalizeChanged(next, canonical);
  }

  /* 8. member_roles[i] */
  const roleMatch = path.match(/^member_roles\[(\d+)\](?:\.(label|relation|decision_role))?$/);
  if (roleMatch) {
    const idx = Number(roleMatch[1]);
    const sub = roleMatch[2];
    if (!Number.isInteger(idx) || idx < 0 || idx >= current.member_roles.length) {
      return fail("invalid_path", "Không tìm thấy vai trò thành viên cần sửa.");
    }
    const item = current.member_roles[idx];
    const canonical = `member_roles[${idx}]`;
    const ALLOWED_DECISION_ROLES = ["quyết", "góp ý"] as const;

    if (sub === "decision_role") {
      const parsed = validateEnum(value, ALLOWED_DECISION_ROLES, "vai trò quyết định");
      if (!parsed.ok) return parsed;
      if (item.decision_role === parsed.value) return unchanged(current, canonical);
      const next = cloneData(current);
      next.member_roles[idx].decision_role = parsed.value;
      return finalizeChanged(next, canonical);
    }
    if (sub === "relation") {
      const parsed = validateFreeText(value, { maxLength: 120, nullable: true });
      if (!parsed.ok) return parsed;
      if (item.relation === parsed.value) return unchanged(current, canonical);
      const next = cloneData(current);
      next.member_roles[idx].relation = parsed.value;
      return finalizeChanged(next, canonical);
    }
    if (sub === "label") {
      const parsed = validateFreeText(value, { maxLength: 120, nullable: false, fieldLabel: "tên thành viên" });
      if (!parsed.ok) return parsed;
      if (item.label === parsed.value) return unchanged(current, canonical);
      const next = cloneData(current);
      next.member_roles[idx].label = parsed.value as string;
      return finalizeChanged(next, canonical);
    }

    if (value === null) {
      if (item.decision_role === null && item.relation === null) return unchanged(current, canonical);
      const next = cloneData(current);
      next.member_roles[idx].decision_role = null;
      next.member_roles[idx].relation = null;
      return finalizeChanged(next, canonical);
    }
    if (!value || typeof value !== "object") {
      return fail("invalid_value", "Giá trị vai trò thành viên không hợp lệ.");
    }
    const obj = value as Record<string, unknown>;
    const nextLbl =
      "label" in obj
        ? validateFreeText(obj.label, { maxLength: 120, nullable: false, fieldLabel: "tên thành viên" })
        : { ok: true as const, value: item.label };
    if (!nextLbl.ok) return nextLbl;
    const nextRel =
      "relation" in obj
        ? validateFreeText(obj.relation, { maxLength: 120, nullable: true })
        : { ok: true as const, value: item.relation };
    if (!nextRel.ok) return nextRel;
    const nextRole =
      "decision_role" in obj
        ? validateEnum(obj.decision_role, ALLOWED_DECISION_ROLES, "vai trò quyết định")
        : { ok: true as const, value: item.decision_role };
    if (!nextRole.ok) return nextRole;

    if (item.label === nextLbl.value && item.relation === nextRel.value && item.decision_role === nextRole.value) {
      return unchanged(current, canonical);
    }
    const next = cloneData(current);
    next.member_roles[idx] = {
      label: nextLbl.value as string,
      relation: nextRel.value,
      decision_role: nextRole.value,
    };
    return finalizeChanged(next, canonical);
  }

  /* 9. notes.not_accept & notes.current_home */
  if (path === "notes.not_accept" || path === "notes.current_home") {
    const field = path === "notes.not_accept" ? "not_accept" : "current_home";
    const parsed = validateFreeText(value, { maxLength: MAX_FREE_TEXT_LENGTH, nullable: true });
    if (!parsed.ok) return parsed;
    if (current.notes[field] === parsed.value) {
      return unchanged(current, path);
    }
    const next = cloneData(current);
    next.notes[field] = parsed.value;
    return finalizeChanged(next, path);
  }

  /* 10. site.stated_facts[i] */
  const factMatch = path.match(/^site\.stated_facts\[(\d+)\]$/);
  if (factMatch) {
    const idx = Number(factMatch[1]);
    if (!Number.isInteger(idx) || idx < 0 || idx >= current.site.stated_facts.length) {
      return fail("invalid_path", "Không tìm thấy thông tin lô đất cần sửa.");
    }
    const parsed = validateFreeText(value, { maxLength: 300, nullable: false, fieldLabel: "thông tin lô đất" });
    if (!parsed.ok) return parsed;
    if (current.site.stated_facts[idx].text === parsed.value) {
      return unchanged(current, path);
    }
    const next = cloneData(current);
    next.site.stated_facts[idx].text = parsed.value as string;
    return finalizeChanged(next, path);
  }

  /* 11. site.needs_verification */
  if (path === "site.needs_verification") {
    if (value === null) {
      if (current.site.needs_verification.length === 0) return unchanged(current, path);
      const next = cloneData(current);
      next.site.needs_verification = [];
      return finalizeChanged(next, path);
    }
    if (!Array.isArray(value) || value.length > 10) {
      return fail("invalid_value", "Danh sách cần kiểm tra tối đa 10 mục.");
    }
    const cleaned: string[] = [];
    for (const item of value) {
      const parsed = validateFreeText(item, { maxLength: 120, nullable: false, fieldLabel: "mục cần kiểm tra" });
      if (!parsed.ok) return parsed;
      const str = parsed.value as string;
      if (!cleaned.includes(str)) cleaned.push(str);
    }
    if (
      cleaned.length === current.site.needs_verification.length &&
      cleaned.every((v, i) => v === current.site.needs_verification[i])
    ) {
      return unchanged(current, path);
    }
    const next = cloneData(current);
    next.site.needs_verification = cleaned;
    return finalizeChanged(next, path);
  }

  return fail("invalid_path", `Đường dẫn trường "${path}" không được hỗ trợ.`);
}

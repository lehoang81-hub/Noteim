/**
 * P3-01 — MỘT module duy nhất quyết định luật ẩn chung theo mức nhạy cảm dữ
 * liệu của buổi (`sessions.sensitivity`): normal | medical | privileged | client.
 *
 * Thay các điều kiện rải rác `isHealthData || isPrivileged` (Chỉnh sửa A của
 * đặc tả P3): mọi nơi quyết định ẩn MCP / cấm link chia sẻ / hạn lưu âm thanh
 * / tiêu đề trung tính / loại khỏi sao lưu chung ĐỀU hỏi module này. Hai cờ cũ
 * (`is_health_data`, `is_privileged`) GIỮ NGUYÊN và được ghi đồng bộ qua MỘT
 * hàm duy nhất (`legacyFlagsFor`) tới khi gỡ bằng PR riêng sau khi luật sư duyệt.
 *
 * Thuần, không đụng DB, không bao giờ ném lỗi với đầu vào bất kỳ.
 */

export type Sensitivity = "normal" | "medical" | "privileged" | "client";

export const SENSITIVITY_VALUES: readonly Sensitivity[] = [
  "normal",
  "medical",
  "privileged",
  "client",
];

/** Các mức bị ẩn HOÀN TOÀN khỏi MCP bất kể công tắc (KTS chưa có công tắc — P3-03 xem lại). */
export const SENSITIVITY_MCP_HIDDEN_LEVELS: readonly Sensitivity[] = ["medical", "client"];

/** Dòng có thể là row DB (camel) hoặc draft/DTO (snake) — đọc được cả hai. */
type SensitivityRow = {
  sensitivity?: unknown;
  isHealthData?: unknown;
  is_health_data?: unknown;
  isPrivileged?: unknown;
  is_privileged?: unknown;
  isClientData?: unknown;
  is_client_data?: unknown;
};

function flag(v: unknown): boolean {
  return v === true;
}

/**
 * Mức nhạy cảm của một dòng: ưu tiên cột mới `sensitivity`; dòng cũ chưa có cột
 * thì suy từ 2 cờ cũ (medical trước privileged) rồi đến cờ client của bản nháp.
 */
export function sensitivityOf(row: unknown): Sensitivity {
  if (!row || typeof row !== "object") return "normal";
  const r = row as SensitivityRow;
  if (typeof r.sensitivity === "string") {
    const v = r.sensitivity.trim() as Sensitivity;
    // Chỉ tin cột khi nó ĐÃ nhạy cảm. Cột 'normal' mà cờ cũ còn bật (dòng ghi sót, sao lưu cũ
    // khôi phục) thì vẫn rơi xuống bước đọc cờ: sai lệch luôn nghiêng về phía riêng tư hơn.
    if (SENSITIVITY_VALUES.includes(v) && v !== "normal") return v;
  }
  if (flag(r.isHealthData ?? r.is_health_data)) return "medical";
  if (flag(r.isPrivileged ?? r.is_privileged)) return "privileged";
  if (flag(r.isClientData ?? r.is_client_data)) return "client";
  return "normal";
}

/**
 * Buổi có bị ẩn khỏi MCP hay không: medical/client luôn ẩn; privileged chỉ hiện
 * khi công tắc `mcp_allowed` bật (khuôn P1.7b); normal không ẩn.
 */
export function hiddenFromMcp(row: unknown, mcpAllowed?: unknown): boolean {
  const level = sensitivityOf(row);
  if (SENSITIVITY_MCP_HIDDEN_LEVELS.includes(level)) return true;
  if (level === "privileged") return mcpAllowed !== true;
  return false;
}

export type ShareBlockCode =
  | "health_data_not_shareable"
  | "legal_data_not_shareable"
  | "client_data_not_shareable"
  | null;

/** Mã lỗi khi cấm tạo link chia sẻ công khai; null là cho phép. */
export function shareBlockedErrorCode(row: unknown): ShareBlockCode {
  const level = sensitivityOf(row);
  if (level === "medical") return "health_data_not_shareable";
  if (level === "privileged") return "legal_data_not_shareable";
  if (level === "client") return "client_data_not_shareable";
  return null;
}

/** Buổi có được tạo link chia sẻ công khai hay không. */
export function shareLinkAllowed(row: unknown): boolean {
  return shareBlockedErrorCode(row) === null;
}

/** Loại khỏi sao lưu chung: mọi mức nhạy cảm khác normal đều loại (dự phòng). */
export function excludedFromSharedBackup(row: unknown): boolean {
  return sensitivityOf(row) !== "normal";
}

/**
 * Hạn giữ âm thanh theo mức (số ngày), null là không tự hết hạn:
 * - medical → `clinicalDays` (khuôn P1.7a, mặc định 7);
 * - privileged → `legalDays` (khuôn P1.7b, mặc định 7);
 * - client → `ktsDays` theo kts_prefs (Gói KTS, mặc định 7, chỉnh được);
 * - normal → `normalFreeDays` do nơi gọi quyết theo hạn mức gói (free 7 / paid null).
 */
export function audioRetentionDays(
  row: unknown,
  opts?: { clinicalDays?: number; legalDays?: number; ktsDays?: number; normalFreeDays?: number | null },
): number | null {
  const level = sensitivityOf(row);
  if (level === "medical") return opts?.clinicalDays ?? 7;
  if (level === "privileged") return opts?.legalDays ?? 7;
  if (level === "client") return opts?.ktsDays ?? 7;
  return opts?.normalFreeDays ?? null;
}

/**
 * Chỉnh sửa A — MỘT hàm ghi đồng bộ 2 cờ cũ khi lưu mới/sửa mức: medical ghi
 * `is_health_data=true`, privileged ghi `is_privileged=true`; client CHƯA có cờ
 * cũ riêng nên cả hai giữ false; normal cả hai false. Ghi cả 3 cột trong cùng
 * một UPDATE (nơi gọi viết MỘT đường duy nhất qua hàm này).
 */
export function legacyFlagsFor(level: Sensitivity): { isHealthData: boolean; isPrivileged: boolean } {
  return {
    isHealthData: level === "medical",
    isPrivileged: level === "privileged",
  };
}

/** Khóa i18n tiêu đề trung tính theo mức (buổi nhạy cảm không dùng tiêu đề gốc). */
export function neutralTitleKeyFor(level: Sensitivity): string | null {
  if (level === "medical") return "clinicalSessionAt";
  if (level === "client") return "clientMeetingSessionAt";
  return null;
}

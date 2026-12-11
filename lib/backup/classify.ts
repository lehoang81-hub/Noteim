/**
 * P1.9 E — file thuần (không import đường dẫn @/) để test đơn vị nạp trực tiếp được.
 */
/**
 * Phân loại lỗi sao lưu thành mã cố định (không đưa thông điệp thô của R2/SDK ra ngoài).
 */
export type BackupFailureKind = "access_denied" | "timeout" | "not_found" | "other";

export function classifyBackupError(err: unknown): BackupFailureKind {
  const e = err as { name?: string; message?: string; $metadata?: { httpStatusCode?: number }; code?: string } | null;
  const status = e?.$metadata?.httpStatusCode;
  const text = `${e?.name ?? ""} ${e?.code ?? ""} ${e?.message ?? ""}`.toLowerCase();
  if (status === 403 || text.includes("accessdenied") || text.includes("access denied")) return "access_denied";
  if (status === 404 || text.includes("nosuchbucket")) return "not_found";
  if (text.includes("timeout") || text.includes("timedout") || text.includes("aborterror")) return "timeout";
  return "other";
}


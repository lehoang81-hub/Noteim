/**
 * Ghi nhật ký kiểm toán (`noteim.audit_log`) — P0-02.
 *
 * Nguyên tắc:
 * - Không ghi nội dung buổi, bản chữ, email hay dữ liệu nhạy cảm vào `meta`.
 * - Dùng `ON CONFLICT DO NOTHING` cho khóa chống trùng dedup_key; lỗi phụ trợ
 *   không làm sập luồng nghiệp vụ chính (chỉ ghi mã ngắn ra stderr).
 */
import { getDb } from "@/lib/db";
import { auditLog } from "@/lib/db/schema";

export type AuditAction =
  | "terms_accepted"
  | "account_exported"
  | "account_deleted"
  | "quota_exceeded"
  | "share_created"
  | "share_revoked"
  | "geo_setting_changed"
  | "output_created"
  | "output_due_date_confirmed"
  | "output_deleted"
  | "trash_purged"
  | "intent_created"
  | "intent_confirmed"
  | "intent_discarded"
  | "intent_handoff"
  | "calendar_export"
  | "integration_created"
  | "integration_deleted"
  | "webhook_delivered"
  | "webhook_failed"
  | "backup_completed"
  | "backup_partial"
  | "export_docx"
  | "mcp_authorized"
  | "mcp_revoked"
  | "doctor_mode_changed"
  | "lawyer_mode_changed"
  | "kts_mode_changed"
  | "student_mode_changed"
  | "output_edited"
  | "patient_instructions_shared"
  | "legal_client_letter_shared"
  | "legal_minutes_reviewed"
  | "legal_deadline_confirmed"
  | "legal_mcp_allowed_changed"
  | "mcp_session_read"
  | "needs_profile_field_edited"
  | "needs_profile_reviewed"
  | "needs_profile_regenerated"
  | "needs_profile_shared";

export type AuditEntry = {
  workspaceId?: string | null;
  actorUserId?: string | null;
  action: AuditAction;
  targetType: string;
  targetId: string;
  targetLabel?: string;
  meta?: Record<string, unknown>;
};

type DbLike = Pick<ReturnType<typeof getDb>, "insert">;

export async function recordAuditLog(
  entry: AuditEntry,
  dbClient?: DbLike,
): Promise<void> {
  const db = dbClient ?? getDb();
  try {
    await db
      .insert(auditLog)
      .values({
        workspaceId: entry.workspaceId ?? null,
        actorUserId: entry.actorUserId ?? null,
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId,
        targetLabel: entry.targetLabel ?? "",
        at: new Date(),
        meta: entry.meta ?? {},
      })
      .onConflictDoNothing();
  } catch (error) {
    const brief = error instanceof Error ? error.message.slice(0, 120) : "unknown";
    console.error(`[audit] write_failed action=${entry.action} msg=${brief}`);
  }
}

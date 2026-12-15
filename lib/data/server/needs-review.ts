/**
 * P3-02 — Xử lý phía máy chủ cho luồng KTS xem lại, sửa từng trường, xác nhận
 * đã xem lại và chuẩn bị tạo lại hồ sơ nhu cầu (`needs_profile`).
 *
 * Luật bắt buộc:
 * - Chỉ chủ buổi (`getOwnedSessionRow`) và tài khoản bật beta Gói KTS (`isKtsBetaEligible`).
 * - Lưu trực tiếp vào cột JSONB `data` của dòng `session_outputs` kind `needs_profile`
 *   (KHÔNG thêm cột/bảng/migration mới).
 * - Chống điều kiện đua: khóa hàng `SELECT ... FOR UPDATE` trong transaction + kiểm
 *   `expected_updated_at` (nếu lệch trả 409) + điều kiện `WHERE updated_at = ...` khi UPDATE.
 * - Client KHÔNG được tự đặt `reviewed_at` / `reviewed_by` / `field_status`.
 * - Ghi `audit_log` không chứa giá trị hay nội dung hội thoại (chỉ đường dẫn trường/mã).
 */
import { and, desc, eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { sessionOutputs } from "@/lib/db/schema";
import { applyNeedsFieldEdit } from "@/lib/kts/review-validation";
import {
  readReviewMeta,
  type NeedsReviewEditResult,
  type NeedsReviewOutputResponse,
  type ReviewedNeedsProfileData,
} from "@/lib/kts/review-types";
import { NeedsProfileOutputDataSchema } from "@/lib/outputs/types";
import { recordAuditLog } from "./audit";
import { isKtsBetaEligible } from "./beta";
import { ApiError, type ServerContext } from "./context";
import { getOwnedSessionRow } from "./sessions";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertUuid(id: string): void {
  if (!UUID_RE.test(id)) {
    throw new ApiError(404, "not_found", "Không tìm thấy hồ sơ nhu cầu.");
  }
}

async function assertKtsOwner(ctx: ServerContext, sessionId: string): Promise<void> {
  if (!(await isKtsBetaEligible(ctx.email))) {
    throw new ApiError(
      403,
      "kts_beta_required",
      "Tính năng Gói KTS chỉ mở cho tài khoản được cấp quyền thử nghiệm.",
    );
  }
  await getOwnedSessionRow(ctx, sessionId);
}

function parseStoredNeedsData(raw: unknown): ReviewedNeedsProfileData {
  const parsed = NeedsProfileOutputDataSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ApiError(500, "invalid_output_data", "Dữ liệu hồ sơ nhu cầu không hợp lệ.");
  }
  const meta = readReviewMeta(raw);
  return meta.reviewed_at && meta.reviewed_by
    ? { ...parsed.data, reviewed_at: meta.reviewed_at, reviewed_by: meta.reviewed_by }
    : parsed.data;
}

function toResponse(row: {
  id: string;
  sessionId: string;
  data: unknown;
  updatedAt: Date;
  createdAt: Date;
}): NeedsReviewOutputResponse {
  return {
    id: row.id,
    session_id: row.sessionId,
    kind: "needs_profile",
    status: "ready",
    data: parseStoredNeedsData(row.data),
    updated_at: row.updatedAt.toISOString(),
    created_at: row.createdAt.toISOString(),
  };
}

/**
 * Đọc bản `needs_profile` sẵn sàng mới nhất của buổi (kèm `reviewed_at` / `reviewed_by`).
 * Chỉ chủ buổi + bật beta Gói KTS mới đọc được.
 */
export async function getLatestNeedsProfile(
  ctx: ServerContext,
  sessionId: string,
): Promise<NeedsReviewOutputResponse | null> {
  await assertKtsOwner(ctx, sessionId);
  const db = getDb();
  const row = (
    await db
      .select()
      .from(sessionOutputs)
      .where(
        and(
          eq(sessionOutputs.sessionId, sessionId),
          eq(sessionOutputs.userId, ctx.userId),
          eq(sessionOutputs.kind, "needs_profile"),
          eq(sessionOutputs.status, "ready"),
        ),
      )
      .orderBy(desc(sessionOutputs.createdAt))
      .limit(1)
  )[0];
  if (!row) return null;
  return toResponse(row);
}

/**
 * Sửa một trường theo đường dẫn `path` trên hồ sơ `needs_profile`.
 * Trả 400 nếu sai bảng khóa/giá trị/cụm cấm; 409 nếu lệch `expected_updated_at`.
 */
export async function editNeedsProfileField(
  ctx: ServerContext,
  sessionId: string,
  input: {
    outputId: string;
    path: string;
    value: unknown;
    expectedUpdatedAt?: string | null;
  },
): Promise<NeedsReviewEditResult> {
  assertUuid(input.outputId);
  await assertKtsOwner(ctx, sessionId);

  const db = getDb();
  const txResult = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT id FROM noteim.session_outputs WHERE id = ${input.outputId}::uuid AND session_id = ${sessionId} AND user_id = ${ctx.userId}::uuid FOR UPDATE`,
    );

    const row = (
      await tx
        .select()
        .from(sessionOutputs)
        .where(
          and(
            eq(sessionOutputs.id, input.outputId),
            eq(sessionOutputs.sessionId, sessionId),
            eq(sessionOutputs.userId, ctx.userId),
            eq(sessionOutputs.kind, "needs_profile"),
            eq(sessionOutputs.status, "ready"),
          ),
        )
        .limit(1)
    )[0];

    if (!row) {
      throw new ApiError(404, "not_found", "Không tìm thấy hồ sơ nhu cầu sẵn sàng.");
    }

    if (input.expectedUpdatedAt && row.updatedAt.toISOString() !== input.expectedUpdatedAt) {
      throw new ApiError(
        409,
        "conflict",
        "Hồ sơ vừa được cập nhật ở nơi khác. Hãy tải lại trang rồi thử lại.",
      );
    }

    const currentData = parseStoredNeedsData(row.data);
    const applied = applyNeedsFieldEdit(currentData, input.path, input.value);
    if (!applied.ok) {
      throw new ApiError(400, applied.code, applied.message);
    }

    if (!applied.changed) {
      return { changed: false, canonicalPath: applied.canonicalPath, row };
    }

    // Đảm bảo mốc updated_at luôn tăng đơn điệu ngay cả khi 2 sửa diễn ra trong cùng 1 ms
    const nextUpdatedAt = new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1));

    const updated = (
      await tx
        .update(sessionOutputs)
        .set({
          data: applied.data,
          updatedAt: nextUpdatedAt,
        })
        .where(
          and(
            eq(sessionOutputs.id, row.id),
            eq(sessionOutputs.updatedAt, row.updatedAt),
          ),
        )
        .returning()
    )[0];

    if (!updated) {
      throw new ApiError(
        409,
        "conflict",
        "Hồ sơ vừa được cập nhật đồng thời. Hãy tải lại trang rồi thử lại.",
      );
    }

    return { changed: true, canonicalPath: applied.canonicalPath, row: updated };
  });

  if (txResult.changed) {
    // Chỉ ghi đường dẫn trường, KHÔNG ghi giá trị hay nội dung hội thoại
    await recordAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: ctx.userId,
      action: "needs_profile_field_edited",
      targetType: "session_output",
      targetId: txResult.row.id,
      meta: {
        session_id: sessionId,
        field_path: txResult.canonicalPath,
      },
    });
  }

  return {
    changed: txResult.changed,
    output: toResponse(txResult.row),
  };
}

/**
 * Máy chủ ghi nhãn "KTS đã xem lại" (`reviewed_at` theo giờ máy chủ, `reviewed_by = ctx.userId`).
 */
export async function markNeedsProfileReviewed(
  ctx: ServerContext,
  sessionId: string,
  input: {
    outputId: string;
    expectedUpdatedAt?: string | null;
  },
): Promise<NeedsReviewOutputResponse> {
  assertUuid(input.outputId);
  await assertKtsOwner(ctx, sessionId);

  const db = getDb();
  const updatedRow = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT id FROM noteim.session_outputs WHERE id = ${input.outputId}::uuid AND session_id = ${sessionId} AND user_id = ${ctx.userId}::uuid FOR UPDATE`,
    );

    const row = (
      await tx
        .select()
        .from(sessionOutputs)
        .where(
          and(
            eq(sessionOutputs.id, input.outputId),
            eq(sessionOutputs.sessionId, sessionId),
            eq(sessionOutputs.userId, ctx.userId),
            eq(sessionOutputs.kind, "needs_profile"),
            eq(sessionOutputs.status, "ready"),
          ),
        )
        .limit(1)
    )[0];

    if (!row) {
      throw new ApiError(404, "not_found", "Không tìm thấy hồ sơ nhu cầu sẵn sàng.");
    }

    if (input.expectedUpdatedAt && row.updatedAt.toISOString() !== input.expectedUpdatedAt) {
      throw new ApiError(
        409,
        "conflict",
        "Hồ sơ vừa được cập nhật ở nơi khác. Hãy tải lại trang rồi thử lại.",
      );
    }

    const currentData = parseStoredNeedsData(row.data);
    const now = new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1));
    const nextData: ReviewedNeedsProfileData = {
      ...currentData,
      reviewed_at: now.toISOString(),
      reviewed_by: ctx.userId,
    };

    const updated = (
      await tx
        .update(sessionOutputs)
        .set({
          data: nextData,
          updatedAt: now,
        })
        .where(
          and(
            eq(sessionOutputs.id, row.id),
            eq(sessionOutputs.updatedAt, row.updatedAt),
          ),
        )
        .returning()
    )[0];

    if (!updated) {
      throw new ApiError(409, "conflict", "Hồ sơ vừa được cập nhật đồng thời.");
    }
    return updated;
  });

  await recordAuditLog({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    action: "needs_profile_reviewed",
    targetType: "session_output",
    targetId: updatedRow.id,
    meta: { session_id: sessionId },
  });

  return toResponse(updatedRow);
}

/**
 * Xóa bản `needs_profile` hiện tại (sau khi KTS xác nhận) và ghi audit tạo lại
 * để bước gọi tạo mới tiếp theo sinh hồ sơ sạch (không dùng lại cache chứa chỗ sửa cũ).
 */
export async function prepareRegenerateNeedsProfile(
  ctx: ServerContext,
  sessionId: string,
  input: { outputId: string },
): Promise<{ deleted: true }> {
  assertUuid(input.outputId);
  await assertKtsOwner(ctx, sessionId);

  const db = getDb();
  const deleted = await db
    .delete(sessionOutputs)
    .where(
      and(
        eq(sessionOutputs.id, input.outputId),
        eq(sessionOutputs.sessionId, sessionId),
        eq(sessionOutputs.userId, ctx.userId),
        eq(sessionOutputs.kind, "needs_profile"),
      ),
    )
    .returning({ id: sessionOutputs.id });

  if (deleted.length === 0) {
    throw new ApiError(404, "not_found", "Không tìm thấy hồ sơ nhu cầu để tạo lại.");
  }

  await recordAuditLog({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    action: "needs_profile_regenerated",
    targetType: "session_output",
    targetId: input.outputId,
    meta: { session_id: sessionId },
  });

  return { deleted: true };
}

/** Ghi audit khi KTS sao chép / chia sẻ thư tóm tắt qua Zalo (không ghi nội dung). */
export async function recordNeedsProfileZaloShare(
  ctx: ServerContext,
  sessionId: string,
  input: { outputId: string; method: "web_share" | "clipboard" },
): Promise<{ ok: true }> {
  assertUuid(input.outputId);
  await assertKtsOwner(ctx, sessionId);

  await recordAuditLog({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    action: "needs_profile_shared",
    targetType: "session_output",
    targetId: input.outputId,
    meta: {
      session_id: sessionId,
      method: input.method,
    },
  });

  return { ok: true };
}

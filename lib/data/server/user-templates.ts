/**
 * Dịch vụ máy chủ cho Mẫu nghề tùy chỉnh (`noteim.user_templates`, P1 Phase 1.6 — C).
 *
 * Quy tắc:
 * - Chỉ chủ mẫu đọc/sửa/xóa được (`401` chưa đăng nhập, `403` người khác, `404` không tồn tại).
 * - Tối đa 10 mẫu mỗi người dùng (`template_limit_reached`).
 * - `resolveTemplateForUser`: đọc `user:<uuid>` từ DB; nếu mẫu đã bị xóa thì fallback
 *   về `base_template_id` (hoặc mẫu mặc định đầu tiên) để buổi cũ không bao giờ hỏng.
 */
import { desc, eq } from "drizzle-orm";

import type { Template } from "@/lib/data/types";
import { getDb } from "@/lib/db";
import { withReadRetry } from "@/lib/db/with-retry";
import { userTemplates, type UserTemplateRow } from "@/lib/db/schema";
import {
  CreateUserTemplateSchema,
  extractUserTemplateUuid,
  makeUserTemplateId,
  MAX_USER_TEMPLATES,
  UpdateUserTemplateSchema,
  userTemplateToRuntime,
  type UserTemplateRecord,
  type UserTemplateSection,
} from "@/lib/templates/user-templates";

import { ApiError, type ServerContext } from "./context";
import { ALL_TEMPLATES, templateById } from "./templates";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toRecord(row: UserTemplateRow): UserTemplateRecord {
  return {
    id: row.id,
    template_id: makeUserTemplateId(row.id),
    base_template_id: row.baseTemplateId,
    name: row.name,
    sections: Array.isArray(row.sections) ? (row.sections as UserTemplateSection[]) : [],
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

export async function listUserTemplates(ctx: ServerContext): Promise<UserTemplateRecord[]> {
  const rows = await withReadRetry(
    (d) =>
      d
        .select()
        .from(userTemplates)
        .where(eq(userTemplates.userId, ctx.userId))
        .orderBy(desc(userTemplates.createdAt)),
    { label: "templates.list" },
  );
  return rows.map(toRecord);
}

async function getOwnedRow(ctx: ServerContext, id: string): Promise<UserTemplateRow> {
  if (!UUID_RE.test(id)) {
    throw new ApiError(404, "not_found", "Không tìm thấy mẫu tùy chỉnh.");
  }
  const row = (
    await withReadRetry((d) => d.select().from(userTemplates).where(eq(userTemplates.id, id)).limit(1), {
      label: "templates.get",
    })
  )[0];
  if (!row) {
    throw new ApiError(404, "not_found", "Không tìm thấy mẫu tùy chỉnh.");
  }
  if (row.userId !== ctx.userId) {
    throw new ApiError(403, "forbidden", "Bạn không có quyền truy cập mẫu này.");
  }
  return row;
}

export async function getUserTemplate(
  ctx: ServerContext,
  id: string,
): Promise<UserTemplateRecord> {
  return toRecord(await getOwnedRow(ctx, id));
}

export async function createUserTemplate(
  ctx: ServerContext,
  rawInput: unknown,
): Promise<UserTemplateRecord> {
  const parsed = CreateUserTemplateSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ApiError(400, "bad_request", "Dữ liệu mẫu tùy chỉnh không hợp lệ.");
  }
  const input = parsed.data;
  if (!templateById(input.base_template_id)) {
    throw new ApiError(400, "invalid_base_template", "Mẫu gốc không tồn tại.");
  }

  const db = getDb();
  const existing = await db
    .select({ id: userTemplates.id })
    .from(userTemplates)
    .where(eq(userTemplates.userId, ctx.userId));
  if (existing.length >= MAX_USER_TEMPLATES) {
    throw new ApiError(
      400,
      "template_limit_reached",
      "Bạn đã đạt giới hạn tối đa 10 mẫu tùy chỉnh.",
    );
  }

  const [created] = await db
    .insert(userTemplates)
    .values({
      userId: ctx.userId,
      baseTemplateId: input.base_template_id,
      name: input.name,
      sections: input.sections,
      updatedAt: new Date(),
    })
    .returning();

  return toRecord(created);
}

export async function updateUserTemplate(
  ctx: ServerContext,
  id: string,
  rawInput: unknown,
): Promise<UserTemplateRecord> {
  await getOwnedRow(ctx, id);
  const parsed = UpdateUserTemplateSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ApiError(400, "bad_request", "Dữ liệu cập nhật mẫu không hợp lệ.");
  }
  const patch = parsed.data;
  const set: Partial<typeof userTemplates.$inferInsert> = { updatedAt: new Date() };
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.sections !== undefined) set.sections = patch.sections;

  const db = getDb();
  const [updated] = await db
    .update(userTemplates)
    .set(set)
    .where(eq(userTemplates.id, id))
    .returning();

  return toRecord(updated);
}

export async function deleteUserTemplate(ctx: ServerContext, id: string): Promise<void> {
  await getOwnedRow(ctx, id);
  const db = getDb();
  await db.delete(userTemplates).where(eq(userTemplates.id, id));
}

export type ResolvedRuntimeTemplate = Template & {
  is_user_custom?: boolean;
  section_hints?: Record<string, string>;
};

/**
 * Tra cứu mẫu (có sẵn hoặc `user:<uuid>`) cho pipeline tóm tắt & hiển thị buổi.
 * Nếu mẫu tùy chỉnh đã bị xóa thì fallback về mẫu có sẵn (`fallbackBaseId` hoặc mẫu đầu tiên)
 * để buổi cũ không bao giờ lỗi.
 */
export async function resolveTemplateForUser(
  userId: string,
  templateId: string,
  fallbackBaseId?: string,
): Promise<ResolvedRuntimeTemplate | undefined> {
  const uuid = extractUserTemplateUuid(templateId);
  if (!uuid) {
    return templateById(templateId) ?? templateById(fallbackBaseId ?? "") ?? ALL_TEMPLATES[0];
  }
  const db = getDb();
  const row = (
    await db.select().from(userTemplates).where(eq(userTemplates.id, uuid)).limit(1)
  )[0];
  if (row && row.userId === userId) {
    const base = templateById(row.baseTemplateId);
    return userTemplateToRuntime(toRecord(row), base);
  }
  // Mẫu tùy chỉnh đã bị xóa -> fallback sạch về mẫu gốc hoặc mẫu mặc định
  return templateById(fallbackBaseId ?? "") ?? ALL_TEMPLATES[0];
}

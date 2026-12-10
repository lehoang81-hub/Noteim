/**
 * Schema và tiện ích chung cho Mẫu nghề tùy chỉnh (`user_templates`, P1 Phase 1.6 — C).
 *
 * Luật cứng:
 * - Tối đa 10 mẫu tùy chỉnh mỗi người dùng (`MAX_USER_TEMPLATES = 10`).
 * - Tên mẫu ≤ 60 ký tự.
 * - Thêm tối đa 5 mục tự đặt (`MAX_CUSTOM_SECTIONS = 5`), tiêu đề ≤ 60 ký tự, gợi ý ≤ 200 ký tự.
 * - Buổi lưu `template_id` dạng `user:<uuid>`.
 * - Dữ liệu mục tự đặt chỉ đi vào prompt như khối dữ liệu được đánh dấu, KHÔNG nối vào system prompt.
 */
import { z } from "zod";

import type { Template } from "@/lib/data/types";

export const USER_TEMPLATE_PREFIX = "user:";
export const MAX_USER_TEMPLATES = 10;
export const MAX_CUSTOM_SECTIONS = 5;
export const MAX_TEMPLATE_NAME_LEN = 60;
export const MAX_SECTION_TITLE_LEN = 60;
export const MAX_SECTION_HINT_LEN = 200;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SECTION_ID_RE = /^[a-z0-9_-]{1,40}$/;

export function isUserTemplateId(id: string | null | undefined): boolean {
  if (!id || !id.startsWith(USER_TEMPLATE_PREFIX)) return false;
  return UUID_RE.test(id.slice(USER_TEMPLATE_PREFIX.length));
}

export function extractUserTemplateUuid(id: string): string | null {
  if (!isUserTemplateId(id)) return null;
  return id.slice(USER_TEMPLATE_PREFIX.length);
}

export function makeUserTemplateId(uuid: string): string {
  return `${USER_TEMPLATE_PREFIX}${uuid}`;
}

/** Làm sạch ký tự điều khiển và thẻ đánh dấu giả để giữ an toàn khối dữ liệu prompt. */
export function sanitizeTemplateText(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/<\/?user_template_sections>/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

export const UserTemplateSectionSchema = z
  .object({
    id: z.string().trim().regex(SECTION_ID_RE),
    title: z
      .string()
      .transform(sanitizeTemplateText)
      .pipe(z.string().min(1).max(MAX_SECTION_TITLE_LEN)),
    enabled: z.boolean(),
    custom: z.boolean().default(false),
    hint: z
      .string()
      .transform(sanitizeTemplateText)
      .pipe(z.string().max(MAX_SECTION_HINT_LEN))
      .optional(),
  })
  .strict();

export type UserTemplateSection = z.infer<typeof UserTemplateSectionSchema>;

export const CreateUserTemplateSchema = z
  .object({
    base_template_id: z.string().trim().min(1).max(60),
    name: z
      .string()
      .transform(sanitizeTemplateText)
      .pipe(z.string().min(1).max(MAX_TEMPLATE_NAME_LEN)),
    sections: z
      .array(UserTemplateSectionSchema)
      .min(1)
      .max(20)
      .refine(
        (secs) => secs.filter((s) => s.custom).length <= MAX_CUSTOM_SECTIONS,
        { message: "custom_sections_limit_exceeded" },
      )
      .refine(
        (secs) => new Set(secs.map((s) => s.id)).size === secs.length,
        { message: "duplicate_section_id" },
      )
      .refine(
        (secs) => secs.some((s) => s.enabled),
        { message: "at_least_one_section_enabled" },
      ),
  })
  .strict();

export const UpdateUserTemplateSchema = z
  .object({
    name: z
      .string()
      .transform(sanitizeTemplateText)
      .pipe(z.string().min(1).max(MAX_TEMPLATE_NAME_LEN))
      .optional(),
    sections: CreateUserTemplateSchema.shape.sections.optional(),
  })
  .strict();

export interface UserTemplateRecord {
  id: string;
  template_id: string; // "user:<uuid>"
  base_template_id: string;
  name: string;
  sections: UserTemplateSection[];
  created_at: string;
  updated_at: string;
}

/** Chuyển bản ghi `user_templates` sang cấu trúc `Template` dùng chung ở UI & pipeline tóm tắt. */
export function userTemplateToRuntime(
  record: UserTemplateRecord,
  baseTemplate?: Template,
): Template & { is_user_custom: true; section_hints: Record<string, string> } {
  const hints: Record<string, string> = {};
  for (const s of record.sections) {
    if (s.hint) hints[s.id] = s.hint;
  }
  return {
    id: record.template_id,
    profession: baseTemplate?.profession ?? "other",
    name: { vi: record.name, en: record.name, ko: record.name },
    sections: record.sections.map((s) => ({
      id: s.id,
      title: { vi: s.title, en: s.title, ko: s.title },
      enabled: s.enabled,
    })),
    suggested_questions: baseTemplate?.suggested_questions ?? [],
    footer_note: baseTemplate?.footer_note,
    is_user_custom: true,
    section_hints: hints,
  };
}

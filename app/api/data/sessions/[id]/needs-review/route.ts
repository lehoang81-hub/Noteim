/**
 * P3-02 — Endpoint máy chủ cho KTS xem lại, sửa từng trường, xác nhận đã xem lại
 * và tạo lại hồ sơ nhu cầu (`needs_profile`).
 *
 * PATCH /api/data/sessions/[id]/needs-review
 * - Chỉ chủ buổi (`getOwnedSessionRow`) + bật beta Gói KTS.
 * - Client KHÔNG thể tự truyền `reviewed_at` / `reviewed_by` / `field_status` (bị bỏ qua).
 */
import { z } from "zod";

import { ApiError, requireContext, routeHandler } from "@/lib/data/server/context";
import {
  editNeedsProfileField,
  getLatestNeedsProfile,
  markNeedsProfileReviewed,
  prepareRegenerateNeedsProfile,
  recordNeedsProfileZaloShare,
} from "@/lib/data/server/needs-review";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const GET = routeHandler(async (_request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id: sessionId } = await params;
  const output = await getLatestNeedsProfile(ctx, sessionId);
  return Response.json(
    { output },
    { status: 200, headers: { "Cache-Control": "private, no-store" } },
  );
});

const BodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("edit_field"),
    output_id: z.string().min(1).max(80),
    path: z.string().min(1).max(100),
    value: z.unknown(),
    expected_updated_at: z.string().max(64).optional().nullable(),
  }),
  z.object({
    action: z.literal("mark_reviewed"),
    output_id: z.string().min(1).max(80),
    expected_updated_at: z.string().max(64).optional().nullable(),
  }),
  z.object({
    action: z.literal("prepare_regenerate"),
    output_id: z.string().min(1).max(80),
  }),
  z.object({
    action: z.literal("record_zalo_share"),
    output_id: z.string().min(1).max(80),
    method: z.enum(["web_share", "clipboard"]),
  }),
]);

export const PATCH = routeHandler(async (request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id: sessionId } = await params;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    throw new ApiError(400, "bad_request", "Nội dung yêu cầu không phải JSON hợp lệ.");
  }

  const parsed = BodySchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new ApiError(400, "bad_request", "Tham số cập nhật hồ sơ nhu cầu không hợp lệ.");
  }

  const body = parsed.data;
  if (body.action === "edit_field") {
    const result = await editNeedsProfileField(ctx, sessionId, {
      outputId: body.output_id,
      path: body.path,
      value: body.value,
      expectedUpdatedAt: body.expected_updated_at ?? null,
    });
    return Response.json(result, {
      status: 200,
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  if (body.action === "mark_reviewed") {
    const output = await markNeedsProfileReviewed(ctx, sessionId, {
      outputId: body.output_id,
      expectedUpdatedAt: body.expected_updated_at ?? null,
    });
    return Response.json(
      { output },
      { status: 200, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  if (body.action === "prepare_regenerate") {
    const result = await prepareRegenerateNeedsProfile(ctx, sessionId, {
      outputId: body.output_id,
    });
    return Response.json(result, {
      status: 200,
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  const result = await recordNeedsProfileZaloShare(ctx, sessionId, {
    outputId: body.output_id,
    method: body.method,
  });
  return Response.json(result, {
    status: 200,
    headers: { "Cache-Control": "private, no-store" },
  });
});

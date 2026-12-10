/**
 * P1 Phase 1.6 (C) — Đọc, sửa, xóa một mẫu nghề tùy chỉnh.
 * 401 chưa đăng nhập; 403 người khác; 404 không tồn tại.
 */
import { requireContext, routeHandler } from "@/lib/data/server/context";
import {
  deleteUserTemplate,
  getUserTemplate,
  updateUserTemplate,
} from "@/lib/data/server/user-templates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = routeHandler(
  async (_request: Request, context: { params: Promise<{ id: string }> }) => {
    const ctx = await requireContext();
    const { id } = await context.params;
    const template = await getUserTemplate(ctx, id);
    return Response.json({ template });
  },
);

export const PATCH = routeHandler(
  async (request: Request, context: { params: Promise<{ id: string }> }) => {
    const ctx = await requireContext();
    const { id } = await context.params;
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return Response.json(
        { error: "bad_request", message: "Thân yêu cầu không đọc được." },
        { status: 400 },
      );
    }
    const template = await updateUserTemplate(ctx, id, body);
    return Response.json({ template });
  },
);

export const DELETE = routeHandler(
  async (_request: Request, context: { params: Promise<{ id: string }> }) => {
    const ctx = await requireContext();
    const { id } = await context.params;
    await deleteUserTemplate(ctx, id);
    return Response.json({ ok: true });
  },
);

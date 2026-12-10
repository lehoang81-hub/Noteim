/**
 * P1 Phase 1.6 (C) — Danh sách & tạo mẫu nghề tùy chỉnh (tối đa 10/người).
 * 401 chưa đăng nhập; 400 vượt giới hạn hoặc dữ liệu không hợp lệ.
 */
import { requireContext, routeHandler } from "@/lib/data/server/context";
import { createUserTemplate, listUserTemplates } from "@/lib/data/server/user-templates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = routeHandler(async () => {
  const ctx = await requireContext();
  const templates = await listUserTemplates(ctx);
  return Response.json({ templates });
});

export const POST = routeHandler(async (request: Request) => {
  const ctx = await requireContext();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: "bad_request", message: "Thân yêu cầu không đọc được." },
      { status: 400 },
    );
  }
  const template = await createUserTemplate(ctx, body);
  return Response.json({ template });
});

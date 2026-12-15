import { z } from "zod";

import { ApiError, requireContext, routeHandler } from "@/lib/data/server/context";
import {
  addBetaAllowlistEmail,
  isAdminEmail,
  isBetaInviteOnly,
  listBetaAllowlist,
  removeBetaAllowlistEmail,
  setBetaDoctorEnabled,
  setBetaLawyerEnabled,
  setBetaLawyerMcpEnabled,
  setBetaKtsEnabled,
  setBetaStudentEnabled,
} from "@/lib/data/server/beta";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const addSchema = z
  .object({
    email: z.string().trim().email().max(200),
    note: z.string().trim().max(300).nullable().optional(),
    doctor_beta_enabled: z.boolean().optional(),
    lawyer_beta_enabled: z.boolean().optional(),
    lawyer_mcp_enabled: z.boolean().optional(),
    kts_beta_enabled: z.boolean().optional(),
    student_beta_enabled: z.boolean().optional(),
  })
  .strict();

const patchSchema = z
  .object({
    email: z.string().trim().email().max(200),
    doctor_beta_enabled: z.boolean().optional(),
    lawyer_beta_enabled: z.boolean().optional(),
    lawyer_mcp_enabled: z.boolean().optional(),
    kts_beta_enabled: z.boolean().optional(),
    student_beta_enabled: z.boolean().optional(),
  })
  .strict();

async function requireAdmin() {
  const ctx = await requireContext();
  if (!isAdminEmail(ctx.email)) {
    throw new ApiError(403, "forbidden", "Chỉ quản trị viên mới truy cập được mục này.");
  }
  return ctx;
}

export const GET = routeHandler(async () => {
  await requireAdmin();
  const items = await listBetaAllowlist();
  return Response.json({
    invite_only: isBetaInviteOnly(),
    items,
  });
});

export const POST = routeHandler(async (request: Request) => {
  const ctx = await requireAdmin();
  let body: z.infer<typeof addSchema>;
  try {
    body = addSchema.parse(await request.json());
  } catch {
    return Response.json({ error: "bad_request", message: "Email không hợp lệ." }, { status: 400 });
  }
  const item = await addBetaAllowlistEmail(
    body.email,
    body.note ?? null,
    ctx.email,
    body.doctor_beta_enabled ?? false,
    body.lawyer_beta_enabled ?? false,
    body.lawyer_mcp_enabled ?? false,
    body.kts_beta_enabled ?? false,
    body.student_beta_enabled ?? false,
  );
  return Response.json({ item });
});

export const PATCH = routeHandler(async (request: Request) => {
  await requireAdmin();
  let body: z.infer<typeof patchSchema>;
  try {
    body = patchSchema.parse(await request.json());
  } catch {
    return Response.json({ error: "bad_request", message: "Yêu cầu không hợp lệ." }, { status: 400 });
  }
  let item: Awaited<ReturnType<typeof setBetaDoctorEnabled>> = null;
  if (body.doctor_beta_enabled !== undefined) {
    item = await setBetaDoctorEnabled(body.email, body.doctor_beta_enabled);
  }
  if (body.lawyer_beta_enabled !== undefined) {
    item = await setBetaLawyerEnabled(body.email, body.lawyer_beta_enabled);
  }
  if (body.kts_beta_enabled !== undefined) {
    item = await setBetaKtsEnabled(body.email, body.kts_beta_enabled);
  }
  if (body.student_beta_enabled !== undefined) {
    item = await setBetaStudentEnabled(body.email, body.student_beta_enabled);
  }
  if (body.lawyer_mcp_enabled !== undefined) {
    item = await setBetaLawyerMcpEnabled(body.email, body.lawyer_mcp_enabled);
  }
  if (!item) {
    return Response.json({ error: "not_found", message: "Không tìm thấy email trong danh sách beta." }, { status: 404 });
  }
  return Response.json({ item });
});

export const DELETE = routeHandler(async (request: Request) => {
  await requireAdmin();
  const url = new URL(request.url);
  let email = url.searchParams.get("email")?.trim() ?? "";
  if (!email) {
    try {
      const parsed = z.object({ email: z.string().trim().email() }).parse(await request.json());
      email = parsed.email;
    } catch {
      return Response.json({ error: "bad_request", message: "Thiếu email cần xóa." }, { status: 400 });
    }
  }
  const removed = await removeBetaAllowlistEmail(email);
  return Response.json({ ok: true, removed });
});

/**
 * P1 Phase 1.7a — Ghi audit_log `patient_instructions_shared` khi bác sĩ chia sẻ/sao chép
 * bản dặn dò bệnh nhân (Zalo / Web Share / clipboard / lịch tái khám .ics).
 * KHÔNG nhận và KHÔNG ghi nội dung y tế hay tên bệnh nhân vào audit_log.
 */
import { z } from "zod";

import { recordAuditLog } from "@/lib/data/server/audit";
import { requireContext, routeHandler } from "@/lib/data/server/context";
import { getOwnedSessionRow } from "@/lib/data/server/sessions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const clinicalShareSchema = z
  .object({
    method: z.enum(["web_share", "clipboard", "ics"]),
  })
  .strict();

export const POST = routeHandler(
  async (request: Request, context: { params: Promise<{ id: string }> }) => {
    const ctx = await requireContext();
    const { id } = await context.params;
    await getOwnedSessionRow(ctx, id);

    let body: z.infer<typeof clinicalShareSchema>;
    try {
      body = clinicalShareSchema.parse(await request.json());
    } catch {
      return Response.json(
        { error: "bad_request", message: "Thông tin ghi nhận chia sẻ không hợp lệ." },
        { status: 400 },
      );
    }

    await recordAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: ctx.userId,
      action: "patient_instructions_shared",
      targetType: "session",
      targetId: id,
      meta: { method: body.method },
    });

    return Response.json({ ok: true });
  },
);

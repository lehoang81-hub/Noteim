/**
 * P1 Phase 1.6 (B4) — Ghi audit_log `calendar_export` với `{ method: "ics" | "google", count }`.
 * KHÔNG nhận và KHÔNG ghi nội dung việc vào audit_log.
 * 401 chưa đăng nhập, 403 người khác, 404 buổi không tồn tại hoặc ở thùng rác.
 */
import { z } from "zod";

import { recordAuditLog } from "@/lib/data/server/audit";
import { requireContext, routeHandler } from "@/lib/data/server/context";
import { getOwnedSessionRow } from "@/lib/data/server/sessions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const calendarExportSchema = z
  .object({
    method: z.enum(["ics", "google"]),
    count: z.number().int().min(1).max(50),
  })
  .strict();

export const POST = routeHandler(
  async (request: Request, context: { params: Promise<{ id: string }> }) => {
    const ctx = await requireContext();
    const { id } = await context.params;
    await getOwnedSessionRow(ctx, id);

    let body: z.infer<typeof calendarExportSchema>;
    try {
      body = calendarExportSchema.parse(await request.json());
    } catch {
      return Response.json(
        { error: "bad_request", message: "Thông tin ghi nhận xuất lịch không hợp lệ." },
        { status: 400 },
      );
    }

    await recordAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: ctx.userId,
      action: "calendar_export",
      targetType: "session",
      targetId: id,
      meta: {
        method: body.method,
        count: body.count,
      },
    });

    return Response.json({ ok: true });
  },
);

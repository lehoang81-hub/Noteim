/**
 * P1 Phase 1.5 — Ghi audit_log cho hành động chuyển giao ý định (ChiaMoney / sao chép văn bản).
 *
 * Quy tắc bảo mật (docs/P1-5-dac-ta-noi-app.md mục 2.1 & 3):
 * - Chỉ chủ buổi (401 chưa đăng nhập, 403 người khác, 404 buổi không tồn tại hoặc ở thùng rác).
 * - Schema `.strict()` chỉ nhận `{ target, count, method }`; KHÔNG nhận và KHÔNG ghi nội dung dòng.
 */
import { z } from "zod";

import { recordAuditLog } from "@/lib/data/server/audit";
import { requireContext, routeHandler } from "@/lib/data/server/context";
import { getOwnedSessionRow } from "@/lib/data/server/sessions";
import { CHIAMONEY_MAX_LINES } from "@/lib/intents/handoff";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handoffSchema = z
  .object({
    target: z.enum(["chiamoney", "plain_text"]),
    count: z.number().int().min(1).max(CHIAMONEY_MAX_LINES),
    method: z.enum(["share", "copy"]),
  })
  .strict();

export const POST = routeHandler(
  async (request: Request, context: { params: Promise<{ id: string }> }) => {
    const ctx = await requireContext();
    const { id } = await context.params;
    // Kiểm tra quyền sở hữu buổi: 403 người khác, 404 không tồn tại hoặc ở thùng rác
    await getOwnedSessionRow(ctx, id);

    let body: z.infer<typeof handoffSchema>;
    try {
      body = handoffSchema.parse(await request.json());
    } catch {
      return Response.json(
        { error: "bad_request", message: "Thông tin ghi nhận chuyển giao không hợp lệ." },
        { status: 400 },
      );
    }

    await recordAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: ctx.userId,
      action: "intent_handoff",
      targetType: "session",
      targetId: id,
      meta: {
        target: body.target,
        count: body.count,
        method: body.method,
      },
    });

    return Response.json({ ok: true });
  },
);

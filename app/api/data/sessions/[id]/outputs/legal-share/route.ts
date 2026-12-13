/**
 * P1 Phase 1.7b — POST /api/data/sessions/[id]/outputs/legal-share.
 * Ghi audit khi gửi thư tóm tắt cho khách (web_share/clipboard/ics).
 * Chỉ ghi HÀNH ĐỘNG, không ghi nội dung thư hay bản chép lời.
 */
import { z } from "zod";

import { routeHandler, requireContext } from "@/lib/data/server/context";
import { recordAuditLog } from "@/lib/data/server/audit";
import { getOwnedSessionRow } from "@/lib/data/server/sessions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const bodySchema = z.object({ method: z.enum(["web_share", "clipboard", "ics"]) }).strict();

export const POST = routeHandler(async (request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id } = await params;
  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await request.json());
  } catch {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }
  // Chỉ chủ buổi
  await getOwnedSessionRow(ctx, id);
  await recordAuditLog({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    action: "legal_client_letter_shared",
    targetType: "session",
    targetId: id,
    meta: { method: body.method },
  });
  return Response.json({ ok: true });
});

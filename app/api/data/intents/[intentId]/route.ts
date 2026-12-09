/**
 * P1 Phase 1.4 — Đọc một ý định theo ID cho trang deep link `/r?intent=<id>`.
 * Chỉ chủ ý định (401 chưa đăng nhập, 403 người khác, 404 không tồn tại hoặc buổi đã vào thùng rác).
 */
import { eq } from "drizzle-orm";

import { ApiError, requireContext, routeHandler } from "@/lib/data/server/context";
import { getDb } from "@/lib/db";
import { intents, sessions } from "@/lib/db/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Params = { params: Promise<{ intentId: string }> };

export const GET = routeHandler(async (_request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { intentId } = await params;
  if (!UUID_RE.test(intentId)) {
    throw new ApiError(404, "not_found", "Không tìm thấy ý định này.");
  }
  const db = getDb();
  const row = (
    await db
      .select({
        intent: intents,
        sessionDeletedAt: sessions.deletedAt,
      })
      .from(intents)
      .innerJoin(sessions, eq(intents.sessionId, sessions.id))
      .where(eq(intents.id, intentId))
      .limit(1)
  )[0];

  if (!row || row.sessionDeletedAt !== null) {
    throw new ApiError(404, "not_found", "Không tìm thấy ý định này.");
  }
  if (row.intent.userId !== ctx.userId) {
    throw new ApiError(403, "forbidden", "Không có quyền truy cập ý định này.");
  }

  return Response.json({
    intent: {
      id: row.intent.id,
      session_id: row.intent.sessionId,
      type: row.intent.type,
      data: row.intent.data,
      needs_confirmation: row.intent.needsConfirmation,
      status: row.intent.status,
      source_segment_ids: row.intent.sourceSegmentIds,
      input_hash: row.intent.inputHash,
      created_at: row.intent.createdAt.toISOString(),
      updated_at: row.intent.updatedAt.toISOString(),
    },
  });
});

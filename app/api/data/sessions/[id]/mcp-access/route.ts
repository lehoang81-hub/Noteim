/**
 * P1 Phase 1.7b bước 5 — GET /api/data/sessions/[id]/mcp-access.
 * "Lịch sử truy cập": mỗi lần buổi luật sư được đọc qua MCP (công cụ nào, lúc nào).
 * Chỉ chủ buổi xem được; KHÔNG trả nội dung buổi.
 */
import { and, desc, eq } from "drizzle-orm";

import { routeHandler, requireContext } from "@/lib/data/server/context";
import { getOwnedSessionRow } from "@/lib/data/server/sessions";
import { getDb } from "@/lib/db";
import { auditLog } from "@/lib/db/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const GET = routeHandler(async (_request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id } = await params;
  await getOwnedSessionRow(ctx, id);
  const db = getDb();
  const rows = await db
    .select({ at: auditLog.at, tool: auditLog.meta })
    .from(auditLog)
    .where(and(eq(auditLog.targetType, "session"), eq(auditLog.targetId, id), eq(auditLog.action, "mcp_session_read")))
    .orderBy(desc(auditLog.at))
    .limit(50);
  return Response.json({
    entries: rows.map((r) => ({
      at: r.at.toISOString(),
      tool:
        typeof r.tool === "object" && r.tool !== null && typeof (r.tool as { tool?: unknown }).tool === "string"
          ? (r.tool as { tool: string }).tool
          : "get_session",
    })),
  });
});

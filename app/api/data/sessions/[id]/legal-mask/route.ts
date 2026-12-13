/**
 * P1 Phase 1.7b bước 5 — GET /api/data/sessions/[id]/legal-mask.
 * "Bảng mã" KH-01... cho buổi luật sư: luật sư xem trong app để biết mã nào là ai.
 * Chỉ chủ buổi xem được; KHÔNG bao giờ trả bảng này qua MCP.
 */
import { and, desc, eq } from "drizzle-orm";

import { routeHandler, requireContext } from "@/lib/data/server/context";
import { getOwnedSessionRow } from "@/lib/data/server/sessions";
import { getDb } from "@/lib/db";
import { sessionOutputs } from "@/lib/db/schema";
import { buildLegalMaskTable } from "@/lib/outputs/legal-mask";
import {
  DeadlineLedgerOutputDataSchema,
  LegalMinutesOutputDataSchema,
} from "@/lib/outputs/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const GET = routeHandler(async (_request: Request, { params }: Params) => {
  const ctx = await requireContext();
  const { id } = await params;
  await getOwnedSessionRow(ctx, id);
  const db = getDb();
  const rows = await db
    .select({ kind: sessionOutputs.kind, data: sessionOutputs.data })
    .from(sessionOutputs)
    .where(
      and(
        eq(sessionOutputs.sessionId, id),
        eq(sessionOutputs.userId, ctx.userId),
        eq(sessionOutputs.status, "ready"),
      ),
    )
    .orderBy(desc(sessionOutputs.createdAt));

  const minutesRow = rows.find((r) => r.kind === "legal_minutes");
  const parsedMinutes = minutesRow ? LegalMinutesOutputDataSchema.safeParse(minutesRow.data) : null;
  const ledgerRow = rows.find((r) => r.kind === "deadline_ledger");
  const parsedLedger = ledgerRow ? DeadlineLedgerOutputDataSchema.safeParse(ledgerRow.data) : null;

  const table = buildLegalMaskTable(
    parsedMinutes?.success ? parsedMinutes.data : null,
    parsedLedger?.success ? parsedLedger.data : null,
  );
  return Response.json({ table });
});

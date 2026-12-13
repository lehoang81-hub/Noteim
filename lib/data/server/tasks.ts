/**
 * Nhóm (c) — việc cần làm xuyên buổi (TaskRepository) phía máy chủ (C1-03b).
 * Mọi truy vấn gắn với buổi của PHIÊN: việc của buổi người khác không đọc
 * được, không tick được.
 */
import { and, asc, desc, eq, inArray } from "drizzle-orm";

import { getDb } from "@/lib/db";
import {
  actionItems,
  sessionDetails,
  sessions,
  summaryVersions,
  transcriptSegments,
} from "@/lib/db/schema";
import { mergeTranscriptSegments } from "@/lib/transcript/merge";
import {
  analyzeTranscriptStability,
  isTimestampUnstable,
  STABILITY_CONFIG,
} from "@/lib/transcript/stability";
import { DataError } from "../errors";
import type { ActionItem, Lang } from "../types";

import type { ServerContext } from "./context";

type ActionRow = typeof actionItems.$inferSelect;

export function toActionItem(row: ActionRow): ActionItem {
  return {
    id: row.id,
    session_id: row.sessionId,
    task: row.task,
    assignee_contact_id: row.assigneeContactId ?? null,
    assignee_user_id: row.assigneeUserId ?? null,
    due_date: row.dueDate ?? null,
    priority: (row.priority as ActionItem["priority"]) ?? "medium",
    done: row.done,
    done_at: row.doneAt ? row.doneAt.toISOString() : null,
    source_quote: row.sourceQuote ?? null,
    timestamp_sec: row.timestampSec ?? null,
  };
}

/** Cập nhật lại số việc mở + nhãn chính của buổi (khớp refreshCounts của bản giả). */
export async function refreshSessionCounts(sessionId: string): Promise<void> {
  const db = getDb();
  const tasks = await db.select().from(actionItems).where(eq(actionItems.sessionId, sessionId));
  const session = (await db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1))[0];
  if (!session) return;
  const open = tasks.filter((t) => !t.done).length;
  let headline: { tag: string; count: number } | null = null;
  if (session.status === "ready") {
    if (open > 0) headline = { tag: "pending", count: open };
    else {
      const detail = (await db.select().from(sessionDetails).where(eq(sessionDetails.sessionId, sessionId)).limit(1))[0];
      const topics = (detail?.topics as Array<{ tag?: string }> | null) ?? [];
      const decided = topics.filter((t) => t.tag === "decided").length;
      headline = decided > 0 ? { tag: "decided", count: decided } : null;
    }
  }
  await db.update(sessions).set({ openTaskCount: open, headlineTag: headline }).where(eq(sessions.id, sessionId));
}

export async function listTasks(ctx: ServerContext, filter?: { mine?: boolean; lang?: Lang }): Promise<ActionItem[]> {
  const db = getDb();
  const rows = await db
    .select({ item: actionItems })
    .from(actionItems)
    .innerJoin(sessions, eq(sessions.id, actionItems.sessionId))
    .where(and(eq(sessions.userId, ctx.userId)))
    .orderBy(desc(sessions.createdAt));
  let items: ActionItem[] = rows.map((r) => toActionItem(r.item));
  // Trang Việc hiển thị theo ngôn ngữ báo cáo (M6-03): tên việc lấy từ bản
  // đã có của buổi, thiếu thì giữ câu gốc
  if (filter?.lang) {
    const versions = await db.select().from(summaryVersions).where(eq(summaryVersions.lang, filter.lang));
    const textsBySession = new Map(versions.map((v) => [v.sessionId, (v.taskTexts as Record<string, string>) ?? {}]));
    items = items.map((item) => {
      const texts = textsBySession.get(item.session_id);
      return texts && texts[item.id] ? { ...item, task: texts[item.id] } : item;
    });
  }
  if (filter?.mine) {
    items = items.filter((a) => a.assignee_contact_id === "c-me" || a.assignee_user_id === ctx.userId);
  }

  // P1-13: tính `assignee_uncertain` lúc đọc cho các việc có người phụ trách và có timestamp_sec
  // Chỉ việc chưa xong (nhãn chỉ hiện ở việc chưa xong) và tối đa 40 buổi/lượt để không đọc cả kho đoạn thoại
  const sidsToCheck = Array.from(
    new Set(
      items
        .filter((a) => !a.done && (a.assignee_contact_id || a.assignee_user_id) && a.timestamp_sec !== null)
        .map((a) => a.session_id),
    ),
  ).slice(0, 40);
  if (sidsToCheck.length > 0) {
    const segRows = await db
      .select({
        sessionId: transcriptSegments.sessionId,
        speakerId: transcriptSegments.speakerId,
        startSec: transcriptSegments.startSec,
        endSec: transcriptSegments.endSec,
        text: transcriptSegments.text,
        textClean: transcriptSegments.textClean,
      })
      .from(transcriptSegments)
      .where(inArray(transcriptSegments.sessionId, sidsToCheck))
      .orderBy(asc(transcriptSegments.startSec), asc(transcriptSegments.id));

    const bySession = new Map<
      string,
      Array<{ speaker_id: string; start_sec: number; end_sec: number; text: string }>
    >();
    for (const s of segRows) {
      const arr = bySession.get(s.sessionId) ?? [];
      arr.push({
        speaker_id: s.speakerId,
        start_sec: s.startSec,
        end_sec: s.endSec,
        text: s.textClean || s.text || "",
      });
      bySession.set(s.sessionId, arr);
    }

    const stabilityBySession = new Map<
      string,
      { merged: ReturnType<typeof mergeTranscriptSegments>; report: ReturnType<typeof analyzeTranscriptStability> }
    >();
    for (const sid of sidsToCheck) {
      const merged = mergeTranscriptSegments(bySession.get(sid) ?? []);
      const report = analyzeTranscriptStability(merged);
      stabilityBySession.set(sid, { merged, report });
    }

    items = items.map((a) => {
      if (a.done || !(a.assignee_contact_id || a.assignee_user_id) || a.timestamp_sec === null) {
        return a;
      }
      const info = stabilityBySession.get(a.session_id);
      if (
        info &&
        isTimestampUnstable(info.merged, info.report, a.timestamp_sec, STABILITY_CONFIG.actionWindowSec) === true
      ) {
        return { ...a, assignee_uncertain: true };
      }
      return a;
    });
  }

  return items;
}

export async function upsertTask(ctx: ServerContext, item: ActionItem): Promise<void> {
  const db = getDb();
  const session = (
    await db
      .select()
      .from(sessions)
      .where(and(eq(sessions.id, item.session_id), eq(sessions.userId, ctx.userId)))
      .limit(1)
  )[0];
  if (!session) throw new DataError("not_found");
  const values = {
    id: item.id,
    sessionId: item.session_id,
    task: item.task,
    assigneeContactId: item.assignee_contact_id,
    assigneeUserId: item.assignee_user_id ?? null,
    dueDate: item.due_date,
    priority: item.priority,
    done: item.done,
    doneAt: item.done_at ? new Date(item.done_at) : null,
    sourceQuote: item.source_quote,
    timestampSec: item.timestamp_sec,
  };
  await db
    .insert(actionItems)
    .values(values)
    .onConflictDoUpdate({ target: [actionItems.sessionId, actionItems.id], set: values });
  await refreshSessionCounts(item.session_id);
}

export async function toggleTaskDone(ctx: ServerContext, id: string): Promise<ActionItem> {
  const db = getDb();
  const candidates = await db
    .select({ item: actionItems, createdAt: sessions.createdAt })
    .from(actionItems)
    .innerJoin(sessions, eq(sessions.id, actionItems.sessionId))
    .where(and(eq(actionItems.id, id), eq(sessions.userId, ctx.userId)))
    .orderBy(desc(sessions.createdAt));
  const target = candidates[0];
  if (!target) throw new DataError("not_found");
  const done = !target.item.done;
  await db
    .update(actionItems)
    .set({ done, doneAt: done ? new Date() : null })
    .where(and(eq(actionItems.sessionId, target.item.sessionId), eq(actionItems.id, id)));
  await refreshSessionCounts(target.item.sessionId);
  return { ...toActionItem(target.item), done, done_at: done ? new Date().toISOString() : null };
}

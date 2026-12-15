/**
 * Việc 5 (sau #132) — Tổng quan (dashboard) trên dữ liệu thật phía máy chủ.
 *
 * Thay `not_implemented` của lib/data/remote (PR #133 từng chặn sập trang):
 * tính bằng TRUY VẤN GỘP theo phạm vi buổi được đọc trong không gian hiện tại
 * — KHÔNG kéo toàn bộ buổi về (mỗi lô chỉ lấy cột cần, WHERE theo điều kiện).
 * Logic tham chiếu `dashboard.get/team` của bản mock (lib/data/mock/index.ts):
 * by_day, decisions từ chủ đề nhãn "decided", top_contacts, by_template,
 * totals, buildAttention — và dashboard.team chỉ trả SỐ LƯỢNG.
 *
 * Quyền và riêng tư:
 * - Buổi được ĐỌC NỘI DUNG trong không gian đang dùng — cùng phạm vi với
 *   sessions.list (buổi của chính người dùng). Buổi riêng của người khác
 *   trong nhóm không lọt (không lộ tiêu đề/nội dung) — server hiện chỉ cho
 *   đọc buổi của mình (getSessionDetail), dashboard giữ đúng phạm vi đó.
 * - Buổi nhạy cảm bị ẨN KHỎI MCP (sensitivity.ts: medical/client, hoặc
 *   privileged khi công tắc tắt) KHÔNG đưa nội dung quyết định vào Tổng quan.
 * - dashboard.team: chủ/quản trị thấy tên thành viên và thời lượng để tính
 *   mức dùng nhưng chỉ ra SỐ (docs/08 phần B) — không trả tiêu đề/nội dung.
 * Ngày nhóm theo múi giờ Việt Nam (vnDayKey, lib/data/vn-time.ts).
 */
import { and, eq, gte, inArray, isNull, sql } from "drizzle-orm";

import { withReadRetry } from "@/lib/db/with-retry";
import { endOfDay } from "@/lib/format";
import { hiddenFromMcp } from "@/lib/data/sensitivity";
import { vnDayKey } from "@/lib/data/vn-time";
import {
  actionItems,
  contacts,
  sessionDetails,
  sessions,
  shareLinks,
  users,
  workspaceMembers,
  workspaces,
} from "@/lib/db/schema";
import { DataError } from "../errors";
import type { DashboardData, Topic, UsageRow } from "../types";
import type { ServerContext } from "./context";

type Range = DashboardData["range"];
type AttentionRow = DashboardData["attention"][number];
type VisibleRow = typeof sessions.$inferSelect;
type DetailRow = { sessionId: string; topics: unknown; speakers: unknown };
type TaskRow = { id: string; sessionId: string; task: string; done: boolean; dueDate: string | null };
type ShareRow = { id: string; sessionId: string; revoked: boolean; expiresAt: Date | null };

function rangeWindow(range: Range): number {
  return (range === "week" ? 7 : 30) * 86400_000;
}

/** Buổi của chính người dùng trong không gian hiện tại (cùng phạm vi sessions.list). */
async function visibleSessionRows(ctx: ServerContext, isTeam: boolean): Promise<VisibleRow[]> {
  return withReadRetry(
    (d) =>
      d
        .select()
        .from(sessions)
        .where(
          and(
            eq(sessions.userId, ctx.userId),
            isNull(sessions.deletedAt),
            // Buổi mẫu (is_sample) không phải dữ liệu người dùng — cùng phạm vi
            // sessions.list (thư viện chính lọc is_sample, C1-03b yêu cầu 4)
            eq(sessions.isSample, false),
            // Cá nhân: buổi không gắn nhóm; nhóm: buổi gắn đúng nhóm hiện tại
            isTeam ? eq(sessions.workspaceId, ctx.workspaceId) : isNull(sessions.workspaceId),
          ),
        )
        .orderBy(sessions.createdAt),
    { label: "dashboard.visible" },
  );
}

/**
 * "Cần xử lý" (buildAttention của mock, đầy đủ các nhãn):
 * việc quá hạn/đến hạn hôm nay, người nói chưa đặt tên, băng sắp tự xóa
 * (48 giờ), buổi xử lý lỗi, link chia sẻ sắp hết hạn (48 giờ).
 */
function buildAttention(
  visible: VisibleRow[],
  detailById: Map<string, DetailRow>,
  tasks: TaskRow[],
  shares: ShareRow[],
  now: Date,
): DashboardData["attention"] {
  const out: AttentionRow[] = [];
  const todayKey = vnDayKey(now);
  const byId = new Map(visible.map((r) => [r.id, r]));

  // Việc quá hạn và đến hạn hôm nay: mở đúng chỗ sửa việc
  const taskRows: AttentionRow[] = [];
  for (const t of tasks) {
    if (t.done || !t.dueDate) continue;
    const session = byId.get(t.sessionId);
    if (!session) continue;
    const end = endOfDay(t.dueDate);
    if (end.getTime() < now.getTime()) {
      taskRows.push({ kind: "task_overdue", target_id: `${t.sessionId}:${t.id}`, label: t.task, href: `/s/${t.sessionId}?tab=tasks` });
    } else if (vnDayKey(end) === todayKey) {
      taskRows.push({ kind: "task_due_today", target_id: `${t.sessionId}:${t.id}`, label: t.task, href: `/s/${t.sessionId}?tab=tasks` });
    }
  }
  taskRows.sort((a, b) => a.label.localeCompare(b.label, "vi"));
  out.push(...taskRows);

  const speakersOf = (id: string): Array<{ contact_id?: string | null; is_me?: boolean }> =>
    ((detailById.get(id)?.speakers as Array<{ contact_id?: string | null; is_me?: boolean }>) ?? []);

  for (const r of visible) {
    // Người nói chưa đặt tên: một dòng mỗi buổi (nhấn vào mở bảng đặt tên)
    if (r.status === "ready" && speakersOf(r.id).some((s) => !s.contact_id && !s.is_me)) {
      out.push({ kind: "speaker_unnamed", target_id: r.id, label: r.title, href: `/s/${r.id}?sheet=speakers` });
    }
    // Bản gốc sắp tự xóa (nhắc trước 48 giờ như cảnh báo của buổi)
    if (r.audioExpiresAt) {
      const diff = r.audioExpiresAt.getTime() - now.getTime();
      if (diff > 0 && diff <= 48 * 3600_000) {
        out.push({ kind: "audio_expiring", target_id: r.id, label: r.title, href: `/s/${r.id}` });
      }
    }
    // Buổi ghi xử lý lỗi: mở buổi để bấm Chạy lại
    if (r.status === "failed") {
      out.push({ kind: "processing_failed", target_id: r.id, label: r.title, href: `/s/${r.id}` });
    }
  }
  // Link chia sẻ sắp hết hạn: chỉ link của buổi được đọc trong không gian đang dùng
  for (const sh of shares) {
    if (sh.revoked || !sh.expiresAt) continue;
    const diff = sh.expiresAt.getTime() - now.getTime();
    if (diff <= 0 || diff > 48 * 3600_000) continue;
    const session = byId.get(sh.sessionId);
    if (!session) continue;
    out.push({ kind: "link_expiring", target_id: sh.id, label: session.title, href: `/s/${sh.sessionId}?sheet=share` });
  }
  return out;
}

/** Tổng quan của chính người dùng trong không gian đang dùng. */
export async function getDashboard(ctx: ServerContext, range: Range): Promise<DashboardData> {
  const now = new Date();
  const ws = (
    await withReadRetry((d) => d.select({ kind: workspaces.kind }).from(workspaces).where(eq(workspaces.id, ctx.workspaceId)).limit(1), {
      label: "dashboard.ws",
    })
  )[0];
  if (!ws) throw new DataError("not_found");
  const isTeam = ws.kind === "team";

  const visible = await visibleSessionRows(ctx, isTeam);
  const ids = visible.map((r) => r.id);
  const inRange = visible.filter((r) => r.createdAt.getTime() >= now.getTime() - rangeWindow(range));

  // Chi tiết chỉ của các buổi đã lọc — không kéo mọi buổi về
  const details = ids.length
    ? await withReadRetry(
        (d) =>
          d
            .select({ sessionId: sessionDetails.sessionId, topics: sessionDetails.topics, speakers: sessionDetails.speakers })
            .from(sessionDetails)
            .where(inArray(sessionDetails.sessionId, ids)),
        { label: "dashboard.details" },
      )
    : [];
  const detailById = new Map(details.map((d) => [d.sessionId, d]));

  // Việc cần làm: attention dùng mọi buổi visible; totals chỉ buổi trong khoảng
  const tasks = ids.length
    ? await withReadRetry(
        (d) =>
          d
            .select({ id: actionItems.id, sessionId: actionItems.sessionId, task: actionItems.task, done: actionItems.done, dueDate: actionItems.dueDate })
            .from(actionItems)
            .where(inArray(actionItems.sessionId, ids)),
        { label: "dashboard.tasks" },
      )
    : [];
  const tasksInRange = new Set(inRange.map((r) => r.id));

  // Link chia sẻ của các buổi visible
  const shares = ids.length
    ? await withReadRetry(
        (d) =>
          d
            .select({ id: shareLinks.id, sessionId: shareLinks.sessionId, revoked: shareLinks.revoked, expiresAt: shareLinks.expiresAt })
            .from(shareLinks)
            .where(inArray(shareLinks.sessionId, ids)),
        { label: "dashboard.shares" },
      )
    : [];

  // Liên hệ để tính "người gặp nhiều" — loại chính người dùng (trùng email)
  const me = (
    await withReadRetry((d) => d.select({ email: users.email }).from(users).where(eq(users.id, ctx.userId)).limit(1), {
      label: "dashboard.me",
    })
  )[0];
  const myContacts = await withReadRetry(
    (d) => d.select({ id: contacts.id, email: contacts.email }).from(contacts).where(eq(contacts.userId, ctx.userId)),
    { label: "dashboard.contacts" },
  );
  const selfContactId = me ? myContacts.find((c) => c.email?.toLowerCase() === me.email.toLowerCase())?.id : undefined;

  // Tuần này: nhóm theo ngày Việt Nam (session_ids + phút theo ngày)
  const dayMap = new Map<string, { session_ids: string[]; sec: number }>();
  for (const r of inRange) {
    const date = vnDayKey(r.createdAt);
    const g = dayMap.get(date) ?? { session_ids: [], sec: 0 };
    g.session_ids.push(r.id);
    g.sec += r.durationSec;
    dayMap.set(date, g);
  }
  const by_day = [...dayMap.entries()]
    .map(([date, g]) => ({ date, session_ids: g.session_ids, minutes: Math.round(g.sec / 60) }))
    .sort((a, b) => a.date.localeCompare(b.date));

  // Quyết định đã chốt: ý thuộc chủ đề nhãn "decided" trong khoảng. Buổi nhạy
  // cảm bị ẨN KHỎI MCP (medical/client/privileged chưa mở công tắc) KHÔNG đưa
  // nội dung quyết định vào Tổng quan (yêu cầu riêng tư việc 5).
  const decisions: DashboardData["decisions"] = [];
  for (const r of inRange) {
    if (hiddenFromMcp(r, r.mcpAllowed === true)) continue;
    const topics = (detailById.get(r.id)?.topics as Topic[]) ?? [];
    for (const t of topics) {
      if (t.tag !== "decided") continue;
      for (const b of t.bullets) {
        decisions.push({ session_id: r.id, bullet_id: b.id, text: b.text, timestamp_sec: b.timestamp_sec });
      }
    }
  }
  decisions.sort((a, b) => {
    const ca = inRange.find((x) => x.id === a.session_id)?.createdAt.toISOString() ?? "";
    const cb = inRange.find((x) => x.id === b.session_id)?.createdAt.toISOString() ?? "";
    return cb.localeCompare(ca) || a.timestamp_sec - b.timestamp_sec;
  });

  // Người gặp nhiều: đủ 5 người, loại chính người dùng ("mình gặp", không phải "người gặp mình")
  const contactMap = new Map<string, { sessions: number; last: number }>();
  for (const r of inRange) {
    for (const cid of r.participantContactIds ?? []) {
      if (cid === selfContactId) continue;
      const g = contactMap.get(cid) ?? { sessions: 0, last: 0 };
      g.sessions += 1;
      g.last = Math.max(g.last, r.createdAt.getTime());
      contactMap.set(cid, g);
    }
  }
  const top_contacts = [...contactMap.entries()]
    .map(([contact_id, g]) => ({ contact_id, sessions: g.sessions, last_met_at: new Date(g.last).toISOString() }))
    .sort((a, b) => b.sessions - a.sessions || b.last_met_at.localeCompare(a.last_met_at))
    .slice(0, 5);

  // Theo mẫu: thời lượng gom theo mẫu, vẽ biểu đồ thanh ngang
  const tplMap = new Map<string, number>();
  for (const r of inRange) tplMap.set(r.templateId, (tplMap.get(r.templateId) ?? 0) + r.durationSec);
  const by_template = [...tplMap.entries()]
    .map(([template_id, sec]) => ({ template_id, minutes: Math.round(sec / 60) }))
    .sort((a, b) => b.minutes - a.minutes);

  const tasksOfRange = tasks.filter((t) => tasksInRange.has(t.sessionId));
  return {
    range,
    attention: buildAttention(visible, detailById, tasks, shares, now),
    totals: {
      sessions: inRange.length,
      minutes: Math.round(inRange.reduce((n, r) => n + r.durationSec, 0) / 60),
      decisions: decisions.length,
      tasks_done: tasksOfRange.filter((t) => t.done).length,
      tasks_total: tasksOfRange.length,
    },
    by_day,
    decisions,
    top_contacts,
    by_template,
  };
}

/** Tổng quan nhóm — chỉ Chủ, Quản trị trong không gian Nhóm; chỉ trả SỐ LƯỢNG. */
export async function getTeamDashboard(
  ctx: ServerContext,
  range: Range,
): Promise<{ usage: UsageRow[]; open_tasks_by_assignee: Array<{ user_id: string; open: number; overdue: number }> }> {
  const now = new Date();
  const ws = (
    await withReadRetry((d) => d.select().from(workspaces).where(eq(workspaces.id, ctx.workspaceId)).limit(1), {
      label: "dashboard.team.ws",
    })
  )[0];
  if (!ws || ws.kind !== "team") throw new DataError("forbidden");
  const role = (
    await withReadRetry(
      (d) =>
        d
          .select({ role: workspaceMembers.role })
          .from(workspaceMembers)
          .where(and(eq(workspaceMembers.workspaceId, ws.id), eq(workspaceMembers.userId, ctx.userId), eq(workspaceMembers.status, "active")))
          .limit(1),
      { label: "dashboard.team.role" },
    )
  )[0];
  if (!role || (role.role !== "owner" && role.role !== "admin")) throw new DataError("forbidden");

  const from = new Date(now.getTime() - rangeWindow(range));
  const month = vnDayKey(now).slice(0, 7);

  // Mức dùng theo người TÍNH CẢ buổi riêng tư của từng người: aggregate chỉ
  // trả số (đếm buổi + tổng giây) — không có tiêu đề hay nội dung nào lọt
  const usageRows = await withReadRetry(
    (d) =>
      d
        .select({
          uid: sessions.userId,
          sessions: sql<number>`count(*)::int`,
          seconds: sql<number>`coalesce(sum(${sessions.durationSec}), 0)::int`,
        })
        .from(sessions)
        .where(and(eq(sessions.workspaceId, ws.id), isNull(sessions.deletedAt), gte(sessions.createdAt, from)))
        .groupBy(sessions.userId),
    { label: "dashboard.team.usage" },
  );
  const usageByUid = new Map(usageRows.map((r) => [r.uid, r]));

  const members = await withReadRetry(
    (d) =>
      d.select({ userId: workspaceMembers.userId }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, ws.id), eq(workspaceMembers.status, "active"))),
    { label: "dashboard.team.members" },
  );
  const activeUids = [...new Set(members.map((m) => m.userId).filter((u): u is string => Boolean(u)))];

  // Việc mở theo người phụ trách trên MỌI buổi của nhóm (mock dùng allWs mọi
  // thời) — chỉ số lượng và mã người dùng, không nội dung
  const taskRows = await withReadRetry(
    (d) =>
      d
        .select({ assigneeUserId: actionItems.assigneeUserId, done: actionItems.done, dueDate: actionItems.dueDate })
        .from(actionItems)
        .innerJoin(sessions, eq(actionItems.sessionId, sessions.id))
        .where(and(eq(sessions.workspaceId, ws.id), isNull(sessions.deletedAt))),
    { label: "dashboard.team.tasks" },
  );

  const usage: UsageRow[] = activeUids.map((uid) => ({
    user_id: uid,
    month,
    sessions: usageByUid.get(uid)?.sessions ?? 0,
    minutes: Math.round((usageByUid.get(uid)?.seconds ?? 0) / 60),
    open_tasks: taskRows.filter((t) => !t.done && t.assigneeUserId === uid).length,
  }));
  const open_tasks_by_assignee = usage.map((u) => {
    let open = 0;
    let overdue = 0;
    for (const t of taskRows) {
      if (t.done || t.assigneeUserId !== u.user_id) continue;
      open += 1;
      if (t.dueDate && endOfDay(t.dueDate).getTime() < now.getTime()) overdue += 1;
    }
    return { user_id: u.user_id, open, overdue };
  });
  return { usage, open_tasks_by_assignee };
}

/**
 * Nhóm (d) — xuất toàn bộ dữ liệu của người dùng (M4-03, C1-03b): JSON tải
 * về từ Cài đặt > Quyền riêng tư. Chỉ dữ liệu của PHIÊN; không chứa mật khẩu
 * hay khóa nào.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { actionItems, contacts, folders, glossaryTerms, integrations, intents, sessionDetails, sessionOutputs, sessions, shareLinks, transcriptSegments, userTemplates } from "@/lib/db/schema";

import { getMe, getQuota } from "./account";
import { recordAuditLog } from "./audit";
import type { ServerContext } from "./context";

export async function exportAll(ctx: ServerContext): Promise<Record<string, unknown>> {
  const db = getDb();
  const [user, quota, contactRows, termRows, folderRows, integrationRows, userTemplateRows] = await Promise.all([
    getMe(ctx),
    getQuota(ctx),
    db.select().from(contacts).where(eq(contacts.userId, ctx.userId)),
    db.select().from(glossaryTerms).where(eq(glossaryTerms.userId, ctx.userId)),
    db.select().from(folders).where(eq(folders.ownerUserId, ctx.userId)),
    db.select().from(integrations).where(eq(integrations.userId, ctx.userId)),
    db.select().from(userTemplates).where(eq(userTemplates.userId, ctx.userId)),
  ]);
  const sessionRows = await db
    .select()
    .from(sessions)
    .where(and(eq(sessions.userId, ctx.userId), isNull(sessions.deletedAt)));
  const sessionIds = sessionRows.map((s) => s.id);
  const shareRows = sessionIds.length
    ? await db.select().from(shareLinks).where(inArray(shareLinks.sessionId, sessionIds))
    : [];

  const sessionsOut = [];
  for (const row of sessionRows) {
    const [detail, tasks, segments, outputs, sessionIntents] = await Promise.all([
      db.select().from(sessionDetails).where(eq(sessionDetails.sessionId, row.id)).limit(1),
      db.select().from(actionItems).where(eq(actionItems.sessionId, row.id)),
      db.select().from(transcriptSegments).where(eq(transcriptSegments.sessionId, row.id)),
      db.select().from(sessionOutputs).where(eq(sessionOutputs.sessionId, row.id)),
      db.select().from(intents).where(eq(intents.sessionId, row.id)),
    ]);
    sessionsOut.push({
      session: {
        id: row.id,
        title: row.title,
        template_id: row.templateId,
        status: row.status,
        duration_sec: row.durationSec,
        size_bytes: row.sizeBytes,
        is_sample: row.isSample,
        is_health_data: row.isHealthData,
        is_privileged: row.isPrivileged,
        sensitivity: row.sensitivity,
        trial_recording: row.trialRecording,
        created_at: row.createdAt.toISOString(),
        processing_started_at: row.processingStartedAt ? row.processingStartedAt.toISOString() : null,
        geo_lat: row.geoLat ?? null,
        geo_lng: row.geoLng ?? null,
        geo_accuracy_m: row.geoAccuracyM ?? null,
        geo_captured_at: row.geoCapturedAt ? row.geoCapturedAt.toISOString() : null,
        geo_label: row.geoLabel ?? null,
      },
      detail: detail[0]
        ? {
            executive_summary: detail[0].executiveSummary,
            speakers: detail[0].speakers,
            topics: detail[0].topics,
            notes: detail[0].notes,
            bookmarks: detail[0].bookmarks,
            photos: detail[0].photos,
            peaks: detail[0].peaks,
            speaker_spans: detail[0].speakerSpans,
          }
        : null,
      transcript: segments.map((s) => ({
        id: s.id,
        speaker_id: s.speakerId,
        start_sec: s.startSec,
        end_sec: s.endSec,
        text: s.text,
        text_clean: s.textClean,
        lang: s.lang,
      })),
      action_items: tasks.map((t) => ({ id: t.id, task: t.task, done: t.done, due_date: t.dueDate, priority: t.priority })),
      outputs: outputs.map((o) => ({
        id: o.id,
        kind: o.kind,
        version: o.version,
        status: o.status,
        data: o.data,
        error_code: o.errorCode,
        created_at: o.createdAt.toISOString(),
        updated_at: o.updatedAt.toISOString(),
      })),
      intents: sessionIntents.map((it) => ({
        id: it.id,
        type: it.type,
        status: it.status,
        data: it.data,
        needs_confirmation: it.needsConfirmation,
        source_segment_ids: it.sourceSegmentIds,
        created_at: it.createdAt.toISOString(),
        updated_at: it.updatedAt.toISOString(),
      })),
    });
  }

  await recordAuditLog({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    action: "account_exported",
    targetType: "user",
    targetId: ctx.userId,
    meta: { sessions_count: sessionsOut.length },
  });

  return {
    exported_at: new Date().toISOString(),
    user,
    quota,
    contacts: contactRows.map((c) => ({ id: c.id, name: c.name, role: c.role, email: c.email, preferred_language: c.preferredLanguage })),
    glossary: termRows.map((g) => ({ id: g.id, term: g.term, note: g.note, variants: g.variants })),
    folders: folderRows.map((f) => ({ id: f.id, kind: f.kind, name: f.name, ref: f.ref, note: f.note, created_at: f.createdAt.toISOString() })),
    integrations: integrationRows.map((ig) => ({
      id: ig.id,
      name: ig.name,
      kind: ig.kind,
      target_url: ig.targetUrl,
      secret_hint: ig.secretHint,
      enabled: ig.enabled,
      created_at: ig.createdAt.toISOString(),
      last_used_at: ig.lastUsedAt ? ig.lastUsedAt.toISOString() : null,
    })),
    user_templates: userTemplateRows.map((ut) => ({
      id: ut.id,
      base_template_id: ut.baseTemplateId,
      name: ut.name,
      sections: ut.sections,
      created_at: ut.createdAt.toISOString(),
      updated_at: ut.updatedAt.toISOString(),
    })),
    share_links: shareRows.map((l) => ({
      id: l.id,
      session_id: l.sessionId,
      scope: l.scope,
      has_password: l.hasPassword,
      show_title: l.showTitle,
      show_speakers: l.showSpeakers,
      revoked: l.revoked,
      view_count: l.viewCount,
      expires_at: l.expiresAt ? l.expiresAt.toISOString() : null,
      created_at: l.createdAt.toISOString(),
    })),
    sessions: sessionsOut,
  };
}

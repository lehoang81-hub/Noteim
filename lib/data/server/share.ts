/**
 * Chia sẻ buổi ghi bằng liên kết công khai (P0-03a).
 *
 * Bảo mật bắt buộc:
 * - ID ngẫu nhiên mật mã học (`crypto.randomBytes(16).toString("base64url")`).
 * - Mật khẩu băm `scrypt` kèm salt ngẫu nhiên 16 byte, so bằng `timingSafeEqual`.
 * - Giới hạn tốc độ sai mật khẩu lưu trong bảng DB `noteim.share_rate_limits`
 *   (không dùng bộ nhớ tiến trình vì Vercel serverless).
 * - Hết hạn hoặc đã thu hồi → HTTP 410 Gone.
 * - Trang công khai CHỈ trả DTO trong danh sách trắng (`PublicSessionView`):
 *   tuyệt đối không lộ `user_id`, `email`, `audio_path`, `transcript`, `notes`,
 *   `photos`, `bookmarks`, `gap_check`, `password_hash`, `contact_id`.
 * - Âm thanh tắt mặc định (`scope = "summary"`).
 * - Chống bấm đúp tạo link (dedupe 30 giây); ghi `audit_log` khi tạo/thu hồi.
 */
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gt, isNull, or, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { shareBlockedErrorCode } from "@/lib/data/sensitivity";
import {
  sessionDetails,
  sessions,
  shareLinks,
  shareRateLimits,
  summaryVersions,
  users,
} from "@/lib/db/schema";
import type { PublicSessionView } from "../repository";
import type { Lang, ShareLink, Speaker, Topic } from "../types";

import { recordAuditLog } from "./audit";
import { ApiError, type ServerContext } from "./context";
import { getOwnedSessionRow } from "./sessions";

const DEDUPE_WINDOW_MS = 30_000;
const RATE_LIMIT_WINDOW_MS = 15 * 60_000;
const RATE_LIMIT_BLOCK_MS = 15 * 60_000;
const MAX_PASSWORD_FAILURES = 5;
const MAX_LINK_FAILURES = 30;

export function generateShareId(): string {
  return randomBytes(16).toString("base64url");
}

export function hashSharePassword(password: string): string {
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, 32);
  return `${salt.toString("hex")}:${derived.toString("hex")}`;
}

export function verifySharePassword(password: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 2) return false;
  const [saltHex, hashHex] = parts;
  if (!saltHex || !hashHex) return false;
  try {
    const salt = Buffer.from(saltHex, "hex");
    const expected = Buffer.from(hashHex, "hex");
    if (salt.length === 0 || expected.length !== 32) return false;
    const actual = scryptSync(password, salt, 32);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function hashRequestIp(request: Request): string {
  const raw =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const salt = process.env.AUTH_SECRET || "noteim-share-rl-salt";
  return createHash("sha256").update(`${salt}:${raw}`).digest("hex").slice(0, 24);
}

const MIN_SHARE_PASSWORD_LEN = 8;

function toShareLink(row: typeof shareLinks.$inferSelect): ShareLink {
  return {
    id: row.id,
    session_id: row.sessionId,
    scope: row.scope === "summary_audio" ? "summary_audio" : "summary",
    has_password: row.hasPassword,
    show_title: row.showTitle,
    show_speakers: row.showSpeakers,
    expires_at: row.expiresAt ? row.expiresAt.toISOString() : null,
    revoked: row.revoked,
    view_count: row.viewCount,
    languages: (row.languages ?? []).filter((l): l is Lang => l === "vi" || l === "en" || l === "ko"),
  };
}

/* ---------- Thao tác của chủ buổi (yêu cầu đăng nhập) ---------- */

export async function createShareLink(
  ctx: ServerContext,
  sessionId: string,
  opts: {
    scope?: "summary" | "summary_audio";
    expires_at?: string | null;
    password?: string;
    languages?: Lang[];
    show_title?: boolean;
    show_speakers?: boolean;
  },
): Promise<ShareLink> {
  const session = await getOwnedSessionRow(ctx, sessionId);
  // P3-01: MỘT module quyết mã cấm chia sẻ theo mức nhạy cảm (medical/privileged/client).
  // Bản nháp gửi bệnh nhân/khách đi qua nút riêng (văn bản thuần, có dòng "bản nháp").
  const shareBlock = shareBlockedErrorCode(session);
  if (shareBlock === "health_data_not_shareable") {
    throw new ApiError(
      403,
      shareBlock,
      "Buổi khám không thể chia sẻ bằng liên kết công khai. Hãy dùng nút gửi bản dặn dò cho bệnh nhân.",
    );
  }
  if (shareBlock === "legal_data_not_shareable") {
    throw new ApiError(
      403,
      shareBlock,
      "Buổi làm việc với khách hàng không thể chia sẻ bằng liên kết công khai. Hãy dùng nút gửi thư tóm tắt cho khách.",
    );
  }
  if (shareBlock === "client_data_not_shareable") {
    throw new ApiError(
      403,
      shareBlock,
      "Buổi khách hàng của studio không thể chia sẻ bằng liên kết công khai.",
    );
  }
  const db = getDb();
  const now = new Date();
  // Âm thanh tắt mặc định (chỉ mở khi người dùng chủ động chọn summary_audio)
  const scope: "summary" | "summary_audio" =
    opts.scope === "summary_audio" ? "summary_audio" : "summary";
  // P1.0 #3: mặc định ẩn tiêu đề và tên người nói trừ khi chủ buổi chủ động bật
  const showTitle = opts.show_title === true;
  const showSpeakers = opts.show_speakers === true;

  // P1.0 #4: mật khẩu chia sẻ tối thiểu 8 ký tự (nếu có đặt mật khẩu)
  const trimmedPw = opts.password?.trim() ?? "";
  if (trimmedPw.length > 0 && trimmedPw.length < MIN_SHARE_PASSWORD_LEN) {
    throw new ApiError(
      400,
      "password_too_short",
      `Mật khẩu chia sẻ phải có ít nhất ${MIN_SHARE_PASSWORD_LEN} ký tự.`,
    );
  }

  // Chống bấm đúp trong 30 giây: trả lại link đang hoạt động vừa tạo cho cùng buổi & cấu hình
  const wantsPassword = trimmedPw.length > 0;
  const wantedExpiry = opts.expires_at ? new Date(opts.expires_at) : null;
  const dedupeSince = new Date(now.getTime() - DEDUPE_WINDOW_MS);
  const recent = wantsPassword
    ? undefined
    : (
    await db
      .select()
      .from(shareLinks)
      .where(
        and(
          eq(shareLinks.sessionId, sessionId),
          eq(shareLinks.revoked, false),
          eq(shareLinks.scope, scope),
          eq(shareLinks.showTitle, showTitle),
          eq(shareLinks.showSpeakers, showSpeakers),
          gt(shareLinks.createdAt, dedupeSince),
          or(isNull(shareLinks.expiresAt), gt(shareLinks.expiresAt, now)),
        ),
      )
      .orderBy(desc(shareLinks.createdAt))
      .limit(1)
  )[0];
  const sameExpiry =
    recent !== undefined &&
    (recent.expiresAt === null
      ? wantedExpiry === null
      : wantedExpiry !== null && recent.expiresAt.getTime() === wantedExpiry.getTime());
  if (recent && !recent.hasPassword && sameExpiry) {
    return toShareLink(recent);
  }

  let expiresAt: Date | null = null;
  if (opts.expires_at) {
    const parsed = new Date(opts.expires_at);
    if (Number.isNaN(parsed.getTime())) {
      throw new ApiError(400, "bad_request", "Thời hạn chia sẻ không hợp lệ");
    }
    expiresAt = parsed;
  }

  const hasPassword = trimmedPw.length > 0;
  const passwordHash = hasPassword ? hashSharePassword(trimmedPw) : null;

  const allowedLangs: Lang[] =
    opts.languages && opts.languages.length > 0
      ? opts.languages
      : [(session.originalReportLanguage as Lang) || "vi"];

  // Thu hồi các link cũ còn sống của cùng buổi trước khi phát link mới
  await db
    .update(shareLinks)
    .set({ revoked: true })
    .where(and(eq(shareLinks.sessionId, sessionId), eq(shareLinks.revoked, false)));

  const id = generateShareId();
  const [inserted] = await db
    .insert(shareLinks)
    .values({
      id,
      sessionId,
      scope,
      hasPassword,
      passwordHash,
      showTitle,
      showSpeakers,
      expiresAt,
      revoked: false,
      viewCount: 0,
      languages: allowedLangs,
      createdAt: now,
    })
    .returning();

  await recordAuditLog({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    action: "share_created",
    targetType: "share_link",
    targetId: id,
    meta: {
      session_id: sessionId,
      scope,
      has_password: hasPassword,
      show_title: showTitle,
      show_speakers: showSpeakers,
      expires_at: expiresAt ? expiresAt.toISOString() : null,
    },
  });

  return toShareLink(inserted);
}

export async function revokeShareLink(ctx: ServerContext, shareId: string): Promise<void> {
  const db = getDb();
  const row = (await db.select().from(shareLinks).where(eq(shareLinks.id, shareId)).limit(1))[0];
  if (!row) throw new ApiError(404, "not_found", "Không thấy liên kết chia sẻ");
  await getOwnedSessionRow(ctx, row.sessionId);

  if (!row.revoked) {
    await db.update(shareLinks).set({ revoked: true }).where(eq(shareLinks.id, shareId));
    await recordAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: ctx.userId,
      action: "share_revoked",
      targetType: "share_link",
      targetId: shareId,
      meta: { session_id: row.sessionId },
    });
  }
}

export async function getShareLinkForSession(
  ctx: ServerContext,
  sessionId: string,
): Promise<ShareLink | null> {
  await getOwnedSessionRow(ctx, sessionId);
  const db = getDb();
  const now = new Date();
  const row = (
    await db
      .select()
      .from(shareLinks)
      .where(
        and(
          eq(shareLinks.sessionId, sessionId),
          eq(shareLinks.revoked, false),
          or(isNull(shareLinks.expiresAt), gt(shareLinks.expiresAt, now)),
        ),
      )
      .orderBy(desc(shareLinks.createdAt))
      .limit(1)
  )[0];
  return row ? toShareLink(row) : null;
}

export async function listUserShareLinks(ctx: ServerContext): Promise<ShareLink[]> {
  const db = getDb();
  const rows = await db
    .select({ link: shareLinks })
    .from(shareLinks)
    .innerJoin(sessions, eq(shareLinks.sessionId, sessions.id))
    .where(and(eq(sessions.userId, ctx.userId), isNull(sessions.deletedAt)))
    .orderBy(desc(shareLinks.createdAt))
    .limit(100);
  return rows.map((r) => toShareLink(r.link));
}

/* ---------- Giới hạn tốc độ bằng bảng DB (share_rate_limits) ---------- */

async function checkPasswordRateLimit(
  key: string,
  now: Date,
): Promise<{ blocked: boolean; retryAfterSec: number }> {
  const db = getDb();
  const row = (
    await db.select().from(shareRateLimits).where(eq(shareRateLimits.key, key)).limit(1)
  )[0];
  if (!row) return { blocked: false, retryAfterSec: 0 };
  if (row.blockedUntil && row.blockedUntil > now) {
    return {
      blocked: true,
      retryAfterSec: Math.max(1, Math.ceil((row.blockedUntil.getTime() - now.getTime()) / 1000)),
    };
  }
  return { blocked: false, retryAfterSec: 0 };
}

async function bumpPasswordFailure(
  key: string,
  now: Date,
  maxFailures = MAX_PASSWORD_FAILURES,
): Promise<{ blocked: boolean; retryAfterSec: number }> {
  const db = getDb();
  const windowEdge = new Date(now.getTime() - RATE_LIMIT_WINDOW_MS).toISOString();
  const nowIso = now.toISOString();
  // Tăng NGUYÊN TỬ trong một câu SQL: nhiều request song song không né được giới hạn.
  const [row] = await db
    .insert(shareRateLimits)
    .values({ key, attempts: 1, windowStart: now, blockedUntil: null, updatedAt: now })
    .onConflictDoUpdate({
      target: shareRateLimits.key,
      set: {
        attempts: sql`CASE WHEN ${shareRateLimits.windowStart} <= ${windowEdge}::timestamptz THEN 1 ELSE ${shareRateLimits.attempts} + 1 END`,
        windowStart: sql`CASE WHEN ${shareRateLimits.windowStart} <= ${windowEdge}::timestamptz THEN ${nowIso}::timestamptz ELSE ${shareRateLimits.windowStart} END`,
        updatedAt: now,
      },
    })
    .returning({ attempts: shareRateLimits.attempts });

  if (row && row.attempts >= maxFailures) {
    await db
      .update(shareRateLimits)
      .set({ blockedUntil: new Date(now.getTime() + RATE_LIMIT_BLOCK_MS), updatedAt: now })
      .where(eq(shareRateLimits.key, key));
    return { blocked: true, retryAfterSec: Math.ceil(RATE_LIMIT_BLOCK_MS / 1000) };
  }
  return { blocked: false, retryAfterSec: 0 };
}

async function clearPasswordRateLimit(key: string): Promise<void> {
  const db = getDb();
  await db.delete(shareRateLimits).where(eq(shareRateLimits.key, key));
}

/* ---------- Trang công khai (không cần đăng nhập, DTO danh sách trắng) ---------- */

export type PublicShareOutcome =
  | { status: 200; view: PublicSessionView }
  | { status: 401; error: "needs_password" | "wrong_password" }
  | { status: 404; error: "not_found" }
  | { status: 410; error: "expired" | "revoked" }
  | { status: 429; error: "rate_limited"; retry_after_sec: number };

export async function getPublicShareView(
  shareId: string,
  opts: { password?: string; lang?: Lang; ipHash: string; now?: Date },
): Promise<PublicShareOutcome> {
  const db = getDb();
  const now = opts.now ?? new Date();

  const link = (
    await db.select().from(shareLinks).where(eq(shareLinks.id, shareId)).limit(1)
  )[0];
  if (!link) return { status: 404, error: "not_found" };
  if (link.revoked) return { status: 410, error: "revoked" };
  if (link.expiresAt && link.expiresAt <= now) return { status: 410, error: "expired" };

  if (link.hasPassword) {
    const rlKey = `pw:${shareId}:${opts.ipHash}`;
    // Trần chung cho cả link (chống thử mật khẩu từ nhiều IP khác nhau)
    const linkKey = `pwlink:${shareId}`;
    const rl = await checkPasswordRateLimit(rlKey, now);
    if (rl.blocked) {
      return { status: 429, error: "rate_limited", retry_after_sec: rl.retryAfterSec };
    }
    const rlLink = await checkPasswordRateLimit(linkKey, now);
    if (rlLink.blocked) {
      return { status: 429, error: "rate_limited", retry_after_sec: rlLink.retryAfterSec };
    }
    if (!opts.password) {
      return { status: 401, error: "needs_password" };
    }
    if (!link.passwordHash || !verifySharePassword(opts.password, link.passwordHash)) {
      await bumpPasswordFailure(linkKey, now, MAX_LINK_FAILURES);
      const bumped = await bumpPasswordFailure(rlKey, now);
      if (bumped.blocked) {
        return { status: 429, error: "rate_limited", retry_after_sec: bumped.retryAfterSec };
      }
      return { status: 401, error: "wrong_password" };
    }
    await clearPasswordRateLimit(rlKey);
  }

  const session = (
    await db
      .select({
        id: sessions.id,
        userId: sessions.userId,
        title: sessions.title,
        durationSec: sessions.durationSec,
        createdAt: sessions.createdAt,
        originalReportLanguage: sessions.originalReportLanguage,
        deletedAt: sessions.deletedAt,
      })
      .from(sessions)
      .where(eq(sessions.id, link.sessionId))
      .limit(1)
  )[0];
  if (!session || session.deletedAt) return { status: 410, error: "revoked" };

  const detail = (
    await db
      .select({
        executiveSummary: sessionDetails.executiveSummary,
        topics: sessionDetails.topics,
        speakers: sessionDetails.speakers,
      })
      .from(sessionDetails)
      .where(eq(sessionDetails.sessionId, session.id))
      .limit(1)
  )[0];
  if (!detail) return { status: 404, error: "not_found" };

  const owner = (
    await db
      .select({ displayName: users.displayName })
      .from(users)
      .where(eq(users.id, session.userId))
      .limit(1)
  )[0];

  const origLang = (session.originalReportLanguage as Lang) || "vi";
  const allowedLangs: Lang[] = (link.languages ?? []).filter(
    (l): l is Lang => l === "vi" || l === "en" || l === "ko",
  );
  const languages: Lang[] = allowedLangs.length ? allowedLangs : [origLang];
  const activeLang: Lang =
    opts.lang && languages.includes(opts.lang) ? opts.lang : languages[0];

  let executiveSummary = detail.executiveSummary;
  let rawTopics = (detail.topics as Topic[] | null) ?? [];

  if (activeLang !== origLang) {
    const version = (
      await db
        .select({
          executiveSummary: summaryVersions.executiveSummary,
          topics: summaryVersions.topics,
        })
        .from(summaryVersions)
        .where(and(eq(summaryVersions.sessionId, session.id), eq(summaryVersions.lang, activeLang)))
        .limit(1)
    )[0];
    if (version) {
      executiveSummary = version.executiveSummary;
      rawTopics = (version.topics as Topic[] | null) ?? rawTopics;
    }
  }

  // DTO trong danh sách trắng tuyệt đối — KHÔNG lộ contact_id, email, audio_path, transcript, notes, photos...
  const whitelistedTopics: Topic[] = rawTopics.map((tp) => ({
    id: tp.id,
    section_id: tp.section_id,
    title: tp.title,
    start_sec: tp.start_sec,
    end_sec: tp.end_sec,
    tag: tp.tag,
    bullets: (tp.bullets ?? []).map((b) => ({
      id: b.id,
      text: b.text,
      timestamp_sec: b.timestamp_sec,
      speaker_id: b.speaker_id,
      is_quote: Boolean(b.is_quote),
      edited: false,
      note_ids: [],
    })),
  }));

  const rawSpeakers = (detail.speakers as Speaker[] | null) ?? [];
  const allowSpeakers = link.showSpeakers === true;
  const allowTitle = link.showTitle === true;
  const whitelistedSpeakers: Speaker[] = rawSpeakers.map((s) => ({
    id: s.id,
    contact_id: null,
    display_name: allowSpeakers ? (s.display_name ?? null) : null,
    is_me: allowSpeakers ? Boolean(s.is_me) : false,
    color_index: s.color_index ?? 0,
    talk_ratio_percent: s.talk_ratio_percent ?? 0,
    sample_start_sec: s.sample_start_sec ?? 0,
  }));

  const maskedTitle =
    activeLang === "en"
      ? "Shared note"
      : activeLang === "ko"
        ? "공유된 노트"
        : "Ghi chú được chia sẻ";

  const view: PublicSessionView = {
    title: allowTitle ? session.title : maskedTitle,
    executive_summary: executiveSummary,
    topics: whitelistedTopics,
    duration_sec: session.durationSec,
    created_at: session.createdAt.toISOString(),
    speakers: whitelistedSpeakers,
    sharer_name: owner?.displayName?.trim() || "Noteim",
    scope: link.scope === "summary_audio" ? "summary_audio" : "summary",
    lang: activeLang,
    languages,
  };

  return { status: 200, view };
}

export async function incrementShareViewCount(shareId: string): Promise<void> {
  const db = getDb();
  const now = new Date();
  await db
    .update(shareLinks)
    .set({ viewCount: sql`${shareLinks.viewCount} + 1` })
    .where(
      and(
        eq(shareLinks.id, shareId),
        eq(shareLinks.revoked, false),
        or(isNull(shareLinks.expiresAt), gt(shareLinks.expiresAt, now)),
      ),
    );
}

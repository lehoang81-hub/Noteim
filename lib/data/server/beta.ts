/**
 * Cổng beta mời riêng, góp ý người dùng và nhật ký lỗi ứng dụng (P0 Phase 0.4).
 *
 * Luật vận hành:
 * - Cờ `BETA_INVITE_ONLY` mặc định TẮT (`!== "1"`) để áp migration không khóa ai.
 * - Khi bật `BETA_INVITE_ONLY=1`:
 *   1. Email trong `ADMIN_EMAILS` luôn được vào.
 *   2. Người dùng đã có dòng trong `noteim.users` luôn được MIỄN (grandfather).
 *   3. Người dùng mới phải có email trong `noteim.beta_allowlist`.
 */
import { desc, eq, lt, sql } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/lib/db";
import { withReadRetry } from "@/lib/db/with-retry";
import { appErrors, betaAllowlist, feedback, users } from "@/lib/db/schema";

export function isBetaInviteOnly(): boolean {
  return process.env.BETA_INVITE_ONLY === "1";
}

export function getAdminEmails(): Set<string> {
  const raw = process.env.ADMIN_EMAILS ?? "";
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function isAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return getAdminEmails().has(email.trim().toLowerCase());
}

export type BetaAccessCheck =
  | { allowed: true; reason: "open" | "admin" | "grandfathered" | "allowlisted" }
  | { allowed: false; reason: "not_invited" };

/**
 * Kiểm tra một email có được phép đăng nhập khi `BETA_INVITE_ONLY=1` hay không.
 * Người dùng hiện có trong `noteim.users` luôn được miễn (grandfather).
 */
export async function checkBetaAccess(email: string): Promise<BetaAccessCheck> {
  if (!isBetaInviteOnly()) return { allowed: true, reason: "open" };
  const normalized = email.trim().toLowerCase();
  if (!normalized) return { allowed: false, reason: "not_invited" };
  if (isAdminEmail(normalized)) return { allowed: true, reason: "admin" };
  if (!isDatabaseConfigured()) return { allowed: false, reason: "not_invited" };

  // 1. Miễn cho người dùng hiện có (grandfather)
  const [existing] = await withReadRetry(
    (d) => d.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${normalized}`).limit(1),
    { label: "beta.grandfather" },
  );
  if (existing) return { allowed: true, reason: "grandfathered" };

  // 2. Kiểm tra danh sách mời beta_allowlist
  const [invited] = await withReadRetry(
    (d) => d.select({ email: betaAllowlist.email }).from(betaAllowlist).where(eq(betaAllowlist.email, normalized)).limit(1),
    { label: "beta.allowlist" },
  );
  if (invited) return { allowed: true, reason: "allowlisted" };

  return { allowed: false, reason: "not_invited" };
}

/* ---------- Quản lý beta_allowlist (admin) ---------- */

/* ---------- Bộ đệm allowlist theo email (fix/db-treo) ---------- */

/** Một lượt đọc 4 cờ `beta_allowlist` cho một email. */
export type BetaStatus = { doctor: boolean; lawyer: boolean; lawyerMcp: boolean; kts: boolean; student: boolean };

const BETA_CACHE_TTL_MS = 45_000;

const globalForBeta = globalThis as typeof globalThis & {
  __noteimBetaCache?: Map<string, { at: number; value: BetaStatus }>;
};

const BETA_STATUS_NONE: BetaStatus = { doctor: false, lawyer: false, lawyerMcp: false, kts: false, student: false };

async function fetchBetaStatus(normalized: string): Promise<BetaStatus> {
  const [row] = await withReadRetry(
    (d) =>
      d
        .select({
          doctorBetaEnabled: betaAllowlist.doctorBetaEnabled,
          lawyerBetaEnabled: betaAllowlist.lawyerBetaEnabled,
          lawyerMcpEnabled: betaAllowlist.lawyerMcpEnabled,
          ktsBetaEnabled: betaAllowlist.ktsBetaEnabled,
          studentBetaEnabled: betaAllowlist.studentBetaEnabled,
        })
        .from(betaAllowlist)
        .where(eq(betaAllowlist.email, normalized))
        .limit(1),
    { label: "beta.status" },
  );
  return {
    doctor: row?.doctorBetaEnabled === true,
    lawyer: row?.lawyerBetaEnabled === true,
    lawyerMcp: row?.lawyerMcpEnabled === true,
    kts: row?.ktsBetaEnabled === true,
    student: row?.studentBetaEnabled === true,
  };
}

/**
 * Đọc 3 cờ allowlist với bộ đệm ngắn 45 giây theo email (đặc tả fix/db-treo:
 * cache 30–60 s cho beta_allowlist — trước đây mỗi lượt getMe gọi 2 truy vấn
 * allowlist riêng). Bật/tắt cờ ở /admin tự xóa bộ đệm (invalidateBetaCache)
 * nên trên một instance giá trị mới có hiệu lực ngay; giữa nhiều instance
 * serverless có thể trễ tối đa 45 giây.
 */
export async function getCachedBetaStatus(email?: string | null): Promise<BetaStatus> {
  if (!email) return BETA_STATUS_NONE;
  const normalized = email.trim().toLowerCase();
  if (!normalized || !isDatabaseConfigured()) return BETA_STATUS_NONE;
  const cache = (globalForBeta.__noteimBetaCache ??= new Map());
  const hit = cache.get(normalized);
  if (hit && Date.now() - hit.at < BETA_CACHE_TTL_MS) return hit.value;
  const value = await fetchBetaStatus(normalized);
  cache.set(normalized, { at: Date.now(), value });
  return value;
}

/** Xóa bộ đệm allowlist — gọi sau mỗi lần ghi vào `beta_allowlist`. */
export function invalidateBetaCache(email?: string): void {
  const cache = globalForBeta.__noteimBetaCache;
  if (!cache) return;
  if (email) cache.delete(email.trim().toLowerCase());
  else cache.clear();
}

export async function isDoctorBetaEligible(email?: string | null): Promise<boolean> {
  return (await getCachedBetaStatus(email)).doctor;
}

/** P1.7b: chỉ email được /admin bật `lawyer_beta_enabled` mới thấy và dùng Gói luật sư. */
export async function isLawyerBetaEligible(email?: string | null): Promise<boolean> {
  return (await getCachedBetaStatus(email)).lawyer;
}

/** P1.7b bước 5: cờ /admin cho phép công tắc MCP của buổi luật sư có hiệu lực.
 * Tắt cờ này thì mọi buổi trở lại ẩn khỏi MCP dù `sessions.mcp_allowed` đang bật. */
export async function isLawyerMcpEligible(email?: string | null): Promise<boolean> {
  // Cổng riêng tư: KHÔNG qua bộ đệm 45 giây. Tắt cờ ở /admin phải có hiệu lực ngay trên mọi
  // instance (nếu không, buổi luật sư còn hiện qua MCP tới 45 giây sau khi đã tắt). Đường MCP
  // thưa nên đọc thẳng DB (vẫn có hạn chờ + thử lại).
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized || !isDatabaseConfigured()) return false;
  return (await fetchBetaStatus(normalized)).lawyerMcp;
}

/** P3-01 Gói KTS: chỉ email được /admin bật `kts_beta_enabled` mới thấy và dùng chế độ "Buổi khách hàng của studio". */
export async function isKtsBetaEligible(email?: string | null): Promise<boolean> {
  // Qua bộ đệm 45 giây + hạn chờ/thử lại như cờ bác sĩ/luật sư (fix/db-treo). Cờ này chỉ
  // quyết định có được BẬT chế độ khách hàng hay không, không phải cổng lộ dữ liệu ra ngoài
  // (cổng lộ dữ liệu là `sensitivityOf` / bộ lọc MCP, đọc thẳng cột của buổi).
  return (await getCachedBetaStatus(email)).kts;
}

/** P2-01 Gói sinh viên: chỉ email được /admin bật `student_beta_enabled` mới thấy và dùng chế độ "Buổi học". */
export async function isStudentBetaEligible(email?: string | null): Promise<boolean> {
  // Qua bộ đệm 45 giây như cờ KTS — cờ chỉ quyết định có thấy chế độ Buổi học hay không;
  // buổi học là buổi thường về nhạy cảm ('normal'), không phải cổng lộ dữ liệu đặc biệt.
  return (await getCachedBetaStatus(email)).student;
}

export async function listBetaAllowlist() {
  const db = getDb();
  const rows = await db
    .select()
    .from(betaAllowlist)
    .orderBy(desc(betaAllowlist.createdAt));
  return rows.map((r) => ({
    email: r.email,
    note: r.note,
    added_by: r.addedBy,
    doctor_beta_enabled: r.doctorBetaEnabled,
    lawyer_beta_enabled: r.lawyerBetaEnabled,
    lawyer_mcp_enabled: r.lawyerMcpEnabled,
    kts_beta_enabled: r.ktsBetaEnabled,
    student_beta_enabled: r.studentBetaEnabled,
    created_at: r.createdAt.toISOString(),
  }));
}

export async function addBetaAllowlistEmail(
  email: string,
  note: string | null,
  addedBy: string,
  doctorBetaEnabled = false,
  lawyerBetaEnabled = false,
  lawyerMcpEnabled = false,
  ktsBetaEnabled = false,
  studentBetaEnabled = false,
) {
  const normalized = email.trim().toLowerCase();
  const db = getDb();
  const [row] = await db
    .insert(betaAllowlist)
    .values({
      email: normalized,
      note: note?.trim() || null,
      addedBy: addedBy.trim().toLowerCase(),
      doctorBetaEnabled: Boolean(doctorBetaEnabled),
      lawyerBetaEnabled: Boolean(lawyerBetaEnabled),
      lawyerMcpEnabled: Boolean(lawyerMcpEnabled),
      ktsBetaEnabled: Boolean(ktsBetaEnabled),
      studentBetaEnabled: Boolean(studentBetaEnabled),
    })
    .onConflictDoUpdate({
      target: betaAllowlist.email,
      set: {
        note: note?.trim() || null,
        addedBy: addedBy.trim().toLowerCase(),
        doctorBetaEnabled: Boolean(doctorBetaEnabled),
        lawyerBetaEnabled: Boolean(lawyerBetaEnabled),
        lawyerMcpEnabled: Boolean(lawyerMcpEnabled),
        ktsBetaEnabled: Boolean(ktsBetaEnabled),
        studentBetaEnabled: Boolean(studentBetaEnabled),
      },
    })
    .returning();
  invalidateBetaCache(normalized);
  return {
    email: row.email,
    note: row.note,
    added_by: row.addedBy,
    doctor_beta_enabled: row.doctorBetaEnabled,
    lawyer_beta_enabled: row.lawyerBetaEnabled,
    lawyer_mcp_enabled: row.lawyerMcpEnabled,
    kts_beta_enabled: row.ktsBetaEnabled,
    student_beta_enabled: row.studentBetaEnabled,
    created_at: row.createdAt.toISOString(),
  };
}

export async function setBetaDoctorEnabled(email: string, enabled: boolean) {
  const normalized = email.trim().toLowerCase();
  const db = getDb();
  const [row] = await db
    .update(betaAllowlist)
    .set({ doctorBetaEnabled: Boolean(enabled) })
    .where(eq(betaAllowlist.email, normalized))
    .returning();
  invalidateBetaCache(normalized);
  if (!row) return null;
  return {
    email: row.email,
    note: row.note,
    added_by: row.addedBy,
    doctor_beta_enabled: row.doctorBetaEnabled,
    lawyer_beta_enabled: row.lawyerBetaEnabled,
    lawyer_mcp_enabled: row.lawyerMcpEnabled,
    created_at: row.createdAt.toISOString(),
  };
}

/** P1.7b: bật/tắt Gói luật sư cho một email trong /admin. */
export async function setBetaLawyerEnabled(email: string, enabled: boolean) {
  const normalized = email.trim().toLowerCase();
  const db = getDb();
  const [row] = await db
    .update(betaAllowlist)
    .set({ lawyerBetaEnabled: Boolean(enabled) })
    .where(eq(betaAllowlist.email, normalized))
    .returning();
  invalidateBetaCache(normalized);
  if (!row) return null;
  return {
    email: row.email,
    note: row.note,
    added_by: row.addedBy,
    doctor_beta_enabled: row.doctorBetaEnabled,
    lawyer_beta_enabled: row.lawyerBetaEnabled,
    lawyer_mcp_enabled: row.lawyerMcpEnabled,
    created_at: row.createdAt.toISOString(),
  };
}

/** P1.7b bước 5: bật/tắt cờ MCP cho buổi luật sư của một email trong /admin. */
export async function setBetaLawyerMcpEnabled(email: string, enabled: boolean) {
  const normalized = email.trim().toLowerCase();
  const db = getDb();
  const [row] = await db
    .update(betaAllowlist)
    .set({ lawyerMcpEnabled: Boolean(enabled) })
    .where(eq(betaAllowlist.email, normalized))
    .returning();
  invalidateBetaCache(normalized);
  if (!row) return null;
  return {
    email: row.email,
    note: row.note,
    added_by: row.addedBy,
    doctor_beta_enabled: row.doctorBetaEnabled,
    lawyer_beta_enabled: row.lawyerBetaEnabled,
    lawyer_mcp_enabled: row.lawyerMcpEnabled,
    created_at: row.createdAt.toISOString(),
  };
}

/** P3-01 Gói KTS: bật/tắt chế độ "Buổi khách hàng của studio" cho một email trong /admin. */
export async function setBetaKtsEnabled(email: string, enabled: boolean) {
  const normalized = email.trim().toLowerCase();
  const db = getDb();
  const [row] = await db
    .update(betaAllowlist)
    .set({ ktsBetaEnabled: Boolean(enabled) })
    .where(eq(betaAllowlist.email, normalized))
    .returning();
  invalidateBetaCache(normalized);
  if (!row) return null;
  return {
    email: row.email,
    note: row.note,
    added_by: row.addedBy,
    doctor_beta_enabled: row.doctorBetaEnabled,
    lawyer_beta_enabled: row.lawyerBetaEnabled,
    lawyer_mcp_enabled: row.lawyerMcpEnabled,
    kts_beta_enabled: row.ktsBetaEnabled,
    created_at: row.createdAt.toISOString(),
  };
}

/** P2-01 Gói sinh viên: bật/tắt chế độ "Buổi học" cho một email trong /admin. */
export async function setBetaStudentEnabled(email: string, enabled: boolean) {
  const normalized = email.trim().toLowerCase();
  const db = getDb();
  const [row] = await db
    .update(betaAllowlist)
    .set({ studentBetaEnabled: Boolean(enabled) })
    .where(eq(betaAllowlist.email, normalized))
    .returning();
  invalidateBetaCache(normalized);
  if (!row) return null;
  return {
    email: row.email,
    note: row.note,
    added_by: row.addedBy,
    doctor_beta_enabled: row.doctorBetaEnabled,
    lawyer_beta_enabled: row.lawyerBetaEnabled,
    lawyer_mcp_enabled: row.lawyerMcpEnabled,
    kts_beta_enabled: row.ktsBetaEnabled,
    student_beta_enabled: row.studentBetaEnabled,
    created_at: row.createdAt.toISOString(),
  };
}

export async function removeBetaAllowlistEmail(email: string): Promise<boolean> {
  const normalized = email.trim().toLowerCase();
  const db = getDb();
  const deleted = await db
    .delete(betaAllowlist)
    .where(eq(betaAllowlist.email, normalized))
    .returning({ email: betaAllowlist.email });
  invalidateBetaCache(normalized);
  return deleted.length > 0;
}

/* ---------- Góp ý người dùng (feedback) ---------- */

export async function createUserFeedback(input: {
  userId?: string | null;
  email?: string | null;
  category: string;
  message: string;
  pagePath?: string | null;
  locale?: string;
}) {
  const db = getDb();
  const [row] = await db
    .insert(feedback)
    .values({
      userId: input.userId ?? null,
      email: input.email?.trim().toLowerCase() ?? null,
      category: input.category.slice(0, 40),
      message: input.message.trim().slice(0, 2000),
      pagePath: input.pagePath?.slice(0, 200) ?? null,
      locale: (input.locale ?? "vi").slice(0, 10),
    })
    .returning();
  return {
    id: row.id,
    category: row.category,
    message: row.message,
    created_at: row.createdAt.toISOString(),
  };
}

export async function listUserFeedback(limit = 50) {
  const db = getDb();
  const rows = await db
    .select()
    .from(feedback)
    .orderBy(desc(feedback.createdAt))
    .limit(Math.min(Math.max(limit, 1), 200));
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    category: r.category,
    message: r.message,
    page_path: r.pagePath,
    locale: r.locale,
    created_at: r.createdAt.toISOString(),
  }));
}

/* ---------- Nhật ký lỗi ứng dụng (app_errors) ---------- */

export async function recordAppError(input: {
  source: "client" | "server";
  code: string;
  message: string;
  route?: string | null;
  userId?: string | null;
  meta?: Record<string, unknown>;
}) {
  if (!isDatabaseConfigured()) return null;
  const db = getDb();
  const [row] = await db
    .insert(appErrors)
    .values({
      source: input.source,
      code: input.code.slice(0, 80),
      message: input.message.slice(0, 500),
      route: input.route?.slice(0, 200) ?? null,
      userId: input.userId ?? null,
      meta: input.meta ?? {},
    })
    .returning();
  return {
    id: row.id,
    source: row.source,
    code: row.code,
    created_at: row.createdAt.toISOString(),
  };
}

export async function listAppErrors(limit = 100) {
  const db = getDb();
  const rows = await db
    .select()
    .from(appErrors)
    .orderBy(desc(appErrors.createdAt))
    .limit(Math.min(Math.max(limit, 1), 200));
  return rows.map((r) => ({
    id: r.id,
    source: r.source,
    code: r.code,
    message: r.message,
    route: r.route,
    created_at: r.createdAt.toISOString(),
  }));
}

/** Dọn bản ghi lỗi cũ hơn `days` ngày (mặc định 30 ngày, gọi trong cron hằng ngày). */
export async function pruneOldAppErrors(days = 30): Promise<number> {
  if (!isDatabaseConfigured()) return 0;
  const cutoff = new Date(Date.now() - days * 86_400_000);
  const db = getDb();
  const deleted = await db
    .delete(appErrors)
    .where(lt(appErrors.createdAt, cutoff))
    .returning({ id: appErrors.id });
  return deleted.length;
}

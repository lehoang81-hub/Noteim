/**
 * Hạn mức phút theo tháng (P0-01) — tính từ bảng `sessions` theo tháng lịch
 * múi giờ `Asia/Ho_Chi_Minh` (không dùng `usage_counters`).
 *
 * Đặt chỗ (reservation):
 * - Trước khi chạy ASR (hoặc nhận file xử lý), gọi `reserveMonthlyQuota` trong
 *   một giao dịch khóa hàng `users` (`SELECT ... FOR UPDATE`) để hai request
 *   đồng thời của cùng người dùng không vượt trần.
 * - Nếu vượt: ghi `audit_log` (`quota_exceeded`) và ném ApiError 429
 *   `MONTHLY_QUOTA_EXCEEDED` kèm `{ usedMinutes, limitMinutes, resetAt }`.
 * - Nếu ASR thất bại: `markFailed` trả `quota_reserved_sec = 0` và `status = 'failed'`,
 *   buổi thất bại không tính phút vào tổng tháng.
 */
import { and, eq, isNull, ne, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { withReadRetry } from "@/lib/db/with-retry";
import { sessions } from "@/lib/db/schema";

import { recordAuditLog } from "./audit";
import { ApiError } from "./context";

export type PlanKey = "free" | "pro";

export type PlanLimits = {
  /** Tổng phút xử lý AI trong một tháng lịch (Asia/Ho_Chi_Minh). */
  monthlyMinutes: number;
  /** Trần phút hiển thị cho một buổi ghi. */
  maxSessionMinutes: number;
  /** Trần cứng phía máy chủ cho một file/buổi (R2 + ASR). */
  hardSessionMinuteCap: number;
  /** Số ngày lưu băng âm thanh trên R2. */
  audioExpiryDays: number;
  /** Số câu Hỏi AI mỗi buổi (null = không giới hạn). */
  chatQuestionsPerSession: number | null;
  /** Số lần tóm tắt lại mỗi buổi (null = không giới hạn). */
  resummarizePerSession: number | null;
  /** Số lần tạo sơ đồ tư duy mới mỗi buổi (P0-05; cache hit không trừ lượt; null = không giới hạn). */
  mindmapPerSession: number | null;
  /** Số lần tạo đầu ra có cấu trúc mới mỗi buổi (P1.2; cache hit không trừ lượt; null = không giới hạn). */
  outputsPerSession: number | null;
  /** Số lần gọi phân tích ý định mới mỗi buổi (P1.3; cache hit không trừ lượt; null = không giới hạn). */
  intentsPerSession: number | null;
  /** Số câu Hỏi AI mỗi thư mục trong 24 giờ (P1.9 A1; 0 = khóa tính năng). */
  folderChatPerDay: number;
  /** Trần Hỏi AI thư mục mỗi giờ cho mỗi người dùng (P1.9 A1; 0 = khóa tính năng). */
  folderChatPerHourPerUser: number;
  /** Trần lượt gọi MCP mỗi giờ theo người dùng (P1.12; không dùng hạn mức AI). */
  mcpRequestsPerHour: number;
  /** Trần đợt ngắn lượt gọi MCP mỗi phút theo token (P1.12). */
  mcpRequestsPerMinute: number;
};

/** Nguồn sự thật duy nhất cho hạn mức theo gói (không hard-code rải rác). */
export const PLAN_LIMITS: Record<PlanKey, PlanLimits> = {
  free: {
    monthlyMinutes: 180,
    maxSessionMinutes: 45,
    hardSessionMinuteCap: 90,
    audioExpiryDays: 90,
    chatQuestionsPerSession: 10,
    resummarizePerSession: 3,
    mindmapPerSession: 3,
    outputsPerSession: 3,
    intentsPerSession: 3,
    folderChatPerDay: 0,
    folderChatPerHourPerUser: 0,
    mcpRequestsPerHour: 60,
    mcpRequestsPerMinute: 20,
  },
  pro: {
    monthlyMinutes: 1200,
    maxSessionMinutes: 240,
    hardSessionMinuteCap: 480,
    audioExpiryDays: 365,
    chatQuestionsPerSession: null,
    resummarizePerSession: null,
    mindmapPerSession: null,
    outputsPerSession: null,
    intentsPerSession: null,
    folderChatPerDay: 30,
    folderChatPerHourPerUser: 20,
    mcpRequestsPerHour: 300,
    mcpRequestsPerMinute: 20,
  },
};

export function planLimitsFor(plan: string | null | undefined): PlanLimits {
  return plan === "pro" ? PLAN_LIMITS.pro : PLAN_LIMITS.free;
}

export type MonthWindow = {
  /** 00:00:00 ngày 1 tháng hiện tại theo giờ VN (+07:00). */
  start: Date;
  /** 23:59:59 ngày cuối tháng hiện tại theo giờ VN (+07:00). */
  end: Date;
  /** 00:00:00 ngày 1 tháng kế tiếp theo giờ VN (+07:00) — thời điểm đặt lại. */
  nextMonthStart: Date;
  /** ISO string thời điểm đặt lại hạn mức (00:00:00 ngày 1 tháng sau, giờ VN). */
  resetAt: string;
  /** Khóa tháng YYYY-MM theo giờ VN. */
  monthKey: string;
};

const vnYearMonthFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
});

/** Khung thời gian tháng lịch theo múi giờ Asia/Ho_Chi_Minh (UTC+7, không DST). */
export function vnMonthWindow(now: Date = new Date()): MonthWindow {
  const monthKey = vnYearMonthFmt.format(now); // "YYYY-MM"
  const [yStr, mStr] = monthKey.split("-");
  const year = Number(yStr);
  const month = Number(mStr); // 1..12
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const pad = (n: number) => String(n).padStart(2, "0");

  const start = new Date(`${year}-${pad(month)}-01T00:00:00+07:00`);
  const nextMonthStart = new Date(`${nextYear}-${pad(nextMonth)}-01T00:00:00+07:00`);
  const end = new Date(nextMonthStart.getTime() - 1000);
  return {
    start,
    end,
    nextMonthStart,
    resetAt: nextMonthStart.toISOString(),
    monthKey,
  };
}

export function roundMinutes(seconds: number): number {
  return Math.round((Math.max(0, seconds) / 60) * 10) / 10;
}

type QueryableDb = Pick<ReturnType<typeof getDb>, "select">;

/**
 * Tổng số giây đã dùng hoặc đang đặt chỗ trong tháng lịch hiện tại (VN).
 * - Loại buổi đã xóa mềm (`deleted_at IS NOT NULL`) và buổi mẫu (`is_sample = true`).
 * - Buổi ASR thất bại (`status = 'failed'` hoặc `asr_stage = 'failed'`) tính 0 giây
 *   (trả lại phần đã đặt chỗ).
 * - Buổi đang xử lý / đã xong tính `GREATEST(duration_sec, quota_reserved_sec)`.
 *
 * QUAN TRỌNG (sửa theo dõi fix/db-treo): query phải chạy trên ĐÚNG `db` nhận
 * vào. Khi gọi trong transaction (reserveMonthlyQuota truyền `tx`) thì KHÔNG
 * được bọc withReadRetry — với-read-retry mặc định chạy trên POOL và thử lại
 * trên KẾT NỐI KHÁC nếu hết hạn: pool chỉ có vài kết nối đang bị transaction
 * giữ → query chờ kết nối của chính transaction nó → kẹt chéo 10 giây →
 * resetPool giết cả kết nối đang mở transaction (đã tái hiện được trên e2e
 * và là một nhánh nguyên nhân "treo" sau PR #129). Đọc ngoài transaction
 * (endpoint hạn mức) vẫn giữ hạn chờ + thử lại như #129.
 */
export async function computeMonthlyUsedSeconds(
  db: QueryableDb,
  userId: string,
  now: Date = new Date(),
  excludeSessionId?: string,
  opts?: { inTransaction?: boolean },
): Promise<number> {
  const win = vnMonthWindow(now);
  // P1.0 #1: tính theo thời điểm bắt đầu xử lý (processing_started_at),
  // dự phòng created_at cho buổi cũ trước migration 0008.
  const effectiveAt = sql`coalesce(${sessions.processingStartedAt}, ${sessions.createdAt})`;
  const conds = [
    eq(sessions.userId, userId),
    isNull(sessions.deletedAt),
    eq(sessions.isSample, false),
    sql`${effectiveAt} >= ${win.start.toISOString()}::timestamptz`,
    sql`${effectiveAt} < ${win.nextMonthStart.toISOString()}::timestamptz`,
  ];
  if (excludeSessionId) {
    conds.push(ne(sessions.id, excludeSessionId));
  }
  const run = (d: QueryableDb) =>
    d
      .select({
        totalSec: sql<number>`coalesce(sum(case when ${sessions.status} = 'failed' or ${sessions.asrStage} = 'failed' then 0 else greatest(${sessions.durationSec}, ${sessions.quotaReservedSec}) end), 0)::int`,
      })
      .from(sessions)
      .where(and(...conds));
  const [row] = opts?.inTransaction ? await run(db) : await withReadRetry(run, { label: "quota.used" });
  return Number(row?.totalSec ?? 0);
}

export type MonthlyQuotaReservation = {
  usedMinutes: number;
  limitMinutes: number;
  resetAt: string;
};

/**
 * Đặt chỗ hạn mức tháng trước khi chạy ASR.
 *
 * Khóa hàng `noteim.users` của người dùng (`FOR UPDATE`) trong một giao dịch
 * Postgres để hai request đồng thời không vượt trần. Nếu vượt hạn mức:
 * - Đặt `quota_reserved_sec = 0` cho buổi hiện tại
 * - Ghi `audit_log` (`quota_exceeded`)
 * - Ném `ApiError(429, "MONTHLY_QUOTA_EXCEEDED", ...)` kèm `{ usedMinutes, limitMinutes, resetAt }`
 */
export async function reserveMonthlyQuota(opts: {
  userId: string;
  sessionId: string;
  requestedSec: number;
  workspaceId?: string | null;
  now?: Date;
}): Promise<MonthlyQuotaReservation> {
  const db = getDb();
  const at = opts.now ?? new Date();
  const win = vnMonthWindow(at);
  const requestedSec = Math.max(0, Math.round(opts.requestedSec));

  type Outcome =
    | { ok: true; usedMinutes: number; limitMinutes: number; resetAt: string }
    | { ok: false; usedMinutes: number; limitMinutes: number; resetAt: string };

  const outcome: Outcome = await db.transaction(async (tx) => {
    // Khóa hàng người dùng để tuần tự hóa đặt chỗ khi có nhiều request đồng thời
    const lockRes = await tx.execute(
      sql`select plan from "noteim"."users" where id = ${opts.userId}::uuid for update`,
    );
    const planRaw = (lockRes as unknown as Array<{ plan?: string }>)[0]?.plan ?? "free";
    const limits = planLimitsFor(planRaw);
    const limitSec = limits.monthlyMinutes * 60;

    const usedOtherSec = await computeMonthlyUsedSeconds(tx, opts.userId, at, opts.sessionId, {
      inTransaction: true,
    });
    if (usedOtherSec + requestedSec > limitSec) {
      await tx
        .update(sessions)
        .set({ quotaReservedSec: 0 })
        .where(eq(sessions.id, opts.sessionId));
      return {
        ok: false,
        usedMinutes: roundMinutes(usedOtherSec),
        limitMinutes: limits.monthlyMinutes,
        resetAt: win.resetAt,
      };
    }

    await tx
      .update(sessions)
      .set({ quotaReservedSec: requestedSec, processingStartedAt: at })
      .where(eq(sessions.id, opts.sessionId));

    return {
      ok: true,
      usedMinutes: roundMinutes(usedOtherSec + requestedSec),
      limitMinutes: limits.monthlyMinutes,
      resetAt: win.resetAt,
    };
  });

  if (!outcome.ok) {
    await recordAuditLog({
      workspaceId: opts.workspaceId ?? null,
      actorUserId: opts.userId,
      action: "quota_exceeded",
      targetType: "quota",
      targetId: opts.sessionId,
      meta: {
        used_minutes: outcome.usedMinutes,
        limit_minutes: outcome.limitMinutes,
        requested_minutes: roundMinutes(requestedSec),
        reset_at: outcome.resetAt,
      },
    });
    throw new ApiError(
      429,
      "MONTHLY_QUOTA_EXCEEDED",
      "Bạn đã dùng hết hạn mức phút tháng này",
      {
        usedMinutes: outcome.usedMinutes,
        limitMinutes: outcome.limitMinutes,
        resetAt: outcome.resetAt,
      },
    );
  }

  return {
    usedMinutes: outcome.usedMinutes,
    limitMinutes: outcome.limitMinutes,
    resetAt: outcome.resetAt,
  };
}

/** Trả lại phần đã đặt chỗ khi ASR thất bại. */
export async function releaseMonthlyQuotaReservation(sessionId: string): Promise<void> {
  const db = getDb();
  await db.update(sessions).set({ quotaReservedSec: 0 }).where(eq(sessions.id, sessionId));
}

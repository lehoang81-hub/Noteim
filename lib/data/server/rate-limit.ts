/**
 * Giới hạn tốc độ chung, lưu DB (bảng share_rate_limits) — dùng cho đường ghi mở cho người ẩn danh
 * (góp ý, báo lỗi). Tăng NGUYÊN TỬ trong một câu SQL nên request song song không né được.
 * Mỗi lần gọi tính 1 lượt; vượt `max` trong `windowMs` → bị từ chối.
 */
import { sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { shareRateLimits } from "@/lib/db/schema";

export async function hitRateLimit(key: string, max: number, windowMs: number): Promise<boolean> {
  const db = getDb();
  const now = new Date();
  const nowIso = now.toISOString();
  const edge = new Date(now.getTime() - windowMs).toISOString();
  const [row] = await db
    .insert(shareRateLimits)
    .values({ key, attempts: 1, windowStart: now, blockedUntil: null, updatedAt: now })
    .onConflictDoUpdate({
      target: shareRateLimits.key,
      set: {
        attempts: sql`CASE WHEN ${shareRateLimits.windowStart} <= ${edge}::timestamptz THEN 1 ELSE ${shareRateLimits.attempts} + 1 END`,
        windowStart: sql`CASE WHEN ${shareRateLimits.windowStart} <= ${edge}::timestamptz THEN ${nowIso}::timestamptz ELSE ${shareRateLimits.windowStart} END`,
        updatedAt: now,
      },
    })
    .returning({ attempts: shareRateLimits.attempts });
  return (row?.attempts ?? 1) <= max;
}

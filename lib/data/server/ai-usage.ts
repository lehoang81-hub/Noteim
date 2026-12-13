/**
 * Theo dõi chi phí AI theo ngày & cảnh báo vượt ngưỡng cho /admin (P1 Phase 1.0 #9 / M7).
 *
 * - Ghi nhận sự kiện dùng Gemini (token vào/ra) và Soniox (giây âm thanh) vào `noteim.ai_usage_events`.
 * - Không lưu nội dung văn bản hay thông tin cá nhân — chỉ lưu số token, số giây và ước tính USD.
 * - Tổng hợp theo ngày giờ Việt Nam (UTC+7) cùng số lỗi từ `noteim.app_errors`.
 * - Ngưỡng cảnh báo đọc từ biến môi trường, mặc định thấp so với trần tổng 5 USD:
 *   - ADMIN_DAILY_COST_WARN_USD (mặc định 0.50 USD/ngày)
 *   - ADMIN_MONTHLY_COST_WARN_USD (mặc định 3.50 USD/30 ngày)
 *   - ADMIN_DAILY_ERROR_WARN_COUNT (mặc định 10 lỗi/ngày)
 */
import { sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { aiUsageEvents, appErrors } from "@/lib/db/schema";

const GEMINI_INPUT_USD_PER_M = 0.1;
const GEMINI_OUTPUT_USD_PER_M = 0.4;
const SONIOX_USD_PER_HOUR = 0.106;

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

function geminiRatesForModel(model?: string | null): { inPerM: number; outPerM: number } {
  const m = (model ?? "").toLowerCase();
  if (!m || m.includes("lite")) {
    return { inPerM: GEMINI_INPUT_USD_PER_M, outPerM: GEMINI_OUTPUT_USD_PER_M };
  }
  if (m.includes("pro")) {
    return { inPerM: 1.25, outPerM: 10.0 };
  }
  if (m.includes("flash")) {
    return { inPerM: 0.3, outPerM: 2.5 };
  }
  return { inPerM: GEMINI_INPUT_USD_PER_M, outPerM: GEMINI_OUTPUT_USD_PER_M };
}

export function estimateAiCostUsd(input: {
  provider: "gemini" | "soniox";
  model?: string | null;
  inputTokens?: number;
  outputTokens?: number;
  audioSec?: number;
}): number {
  if (input.provider === "gemini") {
    const inTok = Math.max(0, Number(input.inputTokens ?? 0));
    const outTok = Math.max(0, Number(input.outputTokens ?? 0));
    const rates = geminiRatesForModel(input.model);
    return (inTok / 1_000_000) * rates.inPerM + (outTok / 1_000_000) * rates.outPerM;
  }
  const sec = Math.max(0, Number(input.audioSec ?? 0));
  return (sec / 3600) * SONIOX_USD_PER_HOUR;
}

/** Ghi một dòng sử dụng AI vào bảng `noteim.ai_usage_events` (không làm lỗi luồng chính). */
export async function recordAiUsageEvent(input: {
  provider: "gemini" | "soniox";
  operation: string;
  model?: string | null;
  userId?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  audioSec?: number | null;
}): Promise<void> {
  try {
    const db = getDb();
    const inputTokens = Math.max(0, Math.round(Number(input.inputTokens ?? 0)));
    const outputTokens = Math.max(0, Math.round(Number(input.outputTokens ?? 0)));
    const audioSec = Math.max(0, Math.round(Number(input.audioSec ?? 0)));
    const estimatedCostUsd = estimateAiCostUsd({
      provider: input.provider,
      model: input.model,
      inputTokens,
      outputTokens,
      audioSec,
    });
    await db.insert(aiUsageEvents).values({
      userId: input.userId ?? null,
      provider: input.provider,
      operation: input.operation.slice(0, 48),
      model: input.model ? input.model.slice(0, 80) : null,
      inputTokens,
      outputTokens,
      audioSec,
      estimatedCostUsd,
    });
  } catch (err) {
    console.warn("[ai-usage] ghi thất bại:", err instanceof Error ? err.message.slice(0, 120) : "unknown");
  }
}

function parsePositiveNumber(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function getAdminAlertThresholds(): {
  daily_cost_warn_usd: number;
  monthly_cost_warn_usd: number;
  daily_error_warn_count: number;
} {
  return {
    daily_cost_warn_usd: parsePositiveNumber(process.env.ADMIN_DAILY_COST_WARN_USD, 0.5),
    monthly_cost_warn_usd: parsePositiveNumber(process.env.ADMIN_MONTHLY_COST_WARN_USD, 3.5),
    daily_error_warn_count: Math.round(parsePositiveNumber(process.env.ADMIN_DAILY_ERROR_WARN_COUNT, 10)),
  };
}

function vnDateKey(d: Date): string {
  const shifted = new Date(d.getTime() + VN_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const day = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export type DailyMetricRow = {
  date: string;
  gemini_input_tokens: number;
  gemini_output_tokens: number;
  soniox_minutes: number;
  estimated_cost_usd: number;
  error_count: number;
};

export type AdminAlert = {
  kind: "daily_cost" | "monthly_cost" | "daily_errors";
  value: number;
  threshold: number;
};

export type AdminMetricsResult = {
  thresholds: {
    daily_cost_warn_usd: number;
    monthly_cost_warn_usd: number;
    daily_error_warn_count: number;
  };
  today: DailyMetricRow;
  month_total_usd: number;
  alerts: AdminAlert[];
  days: DailyMetricRow[];
};

export async function getAdminCostAndErrorMetrics(days = 14, now = new Date()): Promise<AdminMetricsResult> {
  const db = getDb();
  const clampedDays = Math.min(30, Math.max(1, Math.round(days)));
  const lookbackDays = 30;
  const since = new Date(now.getTime() - lookbackDays * 24 * 60 * 60 * 1000);

  const sinceIso = since.toISOString();
  const usageRows = await db
    .select({
      provider: aiUsageEvents.provider,
      inputTokens: aiUsageEvents.inputTokens,
      outputTokens: aiUsageEvents.outputTokens,
      audioSec: aiUsageEvents.audioSec,
      estimatedCostUsd: aiUsageEvents.estimatedCostUsd,
      createdAt: aiUsageEvents.createdAt,
    })
    .from(aiUsageEvents)
    .where(sql`${aiUsageEvents.createdAt} >= ${sinceIso}::timestamptz`);

  const errorRows = await db
    .select({
      createdAt: appErrors.createdAt,
    })
    .from(appErrors)
    .where(sql`${appErrors.createdAt} >= ${sinceIso}::timestamptz`);

  const byDay = new Map<
    string,
    {
      geminiInput: number;
      geminiOutput: number;
      sonioxSec: number;
      costUsd: number;
      errors: number;
    }
  >();

  const ensureDay = (key: string) => {
    let bucket = byDay.get(key);
    if (!bucket) {
      bucket = { geminiInput: 0, geminiOutput: 0, sonioxSec: 0, costUsd: 0, errors: 0 };
      byDay.set(key, bucket);
    }
    return bucket;
  };

  let monthTotalUsd = 0;
  for (const row of usageRows) {
    const key = vnDateKey(row.createdAt);
    const bucket = ensureDay(key);
    if (row.provider === "gemini") {
      bucket.geminiInput += row.inputTokens;
      bucket.geminiOutput += row.outputTokens;
    } else if (row.provider === "soniox") {
      bucket.sonioxSec += row.audioSec;
    }
    const cost = Number(row.estimatedCostUsd || 0);
    bucket.costUsd += cost;
    monthTotalUsd += cost;
  }

  for (const err of errorRows) {
    const key = vnDateKey(err.createdAt);
    ensureDay(key).errors += 1;
  }

  const dayList: DailyMetricRow[] = [];
  for (let i = 0; i < clampedDays; i++) {
    const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
    const key = vnDateKey(d);
    const bucket = byDay.get(key);
    dayList.push({
      date: key,
      gemini_input_tokens: bucket?.geminiInput ?? 0,
      gemini_output_tokens: bucket?.geminiOutput ?? 0,
      soniox_minutes: Number(((bucket?.sonioxSec ?? 0) / 60).toFixed(2)),
      estimated_cost_usd: Number((bucket?.costUsd ?? 0).toFixed(4)),
      error_count: bucket?.errors ?? 0,
    });
  }

  const today = dayList[0];
  const roundedMonthUsd = Number(monthTotalUsd.toFixed(4));
  const thresholds = getAdminAlertThresholds();

  const alerts: AdminAlert[] = [];
  if (today.estimated_cost_usd >= thresholds.daily_cost_warn_usd) {
    alerts.push({
      kind: "daily_cost",
      value: today.estimated_cost_usd,
      threshold: thresholds.daily_cost_warn_usd,
    });
  }
  if (roundedMonthUsd >= thresholds.monthly_cost_warn_usd) {
    alerts.push({
      kind: "monthly_cost",
      value: roundedMonthUsd,
      threshold: thresholds.monthly_cost_warn_usd,
    });
  }
  if (today.error_count >= thresholds.daily_error_warn_count) {
    alerts.push({
      kind: "daily_errors",
      value: today.error_count,
      threshold: thresholds.daily_error_warn_count,
    });
  }

  return {
    thresholds,
    today,
    month_total_usd: roundedMonthUsd,
    alerts,
    days: dayList,
  };
}

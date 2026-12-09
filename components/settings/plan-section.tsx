"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Banner } from "@/components/ui/feedback";
import { shortDate } from "@/lib/format";
import { data, useData, useIsRemoteSession } from "@/lib/data";

/*
 * Gói dịch vụ (M4-03 + P0-01): gói hiện tại, hạn mức phút tháng (thanh tiến độ
 * + cảnh báo ở 80% và 100%), ngày đặt lại theo tháng lịch giờ VN.
 */

export function PlanSection() {
  const t = useTranslations("settings");
  const locale = useLocale();
  const isRemote = useIsRemoteSession();
  const me = useData(() => data.account.me(), []);
  const quota = useData(() => data.account.quota(), []);

  if (quota.initialLoading || me.initialLoading) {
    return (
      <div className="flex flex-col gap-4" aria-busy={true}>
        <div className="h-5 w-48 rounded-pill bg-surface-2 animate-pulse motion-reduce:animate-none" />
        <div className="h-2.5 w-full rounded-pill bg-surface-2 animate-pulse motion-reduce:animate-none" />
      </div>
    );
  }

  if (quota.error && !quota.data) {
    return (
      <div className="rounded-block border border-line bg-surface-2 p-4" role="alert">
        <p className="text-small text-ink-2">{t("planLoadError")}</p>
        <Button variant="secondary" className="mt-3 h-9" onClick={quota.reload}>
          {t("retry")}
        </Button>
      </div>
    );
  }

  const q = quota.data;
  const used = q ? q.minutes_used : 0;
  const limit = q ? q.minutes_limit : 1;
  const percent = Math.min(100, Math.round((used / limit) * 100));
  const plan = me.data?.plan ?? "free";
  const resetDate = q ? shortDate(new Date(Date.parse(q.period_end) + 86400_000), locale) : "";

  const barTone =
    percent >= 100
      ? "bg-tag-risk"
      : percent >= 80
        ? "bg-tag-pending"
        : "bg-sen";

  return (
    <div className="flex flex-col gap-6">
      <p className="text-body text-ink">
        {plan === "pro" ? t("planCurrentPro") : t("planCurrentFree")}
      </p>

      <div>
        <div className="flex items-baseline justify-between">
          <h2 className="text-small font-semibold text-ink-2">{t("planQuota")}</h2>
          <span className="text-small tabular-nums text-ink">
            {used} / {limit} {t("planMinutes")}
          </span>
        </div>
        <div
          className="mt-2 h-2.5 rounded-pill bg-surface-2"
          role="progressbar"
          aria-valuenow={Math.round(used)}
          aria-valuemin={0}
          aria-valuemax={limit}
          aria-label={`${used}/${limit}`}
        >
          <div
            className={`h-2.5 rounded-pill ${barTone}`}
            style={{ width: `${Math.max(2, percent)}%` }}
          />
        </div>
        {q ? (
          <p className="mt-2 text-caption text-ink-3">
            {t("planReset", { date: shortDate(q.period_end, locale) })}
          </p>
        ) : null}
      </div>

      {percent >= 100 ? (
        <Banner kind="quota">{t("planWarn100", { date: resetDate })}</Banner>
      ) : percent >= 80 ? (
        <Banner kind="quota">{t("planWarn80", { percent, date: resetDate })}</Banner>
      ) : null}

      {plan === "free" && !isRemote ? (
        <Link
          href="/upgrade"
          className="inline-flex h-11 items-center justify-center rounded-control bg-sen px-4 text-small font-semibold text-on-sen hover:bg-sen/90 sm:self-start"
        >
          {t("planSeePro")}
        </Link>
      ) : null}
    </div>
  );
}

"use client";

import { PencilRuler, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";

/*
 * Trang giới thiệu ngắn của Gói KTS (P3-01 bước 5, khuôn legal-intro-screen):
 * "Noteim giúp gì cho studio kiến trúc / không làm gì". Nội dung tĩnh vi/en/ko,
 * mở từ Cài đặt > Gói KTS.
 */
const HELPS = ["needsProfile", "quotesReplay", "conflicts", "ktsTerms", "neutralTitle", "clientConsent"] as const;
const NOT_DOES = ["notArchitect", "noLegalCheck", "noDecision", "noShareRecording", "notSentElsewhere", "noChangeLedger"] as const;

export function KtsIntroScreen() {
  const t = useTranslations("ktsIntro");
  const ts = useTranslations("settings");
  return (
    <div className="mx-auto w-full max-w-3xl">
      <div className="px-page pt-2 lg:px-8">
        <Link href="/settings" className="inline-flex min-h-11 items-center text-small font-medium text-ink-2 underline underline-offset-2 hover:text-ink">
          {ts("backToList")}
        </Link>
        <h1 className="mt-2 font-display text-h1 font-semibold text-ink lg:mt-0" data-testid="kts-intro-title">
          {t("title")}
        </h1>
        <p className="mt-1 text-small text-ink-2">{t("subtitle")}</p>
      </div>
      <div className="px-page pb-40 pt-4 lg:px-8 lg:pt-6">
        <section className="max-w-[60ch] rounded-block border border-line bg-surface p-4" data-testid="kts-intro-helps">
          <h2 className="flex items-center gap-2 text-body font-semibold text-ink">
            <PencilRuler aria-hidden={true} className="size-4 text-sen" strokeWidth={1.75} />
            {t("helpsTitle")}
          </h2>
          <ul className="mt-2 flex flex-col gap-2">
            {HELPS.map((key) => (
              <li key={key} className="text-body text-ink-2">
                {t(`help_${key}`)}
              </li>
            ))}
          </ul>
        </section>
        <section className="mt-4 max-w-[60ch] rounded-block border border-line bg-surface p-4" data-testid="kts-intro-not-does">
          <h2 className="flex items-center gap-2 text-body font-semibold text-ink">
            <ShieldCheck aria-hidden={true} className="size-4 text-sen" strokeWidth={1.75} />
            {t("notDoesTitle")}
          </h2>
          <ul className="mt-2 flex flex-col gap-2">
            {NOT_DOES.map((key) => (
              <li key={key} className="text-body text-ink-2">
                {t(`not_${key}`)}
              </li>
            ))}
          </ul>
        </section>
        <p className="mt-4 max-w-[60ch] text-caption text-ink-3" data-testid="kts-intro-legal-note">
          {t("legalReviewNote")}
        </p>
      </div>
    </div>
  );
}

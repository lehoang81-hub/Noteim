"use client";

import { PlayCircle, Plus, Scale, ShieldCheck, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Banner, EmptyState, SkeletonParagraph } from "@/components/ui/feedback";
import { Switch, TextField } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import { data, useData } from "@/lib/data";
import {
  DEFAULT_LAWYER_PREFS,
  MAX_CUSTOM_LEGAL_TERMS,
  MAX_CUSTOM_TERM_LENGTH,
  normalizeLawyerPrefs,
  sanitizeCustomLegalTerm,
  type LawyerPrefs,
} from "@/lib/lawyer/types";

const RETENTION_OPTIONS = [1, 7, 14, 30] as const;
const DEMO_SCENARIOS = ["lease", "company", "inheritance"] as const;

export function LawyerSection() {
  const t = useTranslations("lawyer");
  const ts = useTranslations("settings");
  const toast = useToast();
  const router = useRouter();
  const me = useData(() => data.account.me(), []);

  const [saving, setSaving] = useState(false);
  const [openingDemo, setOpeningDemo] = useState<(typeof DEMO_SCENARIOS)[number] | null>(null);
  const [termInput, setTermInput] = useState("");
  const [lawyerNameDraft, setLawyerNameDraft] = useState<string | null>(null);
  // Bản lưu lạc quan: các thao tác liên tiếp phải dựa trên giá trị vừa lưu, không phải bản cũ chưa tải lại
  const [optimisticState, setOptimistic] = useState<{ base: string; value: LawyerPrefs } | null>(null);
  const serverPrefs = me.data?.lawyer_prefs;
  const serverKey = JSON.stringify(serverPrefs ?? null);
  const optimistic = optimisticState && optimisticState.base === serverKey ? optimisticState.value : null;

  if (me.initialLoading) {
    return (
      <div aria-busy={true}>
        <SkeletonParagraph lines={4} />
      </div>
    );
  }

  if (!me.data) {
    return <Banner kind="expiring">{ts("saveError")}</Banner>;
  }

  if (me.data.lawyer_beta_eligible !== true) {
    return (
      <EmptyState
        drawing={<Scale aria-hidden={true} className="size-10 text-ink-3" strokeWidth={1.5} />}
        message={`${t("betaUnavailableTitle")}. ${t("betaUnavailableBody")}`}
      />
    );
  }

  const prefs: LawyerPrefs =
    optimistic ??
    (me.data.lawyer_prefs
      ? normalizeLawyerPrefs(me.data.lawyer_prefs)
      : { ...DEFAULT_LAWYER_PREFS, custom_terms: [] });

  const effectiveLawyerName =
    lawyerNameDraft !== null ? lawyerNameDraft : (prefs.lawyer_display_name ?? "");

  async function savePrefs(next: LawyerPrefs, successMsg?: string) {
    setSaving(true);
    setOptimistic({ base: serverKey, value: next });
    try {
      await data.account.updateMe({ lawyer_prefs: next });
      toast.show({ tone: "success", message: successMsg ?? t("savedToast") });
    } catch {
      setOptimistic(null);
      toast.show({ tone: "error", message: ts("saveError") });
    } finally {
      setSaving(false);
    }
  }

  async function handleOpenDemo(scenario: (typeof DEMO_SCENARIOS)[number]) {
    if (openingDemo) return;
    setOpeningDemo(scenario);
    try {
      const res = await fetch("/api/data/samples", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lawyer_demo: scenario }),
      });
      if (!res.ok) throw new Error("demo_failed");
      const json = (await res.json()) as { id?: string };
      if (!json.id) throw new Error("demo_failed");
      router.push(`/s/${encodeURIComponent(json.id)}`);
    } catch {
      toast.show({ tone: "error", message: t("demoOpenError") });
    } finally {
      setOpeningDemo(null);
    }
  }

  function handleAddTerm() {
    const clean = sanitizeCustomLegalTerm(termInput);
    if (!clean) {
      toast.show({ tone: "error", message: t("termInvalid") });
      return;
    }
    if (prefs.custom_terms.length >= MAX_CUSTOM_LEGAL_TERMS) {
      toast.show({ tone: "error", message: t("termLimitReached", { max: MAX_CUSTOM_LEGAL_TERMS }) });
      return;
    }
    const exists = prefs.custom_terms.some(
      (item) => item.toLocaleLowerCase("vi") === clean.toLocaleLowerCase("vi"),
    );
    if (exists) {
      toast.show({ tone: "error", message: t("termDuplicate") });
      return;
    }
    setTermInput("");
    void savePrefs(
      { ...prefs, custom_terms: [...prefs.custom_terms, clean] },
      t("termAddedToast"),
    );
  }

  function handleRemoveTerm(target: string) {
    const nextTerms = prefs.custom_terms.filter((item) => item !== target);
    void savePrefs({ ...prefs, custom_terms: nextTerms }, t("termRemovedToast"));
  }

  function handleSaveLawyerName() {
    const cleanName = effectiveLawyerName.trim().slice(0, 120) || null;
    setLawyerNameDraft(null);
    void savePrefs({ ...prefs, lawyer_display_name: cleanName });
  }

  return (
    <div className="space-y-6" data-testid="lawyer-settings-section">
      <div className="rounded-block border border-line bg-surface-2 p-4">
        <div className="flex items-start gap-3">
          <ShieldCheck aria-hidden={true} className="mt-0.5 size-5 shrink-0 text-sen" strokeWidth={1.75} />
          <div className="space-y-1 text-small text-ink-2">
            <p className="font-semibold text-ink">{t("draftBannerTitle")}</p>
            <p>{t("draftDisclaimer")}</p>
            <p className="text-caption text-ink-3">{t("privacySummary")}</p>
            <p className="text-caption">
              <a href="/legal-intro" className="underline underline-offset-2" data-testid="lawyer-intro-link">
                {t("introLink")}
              </a>
            </p>
          </div>
        </div>
      </div>

      <section
        className="space-y-3 rounded-block border border-line bg-surface p-4"
        data-testid="lawyer-mode-default-toggle"
      >
        <Switch
          checked={prefs.enabled}
          onCheckedChange={(v) => {
            void savePrefs({ ...prefs, enabled: v });
          }}
          label={t("defaultModeLabel")}
          description={t("defaultModeDescription")}
        />
      </section>

      <section className="space-y-3 rounded-block border border-line bg-surface p-4">
        <div>
          <h3 className="text-body font-semibold text-ink">{t("retentionTitle")}</h3>
          <p className="mt-0.5 text-caption text-ink-3">{t("retentionDescription")}</p>
        </div>
        <div role="radiogroup" aria-label={t("retentionTitle")} className="flex flex-wrap gap-2">
          {RETENTION_OPTIONS.map((days) => (
            <button
              key={days}
              type="button"
              role="radio"
              aria-checked={prefs.default_retention_days === days}
              disabled={saving}
              data-testid={`lawyer-retention-${days}`}
              onClick={() => void savePrefs({ ...prefs, default_retention_days: days })}
              className={cn(
                "min-h-11 rounded-control border px-3 text-small font-medium transition-colors ease-noteim duration-(--t-quick)",
                prefs.default_retention_days === days
                  ? "border-sen bg-sen/10 text-ink"
                  : "border-line bg-surface text-ink-2 hover:bg-surface-2",
              )}
            >
              {t("retentionDaysOption", { days })}
            </button>
          ))}
        </div>
      </section>

      <section className="space-y-3 rounded-block border border-line bg-surface p-4">
        <div>
          <h3 className="text-body font-semibold text-ink">{t("lawyerNameTitle")}</h3>
          <p className="mt-0.5 text-caption text-ink-3">{t("lawyerNameDescription")}</p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex-1">
            <TextField
              label={t("lawyerNameLabel")}
              value={effectiveLawyerName}
              onChange={(e) => setLawyerNameDraft(e.target.value)}
              placeholder={t("lawyerNamePlaceholder")}
              maxLength={120}
            />
          </div>
          <Button
            variant="secondary"
            disabled={saving}
            data-testid="lawyer-name-save-btn"
            onClick={handleSaveLawyerName}
          >
            {ts("save")}
          </Button>
        </div>
      </section>

      <section className="space-y-3 rounded-block border border-line bg-surface p-4" data-testid="lawyer-custom-terms-section">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h3 className="text-body font-semibold text-ink">{t("customTermsTitle")}</h3>
            <p className="mt-0.5 text-caption text-ink-3">{t("customTermsDescription")}</p>
          </div>
          <span className="text-caption tabular-nums text-ink-3" data-testid="lawyer-custom-terms-count">
            {prefs.custom_terms.length} / {MAX_CUSTOM_LEGAL_TERMS}
          </span>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleAddTerm();
          }}
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
        >
          <div className="flex-1">
            <TextField
              label={t("customTermInputLabel")}
              value={termInput}
              onChange={(e) => setTermInput(e.target.value)}
              placeholder={t("customTermPlaceholder")}
              maxLength={MAX_CUSTOM_TERM_LENGTH}
            />
          </div>
          <Button
            type="submit"
            variant="primary"
            icon={Plus}
            disabled={saving || !termInput.trim() || prefs.custom_terms.length >= MAX_CUSTOM_LEGAL_TERMS}
            data-testid="lawyer-add-term-btn"
          >
            {t("customTermAdd")}
          </Button>
        </form>

        {prefs.custom_terms.length === 0 ? (
          <p className="text-small text-ink-3">{t("customTermsEmpty")}</p>
        ) : (
          <ul className="flex flex-wrap gap-2" data-testid="lawyer-custom-terms-list">
            {prefs.custom_terms.map((term) => (
              <li
                key={term}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-pill border border-line bg-surface-2 pl-3 pr-1.5 text-small text-ink"
              >
                <span>{term}</span>
                <button
                  type="button"
                  disabled={saving}
                  aria-label={t("customTermRemoveAria", { term })}
                  onClick={() => handleRemoveTerm(term)}
                  className="inline-flex size-7 items-center justify-center rounded-pill text-ink-3 hover:bg-surface hover:text-tag-risk"
                >
                  <Trash2 aria-hidden={true} className="size-3.5" strokeWidth={1.75} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3 rounded-block border border-line bg-surface p-4" data-testid="lawyer-demo-section">
        <div>
          <h3 className="text-body font-semibold text-ink">{t("demoTitle")}</h3>
          <p className="mt-0.5 text-caption text-ink-3">{t("demoDescription")}</p>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {DEMO_SCENARIOS.map((sc) => (
            <Button
              key={sc}
              variant="secondary"
              disabled={openingDemo !== null}
              data-testid={`lawyer-demo-${sc}`}
              onClick={() => void handleOpenDemo(sc)}
              className="justify-start"
            >
              <PlayCircle aria-hidden={true} className="size-4 shrink-0 text-sen" strokeWidth={1.75} />
              <span>{t(`demo_${sc}`)}</span>
            </Button>
          ))}
        </div>
      </section>
    </div>
  );
}

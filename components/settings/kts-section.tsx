"use client";

import { PencilRuler, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Banner, EmptyState, SkeletonParagraph } from "@/components/ui/feedback";
import { Switch, TextField } from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { data, useData } from "@/lib/data";
import {
  DEFAULT_KTS_PREFS,
  MAX_CUSTOM_KTS_TERMS,
  MAX_CUSTOM_KTS_TERM_LENGTH,
  normalizeKtsPrefs,
  sanitizeCustomKtsTerm,
  type KtsPrefs,
} from "@/lib/kts/types";

const RETENTION_OPTIONS = [1, 7, 14, 30] as const;

/**
 * Cài đặt > Gói KTS (P3-01 bước 2, khuôn lawyer-section): băng dòng bản nháp,
 * công tắc mặc định của chế độ "Buổi khách hàng của studio", hạn âm thanh mặc
 * định (1–365 ngày) và từ riêng ngành xây dựng (≤200 từ). Chỉ tài khoản được
 * /admin bật kts_beta_enabled mới thấy mục này.
 */
export function KtsSection() {
  const t = useTranslations("kts");
  const ts = useTranslations("settings");
  const toast = useToast();
  const me = useData(() => data.account.me(), []);

  const [saving, setSaving] = useState(false);
  const [termInput, setTermInput] = useState("");
  // Bản lưu lạc quan: các thao tác liên tiếp phải dựa trên giá trị vừa lưu, không phải bản cũ chưa tải lại
  const [optimisticState, setOptimistic] = useState<{ base: string; value: KtsPrefs } | null>(null);
  const serverPrefs = me.data?.kts_prefs;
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

  if (me.data.kts_beta_eligible !== true) {
    return (
      <EmptyState
        drawing={<PencilRuler aria-hidden={true} className="size-10 text-ink-3" strokeWidth={1.5} />}
        message={`${t("betaUnavailableTitle")}. ${t("betaUnavailableBody")}`}
      />
    );
  }

  const prefs: KtsPrefs =
    optimistic ??
    (me.data.kts_prefs ? normalizeKtsPrefs(me.data.kts_prefs) : { ...DEFAULT_KTS_PREFS, custom_terms: [] });

  async function savePrefs(next: KtsPrefs, successMsg?: string) {
    setSaving(true);
    setOptimistic({ base: serverKey, value: next });
    try {
      await data.account.updateMe({ kts_prefs: next });
      toast.show({ tone: "success", message: successMsg ?? t("savedToast") });
    } catch {
      setOptimistic(null);
      toast.show({ tone: "error", message: ts("saveError") });
    } finally {
      setSaving(false);
    }
  }

  function handleAddTerm() {
    const clean = sanitizeCustomKtsTerm(termInput);
    if (!clean) {
      toast.show({ tone: "error", message: t("termInvalid") });
      return;
    }
    if (prefs.custom_terms.length >= MAX_CUSTOM_KTS_TERMS) {
      toast.show({ tone: "error", message: t("termLimitReached", { max: MAX_CUSTOM_KTS_TERMS }) });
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
    void savePrefs({ ...prefs, custom_terms: [...prefs.custom_terms, clean] }, t("termAddedToast"));
  }

  function handleRemoveTerm(target: string) {
    const nextTerms = prefs.custom_terms.filter((item) => item !== target);
    void savePrefs({ ...prefs, custom_terms: nextTerms }, t("termRemovedToast"));
  }

  return (
    <div className="space-y-6" data-testid="kts-settings-section">
      <div className="rounded-block border border-line bg-surface-2 p-4">
        <div className="flex items-start gap-3">
          <ShieldCheck aria-hidden={true} className="mt-0.5 size-5 shrink-0 text-sen" strokeWidth={1.75} />
          <div className="space-y-1 text-small text-ink-2">
            <p className="font-semibold text-ink">{t("draftBannerTitle")}</p>
            <p>{t("draftDisclaimer")}</p>
            <p className="text-caption text-ink-3">{t("privacySummary")}</p>
            <p className="text-caption">
              <a href="/kts-intro" className="underline underline-offset-2" data-testid="kts-intro-link">
                {t("introLink")}
              </a>
            </p>
          </div>
        </div>
      </div>

      <Switch
        checked={prefs.enabled}
        onCheckedChange={(v) => void savePrefs({ ...prefs, enabled: v })}
        label={t("defaultModeToggle")}
      />

      <fieldset className="space-y-2">
        <legend className="text-small font-medium text-ink">{t("retentionTitle")}</legend>
        <div className="flex flex-wrap gap-2">
          {RETENTION_OPTIONS.map((d) => (
            <Button
              key={d}
              variant={prefs.default_retention_days === d ? "primary" : "secondary"}
              disabled={saving}
              data-testid={`kts-retention-${d}`}
              onClick={() => void savePrefs({ ...prefs, default_retention_days: d })}
            >
              {t("retentionDays", { days: d })}
            </Button>
          ))}
        </div>
        <p className="text-caption text-ink-3">{t("retentionHint")}</p>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-small font-medium text-ink">
          {t("termsTitle", { count: prefs.custom_terms.length, max: MAX_CUSTOM_KTS_TERMS })}
        </legend>
        <div className="flex gap-2">
          <TextField
            label={t("termPlaceholder")}
            value={termInput}
            onChange={(e) => setTermInput(e.target.value)}
            placeholder={t("termPlaceholder")}
            maxLength={MAX_CUSTOM_KTS_TERM_LENGTH}
          />
          <Button variant="secondary" icon={Plus} disabled={saving} onClick={handleAddTerm} data-testid="kts-term-add">
            {t("termAdd")}
          </Button>
        </div>
        <p className="text-caption text-ink-3">{t("termsHint")}</p>
        {prefs.custom_terms.length > 0 ? (
          <ul className="flex flex-wrap gap-2">
            {prefs.custom_terms.map((term) => (
              <li
                key={term}
                className="inline-flex items-center gap-1.5 rounded-pill border border-line bg-surface px-2.5 py-1 text-small text-ink"
              >
                <span>{term}</span>
                <button
                  type="button"
                  aria-label={t("termRemoveAria", { term })}
                  data-testid="kts-term-remove"
                  onClick={() => handleRemoveTerm(term)}
                  className="rounded-full p-0.5 text-ink-3 hover:bg-surface-2 hover:text-ink"
                >
                  <Trash2 aria-hidden={true} className="size-3.5" strokeWidth={1.75} />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </fieldset>
    </div>
  );
}

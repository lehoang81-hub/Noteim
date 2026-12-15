"use client";

import { GraduationCap, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Banner, EmptyState, SkeletonParagraph } from "@/components/ui/feedback";
import { Switch, TextField } from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { data, useData } from "@/lib/data";
import {
  DEFAULT_STUDENT_PREFS,
  MAX_CUSTOM_STUDENT_TERMS,
  MAX_CUSTOM_STUDENT_TERM_LENGTH,
  normalizeStudentPrefs,
  sanitizeCustomStudentTerm,
  type StudentPrefs,
} from "@/lib/study/types";

/**
 * Cài đặt > Gói sinh viên (P2-01, khuôn kts-section): băng dòng bản nháp,
 * công tắc mặc định của chế độ "Buổi học" (lưu mốc nhắc đồng ý nhẹ lần đầu
 * bật) và từ riêng môn học (≤200 từ). Chỉ tài khoản được /admin bật
 * student_beta_enabled mới thấy mục này.
 */
export function StudySection() {
  const t = useTranslations("study");
  const ts = useTranslations("settings");
  const toast = useToast();
  const me = useData(() => data.account.me(), []);

  const [saving, setSaving] = useState(false);
  const [termInput, setTermInput] = useState("");
  // Bản lưu lạc quan: các thao tác liên tiếp phải dựa trên giá trị vừa lưu, không phải bản cũ chưa tải lại
  const [optimisticState, setOptimistic] = useState<{ base: string; value: StudentPrefs } | null>(null);
  const serverPrefs = me.data?.student_prefs;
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

  if (me.data.student_beta_eligible !== true) {
    return (
      <EmptyState
        drawing={<GraduationCap aria-hidden={true} className="size-10 text-ink-3" strokeWidth={1.5} />}
        message={`${t("betaUnavailableTitle")}. ${t("betaUnavailableBody")}`}
      />
    );
  }

  const prefs: StudentPrefs =
    optimistic ??
    (me.data.student_prefs ? normalizeStudentPrefs(me.data.student_prefs) : { ...DEFAULT_STUDENT_PREFS, custom_terms: [] });

  async function savePrefs(next: StudentPrefs, successMsg?: string) {
    setSaving(true);
    setOptimistic({ base: serverKey, value: next });
    try {
      await data.account.updateMe({ student_prefs: next });
      toast.show({ tone: "success", message: successMsg ?? t("savedToast") });
    } catch {
      setOptimistic(null);
      toast.show({ tone: "error", message: ts("saveError") });
    } finally {
      setSaving(false);
    }
  }

  function handleToggleEnabled(next: boolean) {
    // P2-01: lần đầu bật chế độ lưu mốc đồng ý NHẸ (nhắc xin phép giảng viên —
    // nhắc, không chặn); không tuyên bố tuân thủ pháp luật.
    const consentAt = next && !prefs.enabled && !prefs.consent_at ? new Date().toISOString() : prefs.consent_at;
    void savePrefs({ ...prefs, enabled: next, consent_at: consentAt });
  }

  function handleAddTerm() {
    const clean = sanitizeCustomStudentTerm(termInput);
    if (!clean) {
      toast.show({ tone: "error", message: t("termInvalid") });
      return;
    }
    if (prefs.custom_terms.length >= MAX_CUSTOM_STUDENT_TERMS) {
      toast.show({ tone: "error", message: t("termLimitReached", { max: MAX_CUSTOM_STUDENT_TERMS }) });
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
    <div className="space-y-6" data-testid="study-settings-section">
      <div className="rounded-block border border-line bg-surface-2 p-4">
        <div className="flex items-start gap-3">
          <ShieldCheck aria-hidden={true} className="mt-0.5 size-5 shrink-0 text-sen" strokeWidth={1.75} />
          <div className="space-y-1 text-small text-ink-2">
            <p className="font-semibold text-ink">{t("draftBannerTitle")}</p>
            <p>{t("draftDisclaimer")}</p>
            <p className="text-caption text-ink-3">{t("privacySummary")}</p>
            <p className="text-caption">
              <a href="/study-intro" className="underline underline-offset-2" data-testid="study-intro-link">
                {t("introLink")}
              </a>
            </p>
          </div>
        </div>
      </div>

      <Switch
        checked={prefs.enabled}
        onCheckedChange={(v) => handleToggleEnabled(v)}
        label={t("defaultModeToggle")}
      />

      <fieldset className="space-y-2">
        <legend className="text-small font-medium text-ink">
          {t("termsTitle", { count: prefs.custom_terms.length, max: MAX_CUSTOM_STUDENT_TERMS })}
        </legend>
        <div className="flex gap-2">
          <TextField
            label={t("termPlaceholder")}
            value={termInput}
            onChange={(e) => setTermInput(e.target.value)}
            placeholder={t("termPlaceholder")}
            maxLength={MAX_CUSTOM_STUDENT_TERM_LENGTH}
          />
          <Button variant="secondary" icon={Plus} disabled={saving} onClick={handleAddTerm} data-testid="study-term-add">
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
                  data-testid="study-term-remove"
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

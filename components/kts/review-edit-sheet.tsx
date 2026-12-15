"use client";

/**
 * P3-02 — Sheet sửa từng trường của hồ sơ nhu cầu (`needs_profile`).
 *
 * Bảo vệ bộ gõ Telex / IME (khuôn SearchField #98 trong `components/ui/form.tsx`):
 * - Ô nhập chữ tự quản giá trị trong DOM (`defaultValue` cố định theo key, KHÔNG
 *   gán controlled `value` để React không chen ngang khi đang gõ dấu).
 * - Đang soạn (`compositionstart` -> `compositionend`) thì KHÔNG đẩy lên state cha;
 *   kết thúc soạn mới đẩy đúng một lần.
 */
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Banner } from "@/components/ui/feedback";
import { Sheet } from "@/components/ui/sheet";
import { cn } from "@/lib/cn";
import {
  BUDGET_KEYS,
  CUT_FIRST_KEYS,
  DAILY_COOK_KEYS,
  DAILY_DISH_KEYS,
  DAILY_NIGHT_WAKE_KEYS,
  DAILY_WAKE_KEYS,
  PRIORITY_KEYS,
  SPACE_KEYS,
  SPACE_STANCE_KEYS,
} from "@/lib/kts/archiflow-keys";
import {
  BUDGET_KEY_LABELS_VI,
  CUT_FIRST_LABELS_VI,
  DAILY_VALUE_LABELS_VI,
  PRIORITY_KEY_LABELS_VI,
  SPACE_KEY_LABELS_VI,
  SPACE_STANCE_LABELS_VI,
  formatVnd,
  type ReviewedNeedsProfileData,
} from "@/lib/kts/review-types";
import { MAX_FREE_TEXT_LENGTH } from "@/lib/kts/review-validation";

export type EditTarget =
  | { kind: "member"; path: string; label: string; current: number | null }
  | { kind: "daily"; path: string; field: "wake" | "cook" | "dish" | "nightWake"; label: string; current: string | null }
  | { kind: "budget_total"; path: "budget.total_vnd"; label: string; current: number | null }
  | { kind: "budget_cut_first"; path: "budget.cut_first"; label: string; current: string | null }
  | {
      kind: "priority";
      path: string;
      label: string;
      current: { label: string; key: string | null };
    }
  | {
      kind: "space";
      path: string;
      label: string;
      current: { label: string; key: string | null; stance: "like" | "dislike" | "skip" | null };
    }
  | {
      kind: "budget_hint";
      path: string;
      label: string;
      current: { label: string; key: string | null; amount_vnd: number | null };
    }
  | {
      kind: "member_role";
      path: string;
      label: string;
      current: { label: string; relation: string | null; decision_role: string | null };
    }
  | { kind: "free_text"; path: string; label: string; current: string | null; nullable: boolean; maxLength?: number }
  | { kind: "verify_list"; path: "site.needs_verification"; label: string; current: string[] };

const fieldInputClass =
  "min-h-11 w-full rounded-control border border-line bg-surface px-3.5 py-2.5 text-body text-ink placeholder:text-ink-3 focus:border-ink focus:outline-none";

/**
 * Ô nhập chữ an toàn bộ gõ Telex / IME (đúng khuôn SearchField #98):
 * uncontrolled trong DOM, compositionstart -> compositionend không đẩy state giữa chừng.
 */
function ImeSafeInput({
  value,
  onChange,
  multiline,
  placeholder,
  maxLength,
  testId,
  ariaLabel,
}: {
  value: string;
  onChange: (next: string) => void;
  multiline?: boolean;
  placeholder?: string;
  maxLength?: number;
  testId: string;
  ariaLabel: string;
}) {
  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const composingRef = useRef(false);
  const lastCommittedRef = useRef(value);
  const [initialValue] = useState(value);

  useEffect(() => {
    if (value === lastCommittedRef.current) return;
    const el = inputRef.current;
    if (el && !composingRef.current) {
      el.value = value;
      lastCommittedRef.current = value;
    }
  }, [value]);

  const sharedProps = {
    "data-testid": testId,
    "aria-label": ariaLabel,
    placeholder,
    maxLength,
    autoComplete: "off",
    autoCorrect: "off",
    spellCheck: false,
    defaultValue: initialValue,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const next = e.target.value;
      lastCommittedRef.current = next;
      if (!composingRef.current) onChange(next);
    },
    onCompositionStart: () => {
      composingRef.current = true;
    },
    onCompositionEnd: (e: React.CompositionEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      composingRef.current = false;
      const next = e.currentTarget.value;
      lastCommittedRef.current = next;
      onChange(next);
    },
  };

  if (multiline) {
    return (
      <textarea
        ref={(node) => {
          inputRef.current = node;
        }}
        rows={4}
        className={cn(fieldInputClass, "min-h-24 resize-y")}
        {...sharedProps}
      />
    );
  }
  return (
    <input
      ref={(node) => {
        inputRef.current = node;
      }}
      type="text"
      className={fieldInputClass}
      {...sharedProps}
    />
  );
}

function EnumPicker({
  options,
  labels,
  value,
  onSelect,
  unsetLabel,
  testIdPrefix,
}: {
  options: readonly string[];
  labels: Record<string, string>;
  value: string | null;
  onSelect: (next: string | null) => void;
  unsetLabel: string;
  testIdPrefix: string;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        data-testid={`${testIdPrefix}-null`}
        onClick={() => onSelect(null)}
        className={cn(
          "min-h-10 rounded-pill border px-3 py-1.5 text-small transition-colors",
          value === null
            ? "border-ink bg-ink text-surface"
            : "border-line bg-surface-2 text-ink-2 hover:text-ink",
        )}
      >
        {unsetLabel}
      </button>
      {options.map((opt) => (
        <button
          key={opt}
          type="button"
          data-testid={`${testIdPrefix}-${opt}`}
          onClick={() => onSelect(opt)}
          className={cn(
            "min-h-10 rounded-pill border px-3 py-1.5 text-small transition-colors",
            value === opt
              ? "border-ink bg-ink text-surface"
              : "border-line bg-surface-2 text-ink-2 hover:text-ink",
          )}
        >
          {labels[opt] ?? opt}
        </button>
      ))}
    </div>
  );
}

function getDailyTable(field: "wake" | "cook" | "dish" | "nightWake"): readonly string[] {
  switch (field) {
    case "wake":
      return DAILY_WAKE_KEYS;
    case "cook":
      return DAILY_COOK_KEYS;
    case "dish":
      return DAILY_DISH_KEYS;
    case "nightWake":
      return DAILY_NIGHT_WAKE_KEYS;
  }
}

export function ReviewEditSheet({
  target,
  saving,
  error,
  onClose,
  onSave,
}: {
  target: EditTarget | null;
  data: ReviewedNeedsProfileData;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (path: string, value: unknown) => Promise<void>;
}) {
  const t = useTranslations("kts");

  return (
    <Sheet
      open={Boolean(target)}
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
      title={target ? t("editSheetTitle", { label: target.label }) : ""}
      description={t("editSheetHint")}
      size="auto"
    >
      {target ? (
        <ReviewEditSheetBody
          key={target.path}
          target={target}
          saving={saving}
          error={error}
          onClose={onClose}
          onSave={onSave}
        />
      ) : null}
    </Sheet>
  );
}

function ReviewEditSheetBody({
  target,
  saving,
  error,
  onClose,
  onSave,
}: {
  target: EditTarget;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (path: string, value: unknown) => Promise<void>;
}) {
  const t = useTranslations("kts");

  const [numStr, setNumStr] = useState<string>(() => {
    if (target.kind === "member" || target.kind === "budget_total") {
      return target.current === null ? "" : String(target.current);
    }
    if (target.kind === "budget_hint") {
      return target.current.amount_vnd === null ? "" : String(target.current.amount_vnd);
    }
    return "";
  });

  const [enumVal, setEnumVal] = useState<string | null>(() => {
    if (target.kind === "daily" || target.kind === "budget_cut_first") return target.current;
    if (target.kind === "priority" || target.kind === "space" || target.kind === "budget_hint") {
      return target.current.key;
    }
    if (target.kind === "member_role") return target.current.decision_role;
    return null;
  });

  const [stanceVal, setStanceVal] = useState<string | null>(() =>
    target.kind === "space" ? target.current.stance : null,
  );

  const [textVal, setTextVal] = useState<string>(() => {
    if (target.kind === "free_text") return target.current ?? "";
    if (target.kind === "priority" || target.kind === "space" || target.kind === "budget_hint" || target.kind === "member_role") {
      return target.current.label;
    }
    if (target.kind === "verify_list") return target.current.join("\n");
    return "";
  });

  const [relationVal, setRelationVal] = useState<string>(() =>
    target.kind === "member_role" ? (target.current.relation ?? "") : "",
  );

  function buildPayloadValue(): unknown {
    switch (target.kind) {
      case "member": {
        const cleaned = numStr.trim();
        return cleaned === "" ? null : Number(cleaned);
      }
      case "budget_total": {
        const cleaned = numStr.replace(/[.,\s]/g, "").trim();
        return cleaned === "" ? null : Number(cleaned);
      }
      case "daily":
      case "budget_cut_first":
        return enumVal;
      case "priority":
        return { label: textVal.trim(), key: enumVal };
      case "space":
        return { label: textVal.trim(), key: enumVal, stance: stanceVal };
      case "budget_hint": {
        const cleaned = numStr.replace(/[.,\s]/g, "").trim();
        return {
          label: textVal.trim(),
          key: enumVal,
          amount_vnd: cleaned === "" ? null : Number(cleaned),
        };
      }
      case "member_role":
        return {
          label: textVal.trim(),
          relation: relationVal.trim() || null,
          decision_role: enumVal,
        };
      case "free_text":
        return textVal.trim() === "" ? null : textVal.trim();
      case "verify_list":
        return textVal
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
    }
  }

  const canClearNull =
    target.kind === "member" ||
    target.kind === "daily" ||
    target.kind === "budget_total" ||
    target.kind === "budget_cut_first" ||
    (target.kind === "free_text" && target.nullable);

  const parsedPreviewVnd = (() => {
    if (target.kind !== "budget_total" && target.kind !== "budget_hint") return null;
    const n = Number(numStr.replace(/[.,\s]/g, "").trim());
    return Number.isInteger(n) && n > 0 ? formatVnd(n) : null;
  })();

  return (
    <div className="space-y-4" data-testid="kts-edit-sheet-body">
      {error ? (
        <Banner kind="expiring" data-testid="kts-edit-error">
          {error}
        </Banner>
      ) : null}

      {target.kind === "member" ? (
        <div className="space-y-1.5">
          <label className="block text-small font-medium text-ink">{target.label}</label>
          <input
            type="text"
            inputMode="numeric"
            data-testid="kts-edit-number-input"
            value={numStr}
            onChange={(e) => setNumStr(e.target.value)}
            placeholder="0 - 30"
            className={fieldInputClass}
          />
        </div>
      ) : null}

      {target.kind === "budget_total" ? (
        <div className="space-y-1.5">
          <label className="block text-small font-medium text-ink">{t("editAmountField")}</label>
          <input
            type="text"
            inputMode="numeric"
            data-testid="kts-edit-number-input"
            value={numStr}
            onChange={(e) => setNumStr(e.target.value)}
            placeholder="4500000000"
            className={fieldInputClass}
          />
          {parsedPreviewVnd ? (
            <p className="text-caption text-ink-3">{parsedPreviewVnd}</p>
          ) : null}
        </div>
      ) : null}

      {target.kind === "daily" ? (
        <EnumPicker
          options={getDailyTable(target.field)}
          labels={DAILY_VALUE_LABELS_VI}
          value={enumVal}
          onSelect={setEnumVal}
          unsetLabel={t("editKeyUnset")}
          testIdPrefix="kts-edit-enum"
        />
      ) : null}

      {target.kind === "budget_cut_first" ? (
        <EnumPicker
          options={CUT_FIRST_KEYS}
          labels={CUT_FIRST_LABELS_VI}
          value={enumVal}
          onSelect={setEnumVal}
          unsetLabel={t("editKeyUnset")}
          testIdPrefix="kts-edit-enum"
        />
      ) : null}

      {target.kind === "priority" ? (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <label className="block text-small font-medium text-ink">{t("editLabelField")}</label>
            <ImeSafeInput
              value={textVal}
              onChange={setTextVal}
              maxLength={200}
              testId="kts-edit-text-input"
              ariaLabel={t("editLabelField")}
            />
          </div>
          <div className="space-y-1.5">
            <p className="text-small font-medium text-ink">{t("editKeyLabel")}</p>
            <EnumPicker
              options={PRIORITY_KEYS}
              labels={PRIORITY_KEY_LABELS_VI}
              value={enumVal}
              onSelect={setEnumVal}
              unsetLabel={t("editKeyUnset")}
              testIdPrefix="kts-edit-enum"
            />
          </div>
        </div>
      ) : null}

      {target.kind === "space" ? (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <label className="block text-small font-medium text-ink">{t("editLabelField")}</label>
            <ImeSafeInput
              value={textVal}
              onChange={setTextVal}
              maxLength={120}
              testId="kts-edit-text-input"
              ariaLabel={t("editLabelField")}
            />
          </div>
          <div className="space-y-1.5">
            <p className="text-small font-medium text-ink">{t("editStanceField")}</p>
            <EnumPicker
              options={SPACE_STANCE_KEYS}
              labels={SPACE_STANCE_LABELS_VI}
              value={stanceVal}
              onSelect={setStanceVal}
              unsetLabel={t("editKeyUnset")}
              testIdPrefix="kts-edit-stance"
            />
          </div>
          <div className="space-y-1.5">
            <p className="text-small font-medium text-ink">{t("editKeyLabel")}</p>
            <EnumPicker
              options={SPACE_KEYS}
              labels={SPACE_KEY_LABELS_VI}
              value={enumVal}
              onSelect={setEnumVal}
              unsetLabel={t("editKeyUnset")}
              testIdPrefix="kts-edit-enum"
            />
          </div>
        </div>
      ) : null}

      {target.kind === "budget_hint" ? (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <label className="block text-small font-medium text-ink">{t("editLabelField")}</label>
            <ImeSafeInput
              value={textVal}
              onChange={setTextVal}
              maxLength={120}
              testId="kts-edit-text-input"
              ariaLabel={t("editLabelField")}
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-small font-medium text-ink">{t("editAmountField")}</label>
            <input
              type="text"
              inputMode="numeric"
              data-testid="kts-edit-number-input"
              value={numStr}
              onChange={(e) => setNumStr(e.target.value)}
              placeholder="2000000000"
              className={fieldInputClass}
            />
            {parsedPreviewVnd ? <p className="text-caption text-ink-3">{parsedPreviewVnd}</p> : null}
          </div>
          <div className="space-y-1.5">
            <p className="text-small font-medium text-ink">{t("editKeyLabel")}</p>
            <EnumPicker
              options={BUDGET_KEYS}
              labels={BUDGET_KEY_LABELS_VI}
              value={enumVal}
              onSelect={setEnumVal}
              unsetLabel={t("editKeyUnset")}
              testIdPrefix="kts-edit-enum"
            />
          </div>
        </div>
      ) : null}

      {target.kind === "member_role" ? (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <label className="block text-small font-medium text-ink">{t("editLabelField")}</label>
            <ImeSafeInput
              value={textVal}
              onChange={setTextVal}
              maxLength={120}
              testId="kts-edit-text-input"
              ariaLabel={t("editLabelField")}
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-small font-medium text-ink">{t("editRelationField")}</label>
            <ImeSafeInput
              value={relationVal}
              onChange={setRelationVal}
              maxLength={120}
              testId="kts-edit-relation-input"
              ariaLabel={t("editRelationField")}
            />
          </div>
          <div className="space-y-1.5">
            <p className="text-small font-medium text-ink">{t("editDecisionRoleField")}</p>
            <EnumPicker
              options={["quyết", "góp ý"]}
              labels={{ quyết: "Quyết", "góp ý": "Góp ý" }}
              value={enumVal}
              onSelect={setEnumVal}
              unsetLabel={t("editKeyUnset")}
              testIdPrefix="kts-edit-enum"
            />
          </div>
        </div>
      ) : null}

      {target.kind === "free_text" ? (
        <div className="space-y-1.5">
          <label className="block text-small font-medium text-ink">{target.label}</label>
          <ImeSafeInput
            value={textVal}
            onChange={setTextVal}
            multiline
            placeholder={t("editTextPlaceholder")}
            maxLength={target.maxLength ?? MAX_FREE_TEXT_LENGTH}
            testId="kts-edit-text-input"
            ariaLabel={target.label}
          />
          <p className="text-caption text-ink-3">
            {textVal.length}/{target.maxLength ?? MAX_FREE_TEXT_LENGTH}
          </p>
        </div>
      ) : null}

      {target.kind === "verify_list" ? (
        <div className="space-y-1.5">
          <label className="block text-small font-medium text-ink">{target.label}</label>
          <p className="text-caption text-ink-3">{t("editVerifyListHint")}</p>
          <ImeSafeInput
            value={textVal}
            onChange={setTextVal}
            multiline
            testId="kts-edit-text-input"
            ariaLabel={target.label}
          />
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
        {canClearNull ? (
          <Button
            variant="ghost"
            disabled={saving}
            data-testid="kts-edit-clear-btn"
            onClick={() => void onSave(target.path, null)}
            className="mr-auto"
          >
            {t("editClearNull")}
          </Button>
        ) : null}
        <Button variant="secondary" disabled={saving} onClick={onClose}>
          {t("reviewCancel")}
        </Button>
        <Button
          variant="primary"
          disabled={saving}
          aria-busy={saving}
          data-testid="kts-edit-save-btn"
          onClick={() => void onSave(target.path, buildPayloadValue())}
        >
          {saving ? t("editSaving") : t("editSave")}
        </Button>
      </div>
    </div>
  );
}

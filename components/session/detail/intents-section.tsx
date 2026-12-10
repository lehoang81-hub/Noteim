"use client";

import { AlertTriangle, Check, Compass, Copy, ExternalLink, Receipt, Send, Share2, X } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Banner, SkeletonParagraph } from "@/components/ui/feedback";
import { useToast } from "@/components/ui/toast";
import { data, DataError, useData, type SessionDetail } from "@/lib/data";
import type { IntegrationRecord } from "@/lib/integrations/types";
import {
  canSendToChiaMoney,
  formatChiaMoneyBatch,
  formatChiaMoneyLine,
  formatIncidentPlainText,
  formatPoiPlainText,
  getChiaMoneyShareUrl,
  type ChiaMoneyWarningCode,
} from "@/lib/intents/handoff";
import type {
  ExpenseIntentData,
  IncidentIntentData,
  IncidentSeverity,
  PoiIntentData,
  SessionIntentRecord,
} from "@/lib/intents/types";

const CHIAMONEY_SHARE_URL = getChiaMoneyShareUrl(process.env.NEXT_PUBLIC_CHIAMONEY_URL);

function recordHandoffAudit(
  sessionId: string,
  payload: { target: "chiamoney" | "plain_text"; count: number; method: "share" | "copy" },
) {
  void fetch(`/api/data/sessions/${encodeURIComponent(sessionId)}/intents/handoff`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).catch(() => undefined);
}

function IntentCard({
  sessionId,
  item,
  hasSessionGeo,
  sessionGeo,
  enabledIntegrations,
  chiaMoneyShareUrl,
  showBatchCheckbox,
  selectedForBatch,
  onToggleBatch,
  onSendChiaMoneySingle,
  onChanged,
}: {
  sessionId: string;
  item: SessionIntentRecord;
  hasSessionGeo: boolean;
  sessionGeo: { lat: number; lng: number } | null;
  enabledIntegrations: IntegrationRecord[];
  chiaMoneyShareUrl: string | null;
  showBatchCheckbox: boolean;
  selectedForBatch: boolean;
  onToggleBatch: () => void;
  onSendChiaMoneySingle: (expData: ExpenseIntentData) => Promise<void>;
  onChanged: () => void;
}) {
  const t = useTranslations("intents");
  const toast = useToast();

  // State sửa từng trường theo đúng loại ý định
  const exp = item.type === "expense" ? (item.data as ExpenseIntentData) : null;
  const poi = item.type === "poi" ? (item.data as PoiIntentData) : null;
  const inc = item.type === "incident" ? (item.data as IncidentIntentData) : null;

  const [amountStr, setAmountStr] = useState(exp?.amount_vnd != null ? String(exp.amount_vnd) : "");
  const [payer, setPayer] = useState(exp?.payer ?? "");
  const [participantsStr, setParticipantsStr] = useState(exp ? exp.participants.join(", ") : "");
  const [category, setCategory] = useState(exp?.category ?? "");
  const [dateStr, setDateStr] = useState(exp?.date ?? "");
  const [expNote, setExpNote] = useState(exp?.note ?? "");

  const [poiName, setPoiName] = useState(poi?.name ?? "");
  const [poiNote, setPoiNote] = useState(poi?.note ?? "");
  const [useSessionGeo, setUseSessionGeo] = useState(poi?.use_session_geo ?? false);

  const [summary, setSummary] = useState(inc?.summary ?? "");
  const [severity, setSeverity] = useState<string>(inc?.severity ?? "");
  const [locationText, setLocationText] = useState(inc?.location_text ?? "");
  const [timeText, setTimeText] = useState(inc?.time_text ?? "");

  const [saving, setSaving] = useState(false);
  const [selectedIntegrationId, setSelectedIntegrationId] = useState(enabledIntegrations[0]?.id ?? "");
  const [sendingWebhook, setSendingWebhook] = useState(false);

  const effectiveIntegrationId =
    enabledIntegrations.some((ig) => ig.id === selectedIntegrationId)
      ? selectedIntegrationId
      : (enabledIntegrations[0]?.id ?? "");

  const isConfirmed = item.status === "confirmed";
  const isDiscarded = item.status === "discarded";

  async function handleSendWebhook() {
    if (sendingWebhook || !effectiveIntegrationId || !isConfirmed) return;
    setSendingWebhook(true);
    try {
      const res = await fetch(
        `/api/data/sessions/${encodeURIComponent(sessionId)}/intents/${encodeURIComponent(item.id)}/send`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ integration_id: effectiveIntegrationId }),
        },
      );
      const json = (await res.json().catch(() => null)) as
        | { delivery?: { status: string }; error?: string }
        | null;
      if (!res.ok || !json?.delivery) {
        toast.show({ tone: "error", message: t("sendFailedToast") });
        return;
      }
      if (json.delivery.status === "delivered") {
        toast.show({ tone: "success", message: t("sentDeliveredToast") });
      } else {
        toast.show({ message: t("sentPendingToast") });
      }
    } catch {
      toast.show({ tone: "error", message: t("sendFailedToast") });
    } finally {
      setSendingWebhook(false);
    }
  }

  function buildPatchData(): Record<string, unknown> {
    if (item.type === "expense") {
      const digits = amountStr.replace(/[.,\s]/g, "");
      const parsedAmount = digits ? Number.parseInt(digits, 10) : null;
      const participants = participantsStr
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      return {
        amount_vnd: parsedAmount && Number.isFinite(parsedAmount) && parsedAmount > 0 ? parsedAmount : null,
        currency: exp?.currency ?? "VND",
        payer: payer.trim() || null,
        participants,
        category: category.trim() || null,
        note: expNote.trim() || null,
        date: /^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim()) ? dateStr.trim() : null,
      };
    }
    if (item.type === "poi") {
      return {
        name: poiName.trim() || null,
        note: poiNote.trim() || null,
        use_session_geo: hasSessionGeo ? useSessionGeo : false,
      };
    }
    const sevVal: IncidentSeverity | null =
      severity === "low" || severity === "medium" || severity === "high" ? severity : null;
    return {
      summary: summary.trim() || inc?.summary || "",
      severity: sevVal,
      location_text: locationText.trim() || null,
      time_text: timeText.trim() || null,
    };
  }

  async function handleConfirm() {
    if (saving) return;
    setSaving(true);
    try {
      await data.sessions.updateIntent(sessionId, item.id, {
        data: buildPatchData(),
        status: "confirmed",
      });
      toast.show({ tone: "success", message: t("confirmedToast") });
      onChanged();
    } catch {
      toast.show({ tone: "error", message: t("updateFailed") });
    } finally {
      setSaving(false);
    }
  }

  async function handleDiscard() {
    if (saving) return;
    setSaving(true);
    try {
      await data.sessions.updateIntent(sessionId, item.id, { status: "discarded" });
      toast.show({ tone: "success", message: t("discardedToast") });
      onChanged();
    } catch {
      toast.show({ tone: "error", message: t("updateFailed") });
    } finally {
      setSaving(false);
    }
  }

  async function handleCopyPlainText() {
    if (!isConfirmed) return;
    const text =
      item.type === "poi" && poi
        ? formatPoiPlainText(poi, sessionGeo, t("plainTextPoiPrefix"))
        : item.type === "incident" && inc
          ? formatIncidentPlainText(inc, {
              prefix: t("plainTextIncidentPrefix"),
              severity: {
                low: t("severityLow"),
                medium: t("severityMedium"),
                high: t("severityHigh"),
              },
            })
          : "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      recordHandoffAudit(sessionId, { target: "plain_text", count: 1, method: "copy" });
      toast.show({ tone: "success", message: t("plainTextCopiedToast") });
    } catch {
      toast.show({ tone: "error", message: t("plainTextCopyFailed") });
    }
  }

  const canSendChiaMoney = item.type === "expense" && exp !== null && canSendToChiaMoney(exp);
  const needsSet = new Set(item.needs_confirmation);
  const inputCls =
    "w-full rounded-control border border-line bg-bg px-3 py-2 text-small text-ink placeholder:text-ink-3 focus:border-sen focus:outline-none disabled:opacity-60";

  const TypeIcon = item.type === "expense" ? Receipt : item.type === "poi" ? Compass : AlertTriangle;

  return (
    <article
      data-testid="intent-card"
      data-intent-id={item.id}
      data-intent-type={item.type}
      data-intent-status={item.status}
      className="rounded-card border border-line bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
        <div className="flex items-center gap-2">
          {showBatchCheckbox && isConfirmed && item.type === "expense" && chiaMoneyShareUrl ? (
            <input
              type="checkbox"
              checked={selectedForBatch}
              disabled={!canSendChiaMoney}
              aria-label={t("selectForBatch")}
              data-testid="intent-select-chiamoney"
              onChange={onToggleBatch}
              className="size-4 accent-sen"
            />
          ) : null}
          <TypeIcon aria-hidden={true} className="size-4 text-sen" strokeWidth={1.75} />
          <h3 className="text-small font-semibold text-ink">
            {item.type === "expense"
              ? t("typeExpense")
              : item.type === "poi"
                ? t("typePoi")
                : t("typeIncident")}
          </h3>
          <span
            data-testid="intent-status-badge"
            className="rounded-control bg-surface-2 px-2 py-0.5 text-caption text-ink-2"
          >
            {isConfirmed
              ? t("statusConfirmed")
              : isDiscarded
                ? t("statusDiscarded")
                : t("statusDraft")}
          </span>
        </div>

        {!isDiscarded ? (
          <div className="flex items-center gap-1.5">
            <Button
              variant="primary"
              disabled={saving}
              data-testid="intent-confirm-btn"
              onClick={() => void handleConfirm()}
            >
              <Check aria-hidden={true} className="size-4" strokeWidth={1.75} />
              {t("confirm")}
            </Button>
            <Button
              variant="ghost"
              disabled={saving}
              data-testid="intent-discard-btn"
              onClick={() => void handleDiscard()}
            >
              <X aria-hidden={true} className="size-4" strokeWidth={1.75} />
              {t("discard")}
            </Button>
          </div>
        ) : null}
      </div>

      {item.type === "expense" ? (
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="flex items-center gap-1.5 text-caption text-ink-2">
              <span>{t("fieldAmount")}</span>
              {!amountStr.trim() || needsSet.has("amount_vnd") ? (
                <span
                  data-testid="intent-needs-confirmation"
                  className="rounded-control bg-surface-2 px-1.5 py-0.5 text-caption font-medium text-ink-2"
                >
                  {t("needsConfirmation")}
                </span>
              ) : null}
            </span>
            <input
              type="text"
              inputMode="numeric"
              value={amountStr}
              disabled={isDiscarded}
              data-testid="intent-field-amount"
              placeholder={t("placeholderAmount")}
              onChange={(e) => setAmountStr(e.target.value)}
              className={inputCls}
            />
          </label>

          <label className="space-y-1">
            <span className="flex items-center gap-1.5 text-caption text-ink-2">
              <span>{t("fieldPayer")}</span>
              {!payer.trim() || needsSet.has("payer") ? (
                <span
                  data-testid="intent-needs-confirmation"
                  className="rounded-control bg-surface-2 px-1.5 py-0.5 text-caption font-medium text-ink-2"
                >
                  {t("needsConfirmation")}
                </span>
              ) : null}
            </span>
            <input
              type="text"
              value={payer}
              disabled={isDiscarded}
              data-testid="intent-field-payer"
              placeholder={t("placeholderPayer")}
              onChange={(e) => setPayer(e.target.value)}
              className={inputCls}
            />
          </label>

          <label className="space-y-1">
            <span className="text-caption text-ink-2">{t("fieldParticipants")}</span>
            <input
              type="text"
              value={participantsStr}
              disabled={isDiscarded}
              data-testid="intent-field-participants"
              placeholder={t("placeholderParticipants")}
              onChange={(e) => setParticipantsStr(e.target.value)}
              className={inputCls}
            />
          </label>

          <label className="space-y-1">
            <span className="flex items-center gap-1.5 text-caption text-ink-2">
              <span>{t("fieldDate")}</span>
              {!dateStr.trim() || needsSet.has("date") ? (
                <span
                  data-testid="intent-needs-confirmation"
                  className="rounded-control bg-surface-2 px-1.5 py-0.5 text-caption font-medium text-ink-2"
                >
                  {t("needsConfirmation")}
                </span>
              ) : null}
            </span>
            <input
              type="text"
              value={dateStr}
              disabled={isDiscarded}
              data-testid="intent-field-date"
              placeholder="YYYY-MM-DD"
              onChange={(e) => setDateStr(e.target.value)}
              className={inputCls}
            />
          </label>

          <label className="space-y-1">
            <span className="text-caption text-ink-2">{t("fieldCategory")}</span>
            <input
              type="text"
              value={category}
              disabled={isDiscarded}
              data-testid="intent-field-category"
              onChange={(e) => setCategory(e.target.value)}
              className={inputCls}
            />
          </label>

          <label className="space-y-1">
            <span className="text-caption text-ink-2">{t("fieldNote")}</span>
            <input
              type="text"
              value={expNote}
              disabled={isDiscarded}
              data-testid="intent-field-note"
              onChange={(e) => setExpNote(e.target.value)}
              className={inputCls}
            />
          </label>
        </div>
      ) : item.type === "poi" ? (
        <div className="mt-3 space-y-3">
          <label className="block space-y-1">
            <span className="flex items-center gap-1.5 text-caption text-ink-2">
              <span>{t("fieldPlaceName")}</span>
              {!poiName.trim() || needsSet.has("name") ? (
                <span
                  data-testid="intent-needs-confirmation"
                  className="rounded-control bg-surface-2 px-1.5 py-0.5 text-caption font-medium text-ink-2"
                >
                  {t("needsConfirmation")}
                </span>
              ) : null}
            </span>
            <input
              type="text"
              value={poiName}
              disabled={isDiscarded}
              data-testid="intent-field-place-name"
              placeholder={t("placeholderPlaceName")}
              onChange={(e) => setPoiName(e.target.value)}
              className={inputCls}
            />
          </label>

          <label className="block space-y-1">
            <span className="text-caption text-ink-2">{t("fieldNote")}</span>
            <input
              type="text"
              value={poiNote}
              disabled={isDiscarded}
              data-testid="intent-field-poi-note"
              onChange={(e) => setPoiNote(e.target.value)}
              className={inputCls}
            />
          </label>

          {hasSessionGeo ? (
            <label className="flex items-center gap-2 text-small text-ink-2">
              <input
                type="checkbox"
                checked={useSessionGeo}
                disabled={isDiscarded}
                data-testid="intent-field-use-geo"
                onChange={(e) => setUseSessionGeo(e.target.checked)}
                className="size-4 accent-sen"
              />
              <span>{t("useSessionGeo")}</span>
            </label>
          ) : null}
        </div>
      ) : (
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="space-y-1 sm:col-span-2">
            <span className="text-caption text-ink-2">{t("fieldSummary")}</span>
            <input
              type="text"
              value={summary}
              disabled={isDiscarded}
              data-testid="intent-field-summary"
              onChange={(e) => setSummary(e.target.value)}
              className={inputCls}
            />
          </label>

          <label className="space-y-1">
            <span className="flex items-center gap-1.5 text-caption text-ink-2">
              <span>{t("fieldSeverity")}</span>
              {!severity || needsSet.has("severity") ? (
                <span
                  data-testid="intent-needs-confirmation"
                  className="rounded-control bg-surface-2 px-1.5 py-0.5 text-caption font-medium text-ink-2"
                >
                  {t("needsConfirmation")}
                </span>
              ) : null}
            </span>
            <select
              value={severity}
              disabled={isDiscarded}
              data-testid="intent-field-severity"
              onChange={(e) => setSeverity(e.target.value)}
              className={inputCls}
            >
              <option value="">{t("severityUnset")}</option>
              <option value="low">{t("severityLow")}</option>
              <option value="medium">{t("severityMedium")}</option>
              <option value="high">{t("severityHigh")}</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="flex items-center gap-1.5 text-caption text-ink-2">
              <span>{t("fieldLocationText")}</span>
              {!locationText.trim() || needsSet.has("location_text") ? (
                <span
                  data-testid="intent-needs-confirmation"
                  className="rounded-control bg-surface-2 px-1.5 py-0.5 text-caption font-medium text-ink-2"
                >
                  {t("needsConfirmation")}
                </span>
              ) : null}
            </span>
            <input
              type="text"
              value={locationText}
              disabled={isDiscarded}
              data-testid="intent-field-location"
              onChange={(e) => setLocationText(e.target.value)}
              className={inputCls}
            />
          </label>

          <label className="space-y-1 sm:col-span-2">
            <span className="flex items-center gap-1.5 text-caption text-ink-2">
              <span>{t("fieldTimeText")}</span>
              {!timeText.trim() || needsSet.has("time_text") ? (
                <span
                  data-testid="intent-needs-confirmation"
                  className="rounded-control bg-surface-2 px-1.5 py-0.5 text-caption font-medium text-ink-2"
                >
                  {t("needsConfirmation")}
                </span>
              ) : null}
            </span>
            <input
              type="text"
              value={timeText}
              disabled={isDiscarded}
              data-testid="intent-field-time"
              onChange={(e) => setTimeText(e.target.value)}
              className={inputCls}
            />
          </label>
        </div>
      )}

      {isConfirmed ? (
        <div className="mt-4 space-y-2 border-t border-line pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Link
              href={`/r?intent=${encodeURIComponent(item.id)}`}
              data-testid="intent-deep-link"
              className="inline-flex min-h-11 items-center gap-1.5 text-caption font-medium text-sen hover:underline"
            >
              <ExternalLink aria-hidden={true} className="size-3.5" strokeWidth={1.75} />
              {t("openDeepLink")}
            </Link>

            <div className="flex flex-wrap items-center gap-2">
              {item.type === "expense" && exp && chiaMoneyShareUrl ? (
                <Button
                  variant="primary"
                  disabled={!canSendChiaMoney}
                  data-testid="intent-chiamoney-btn"
                  onClick={() => void onSendChiaMoneySingle(exp)}
                >
                  <Share2 aria-hidden={true} className="size-4" strokeWidth={1.75} />
                  {t("sendToChiaMoney")}
                </Button>
              ) : null}

              {item.type === "poi" || item.type === "incident" ? (
                <Button
                  variant="secondary"
                  data-testid="intent-copy-text-btn"
                  onClick={() => void handleCopyPlainText()}
                >
                  <Copy aria-hidden={true} className="size-4" strokeWidth={1.75} />
                  {t("copyPlainText")}
                </Button>
              ) : null}

              {enabledIntegrations.length > 0 ? (
                <>
                  {enabledIntegrations.length > 1 ? (
                    <select
                      aria-label={t("sendTo")}
                      value={effectiveIntegrationId}
                      disabled={sendingWebhook}
                      data-testid="intent-integration-select"
                      onChange={(e) => setSelectedIntegrationId(e.target.value)}
                      className="min-h-11 rounded-control border border-line bg-bg px-2.5 text-caption text-ink focus:border-sen focus:outline-none"
                    >
                      {enabledIntegrations.map((ig) => (
                        <option key={ig.id} value={ig.id}>
                          {ig.name}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  <Button
                    variant="secondary"
                    disabled={sendingWebhook}
                    aria-busy={sendingWebhook}
                    data-testid="intent-send-btn"
                    onClick={() => void handleSendWebhook()}
                  >
                    <Send aria-hidden={true} className="size-4" strokeWidth={1.75} />
                    {sendingWebhook
                      ? t("sending")
                      : enabledIntegrations.length === 1
                        ? t("sendToSingle", { name: enabledIntegrations[0].name })
                        : t("sendTo")}
                  </Button>
                </>
              ) : null}
            </div>
          </div>

          {item.type === "expense" && chiaMoneyShareUrl && !canSendChiaMoney ? (
            <p className="text-caption text-ink-3" data-testid="intent-chiamoney-missing-amount">
              {t("chiaMoneyMissingAmount")}
            </p>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

export function IntentsSection({ detail }: { detail: SessionDetail }) {
  const t = useTranslations("intents");
  const toast = useToast();

  const isSample = detail.is_sample === true;
  const list = useData(
    () =>
      isSample
        ? Promise.resolve({ intents: [], limit: null, used_count: 0, has_session_geo: false })
        : data.sessions.listIntents(detail.id),
    [detail.id, isSample],
  );

  const [detecting, setDetecting] = useState(false);
  const [detectError, setDetectError] = useState<{ kind: "quota" | "generic"; message: string } | null>(null);
  const [enabledIntegrations, setEnabledIntegrations] = useState<IntegrationRecord[]>([]);
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>([]);
  const [chiaMoneyFallback, setChiaMoneyFallback] = useState<{
    warningCodes: ChiaMoneyWarningCode[];
  } | null>(null);

  useEffect(() => {
    if (isSample) return;
    let alive = true;
    void fetch("/api/data/integrations", { credentials: "same-origin", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { integrations?: IntegrationRecord[] } | null) => {
        if (!alive || !d?.integrations) return;
        setEnabledIntegrations(d.integrations.filter((ig) => ig.enabled));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [isSample]);

  if (isSample) return null;

  const sessionGeo =
    detail.geo_lat != null && detail.geo_lng != null
      ? { lat: detail.geo_lat, lng: detail.geo_lng }
      : null;

  function formatWarningMessages(codes: ChiaMoneyWarningCode[]): string[] {
    const out: string[] = [];
    if (codes.includes("non_vnd_currency")) out.push(t("chiaMoneyWarnCurrency"));
    if (codes.includes("select_participants")) out.push(t("chiaMoneyWarnParticipants"));
    return out;
  }

  async function dispatchChiaMoneyText(
    text: string,
    count: number,
    warningCodes: ChiaMoneyWarningCode[],
  ) {
    if (!CHIAMONEY_SHARE_URL) return;
    const canWebShare =
      typeof navigator !== "undefined" &&
      typeof navigator.share === "function" &&
      typeof navigator.canShare === "function" &&
      navigator.canShare({ text });

    if (canWebShare) {
      try {
        await navigator.share({ text });
        setChiaMoneyFallback(null);
        recordHandoffAudit(detail.id, { target: "chiamoney", count, method: "share" });
        const warns = formatWarningMessages(warningCodes);
        toast.show({
          tone: "success",
          message: warns.length > 0 ? `${t("chiaMoneySharedToast")} ${warns.join(" ")}` : t("chiaMoneySharedToast"),
        });
        return;
      } catch {
        // Người dùng hủy hoặc bảng chia sẻ thất bại -> chuyển sang dự phòng sao chép
      }
    }

    try {
      await navigator.clipboard.writeText(text);
      recordHandoffAudit(detail.id, { target: "chiamoney", count, method: "copy" });
      setChiaMoneyFallback({ warningCodes });
      toast.show({ tone: "success", message: t("chiaMoneyCopiedToast") });
    } catch {
      toast.show({ tone: "error", message: t("plainTextCopyFailed") });
    }
  }

  async function handleSendChiaMoneySingle(expData: ExpenseIntentData) {
    const formatted = formatChiaMoneyLine(expData, { tz: "Asia/Ho_Chi_Minh" });
    if (!formatted.line || formatted.warningCodes.includes("missing_amount")) {
      toast.show({ tone: "error", message: t("chiaMoneyMissingAmount") });
      return;
    }
    await dispatchChiaMoneyText(formatted.line, 1, formatted.warningCodes);
  }

  async function handleDetect() {
    if (detecting) return;
    setDetecting(true);
    setDetectError(null);
    try {
      const res = await data.sessions.detectIntents(detail.id);
      toast.show({
        tone: "success",
        message: res.cached
          ? t("cachedToast")
          : res.intents.length === 0
            ? t("noneFoundToast")
            : t("detectedToast", { count: res.intents.length }),
      });
      list.reload();
    } catch (err) {
      if (err instanceof DataError && err.code === "quota_exceeded") {
        setDetectError({ kind: "quota", message: t("quotaExceeded") });
      } else {
        setDetectError({ kind: "generic", message: t("detectFailed") });
      }
    } finally {
      setDetecting(false);
    }
  }

  if (list.initialLoading) {
    return (
      <div aria-busy={true} className="pt-4">
        <SkeletonParagraph lines={3} />
      </div>
    );
  }

  if (list.error && !list.data) {
    return (
      <Banner
        kind="expiring"
        action={
          <Button variant="secondary" onClick={list.reload}>
            {t("retry")}
          </Button>
        }
      >
        {t("loadError")}
      </Banner>
    );
  }

  const items = (list.data?.intents ?? []).filter((it) => it.status !== "discarded");
  const limit = list.data?.limit ?? null;
  const usedCount = list.data?.used_count ?? 0;
  const hasSessionGeo = list.data?.has_session_geo ?? false;

  const sendableExpenses = items.filter(
    (it) =>
      it.status === "confirmed" &&
      it.type === "expense" &&
      canSendToChiaMoney(it.data as ExpenseIntentData),
  );
  const showBatchSelection = Boolean(CHIAMONEY_SHARE_URL && sendableExpenses.length >= 2);
  const effectiveSelectedIds = selectedBatchIds.filter((id) =>
    sendableExpenses.some((it) => it.id === id),
  );

  function toggleBatchItem(id: string) {
    setSelectedBatchIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  async function handleSendBatch() {
    const selectedItems = sendableExpenses
      .filter((it) => effectiveSelectedIds.includes(it.id))
      .map((it) => it.data as ExpenseIntentData);
    const batch = formatChiaMoneyBatch(selectedItems, { tz: "Asia/Ho_Chi_Minh" });
    if (!batch.ok) {
      if (batch.error === "too_many_lines" || batch.error === "too_many_chars") {
        toast.show({ tone: "error", message: t("chiaMoneyBatchLimitError") });
      } else if (batch.error === "missing_amount") {
        toast.show({ tone: "error", message: t("chiaMoneyMissingAmount") });
      }
      return;
    }
    await dispatchChiaMoneyText(batch.text, batch.lineCount, batch.warningCodes);
  }

  return (
    <section className="space-y-4 border-t border-line pt-6" data-testid="intents-section">
      <div className="rounded-card border border-line bg-surface p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <h2 className="text-body font-semibold text-ink">{t("heading")}</h2>
            <p className="text-caption text-ink-2">{t("description")}</p>
            {limit !== null ? (
              <p className="text-caption text-ink-3" data-testid="intents-quota-text">
                {t("quotaUsage", { used: usedCount, limit })}
              </p>
            ) : null}
          </div>
          <Button
            variant="secondary"
            disabled={detecting}
            aria-busy={detecting}
            data-testid="intents-detect-btn"
            onClick={() => void handleDetect()}
            className="shrink-0"
          >
            <Send aria-hidden={true} className="size-4" strokeWidth={1.75} />
            {detecting ? t("detecting") : t("detectButton")}
          </Button>
        </div>
      </div>

      {detectError ? (
        <Banner
          kind={detectError.kind === "quota" ? "quota" : "expiring"}
          action={
            detectError.kind === "generic" ? (
              <Button variant="secondary" disabled={detecting} onClick={() => void handleDetect()}>
                {t("retry")}
              </Button>
            ) : undefined
          }
        >
          {detectError.message}
        </Banner>
      ) : null}

      {chiaMoneyFallback && CHIAMONEY_SHARE_URL ? (
        <div
          data-testid="chiamoney-fallback-panel"
          className="space-y-2 rounded-card border border-sen bg-surface-2 p-4"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1">
              <p className="text-small font-medium text-ink">{t("chiaMoneyFallbackGuide")}</p>
              {formatWarningMessages(chiaMoneyFallback.warningCodes).map((msg) => (
                <p key={msg} className="text-caption text-ink-2">
                  {msg}
                </p>
              ))}
            </div>
            <Button
              variant="ghost"
              aria-label={t("dismiss")}
              onClick={() => setChiaMoneyFallback(null)}
            >
              <X aria-hidden={true} className="size-4" strokeWidth={1.75} />
            </Button>
          </div>
          <a
            href={CHIAMONEY_SHARE_URL}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="chiamoney-open-link"
            className="inline-flex min-h-11 items-center gap-2 rounded-control bg-sen px-4 text-small font-semibold text-white hover:opacity-90"
          >
            <ExternalLink aria-hidden={true} className="size-4" strokeWidth={1.75} />
            {t("openChiaMoney")}
          </a>
        </div>
      ) : null}

      {showBatchSelection ? (
        <div
          data-testid="chiamoney-batch-bar"
          className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-surface p-3"
        >
          <span className="text-small text-ink-2">
            {t("batchSelectedCount", { count: effectiveSelectedIds.length })}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              data-testid="chiamoney-select-all-btn"
              onClick={() =>
                setSelectedBatchIds(
                  effectiveSelectedIds.length === sendableExpenses.length
                    ? []
                    : sendableExpenses.map((it) => it.id),
                )
              }
            >
              {effectiveSelectedIds.length === sendableExpenses.length
                ? t("deselectAll")
                : t("selectAll")}
            </Button>
            <Button
              variant="primary"
              disabled={effectiveSelectedIds.length === 0}
              data-testid="chiamoney-batch-btn"
              onClick={() => void handleSendBatch()}
            >
              <Share2 aria-hidden={true} className="size-4" strokeWidth={1.75} />
              {t("sendBatchToChiaMoney", { count: effectiveSelectedIds.length })}
            </Button>
          </div>
        </div>
      ) : null}

      {items.length === 0 ? (
        <div
          className="rounded-card border border-line bg-surface p-5 text-center text-small text-ink-2"
          data-testid="intents-empty"
        >
          {t("empty")}
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <IntentCard
              key={item.id}
              sessionId={detail.id}
              item={item}
              hasSessionGeo={hasSessionGeo}
              sessionGeo={sessionGeo}
              enabledIntegrations={enabledIntegrations}
              chiaMoneyShareUrl={CHIAMONEY_SHARE_URL}
              showBatchCheckbox={showBatchSelection}
              selectedForBatch={effectiveSelectedIds.includes(item.id)}
              onToggleBatch={() => toggleBatchItem(item.id)}
              onSendChiaMoneySingle={handleSendChiaMoneySingle}
              onChanged={list.reload}
            />
          ))}
        </div>
      )}
    </section>
  );
}

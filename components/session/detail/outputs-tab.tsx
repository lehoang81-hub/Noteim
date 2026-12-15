"use client";

import { AlertTriangle, CalendarPlus, Check, Copy, Download, ExternalLink, ListChecks, RefreshCw, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Banner, SkeletonParagraph } from "@/components/ui/feedback";
import { useToast } from "@/components/ui/toast";
import { data, DataError, useData, type SessionDetail } from "@/lib/data";
import { sensitivityOf } from "@/lib/data/sensitivity";
import { shortDate } from "@/lib/format";
import {
  buildGoogleCalendarUrl,
  buildIcs,
  isActionItemDueDateConfirmed,
} from "@/lib/outputs/calendar";
import {
  isActionItemsData,
  type ActionItemsOutputData,
  type OutputKind,
  type SessionOutputRecord,
} from "@/lib/outputs/types";
import { ClinicalOutputsSection } from "./clinical-outputs-section";
import { LegalOutputsSection } from "./legal-outputs-section";
import { KtsOutputsSection } from "./kts-outputs-section";
import { StudyOutputsSection } from "./study-outputs-section";
import { IntentsSection } from "./intents-section";
import { MeetingMinutesSection } from "./meeting-minutes-section";

function recordCalendarExport(sessionId: string, method: "ics" | "google", count = 1) {
  void fetch(`/api/data/sessions/${encodeURIComponent(sessionId)}/outputs/calendar-export`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ method, count }),
  }).catch(() => undefined);
}

function formatActionItemsAsText(
  items: ActionItemsOutputData["items"],
  labels: { owner: string; dueDate: string; needsConfirmation: string },
): string {
  return items
    .map((item, idx) => {
      const ownerText = item.owner ?? labels.needsConfirmation;
      const dueText = item.due_date ?? labels.needsConfirmation;
      return `${idx + 1}. ${item.task}\n   ${labels.owner}: ${ownerText}\n   ${labels.dueDate}: ${dueText}`;
    })
    .join("\n");
}

function formatIsoDateDdMmYyyy(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function OutputsTab({
  detail,
  canPlay,
  onSeek,
}: {
  detail: SessionDetail;
  canPlay?: boolean;
  onSeek?: (sec: number) => void;
}) {
  const t = useTranslations("outputs");
  const locale = useLocale();
  const toast = useToast();

  const me = useData(() => data.account.me(), []);
  const isSample = detail.is_sample === true;
  // P3-01: mức nhạy cảm đọc qua MỘT module (client = "Buổi khách hàng của studio")
  const isClinicalSession = sensitivityOf(detail) === "medical";
  const isLegalSession = sensitivityOf(detail) === "privileged";
  const isClientSession = sensitivityOf(detail) === "client";
  // P2-01: Buổi học = buổi thường dùng mẫu hệ thống `student_lecture` (KHÔNG thêm cột)
  const isStudySession = detail.template_id === "student_lecture";
  // P2-01: buổi học mô phỏng (is_sample) vẫn tạo được gói học tập — đặc tả P2 mục 13
  // "nút thử bằng buổi mẫu" trên /study-intro; bác sĩ/luật sư giữ nguyên luật cũ.
  // P-DEMO: buổi khách hàng mô phỏng (Gói KTS) cũng tạo được hồ sơ nhu cầu — nút
  // "thử bằng buổi mẫu" của /kts-intro và nút nạp mẫu trong Cài đặt (khuôn P2-01).
  const outputsBlockedBySample =
    isSample && !isClinicalSession && !isLegalSession && !isStudySession && !isClientSession;
  const list = useData(
    () =>
      outputsBlockedBySample
        ? Promise.resolve({ outputs: [], limit: null, used_count: 0 })
        : data.sessions.listOutputs(detail.id),
    [detail.id, outputsBlockedBySample],
  );

  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<{ kind: "quota" | "generic"; message: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmingKey, setConfirmingKey] = useState<string | null>(null);

  async function handleGenerate(kind: OutputKind) {
    if (generating || outputsBlockedBySample) return;
    setGenerating(true);
    setGenError(null);
    try {
      const res = await data.sessions.createOutput(detail.id, kind);
      if (res.output.status === "failed") {
        setGenError({ kind: "generic", message: t("generateFailed") });
      } else {
        toast.show({
          tone: "success",
          message: res.cached ? t("cachedToast") : t("createdToast"),
        });
      }
      list.reload();
    } catch (err) {
      if (err instanceof DataError && err.code === "quota_exceeded") {
        setGenError({ kind: "quota", message: t("quotaExceeded") });
      } else {
        setGenError({ kind: "generic", message: t("generateFailed") });
      }
    } finally {
      setGenerating(false);
    }
  }

  async function handleCopy(out: SessionOutputRecord) {
    if (!isActionItemsData(out.kind, out.data)) return;
    const text = formatActionItemsAsText(out.data.items, {
      owner: t("ownerLabel"),
      dueDate: t("dueDateLabel"),
      needsConfirmation: t("needsConfirmation"),
    });
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(out.id);
      toast.show({ tone: "success", message: t("copiedToast") });
      setTimeout(() => setCopiedId((cur) => (cur === out.id ? null : cur)), 2000);
    } catch {
      toast.show({ tone: "error", message: t("copyFailed") });
    }
  }

  async function handleDelete(outputId: string) {
    if (deletingId) return;
    setDeletingId(outputId);
    try {
      await data.sessions.deleteOutput(detail.id, outputId);
      toast.show({ tone: "success", message: t("deletedToast") });
      list.reload();
    } catch {
      toast.show({ tone: "error", message: t("deleteFailed") });
    } finally {
      setDeletingId(null);
    }
  }

  async function handleConfirmDueDate(outputId: string, itemIndex: number) {
    const key = `${outputId}:${itemIndex}`;
    if (confirmingKey) return;
    setConfirmingKey(key);
    try {
      await data.sessions.confirmOutputItemDueDate(detail.id, outputId, itemIndex);
      toast.show({ tone: "success", message: t("dueDateConfirmedToast") });
      list.reload();
    } catch {
      toast.show({ tone: "error", message: t("dueDateConfirmFailed") });
    } finally {
      setConfirmingKey(null);
    }
  }

  if (outputsBlockedBySample) {
    return (
      <div className="rounded-card border border-line bg-surface p-5 text-small text-ink-2">
        {t("sampleUnavailable")}
      </div>
    );
  }

  if (list.initialLoading) {
    return (
      <div aria-busy={true} className="space-y-4">
        <SkeletonParagraph lines={4} />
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

  const outputs = list.data?.outputs ?? [];
  const actionItemOutputs = outputs.filter((o) => o.kind === "action_items");
  const minutesOutputs = outputs.filter((o) => o.kind === "meeting_minutes");
  const soapOutputs = outputs.filter((o) => o.kind === "soap_note");
  const instructionsOutputs = outputs.filter((o) => o.kind === "patient_instructions");
  const legalMinutesOutputs = outputs.filter((o) => o.kind === "legal_minutes");
  const legalLetterOutputs = outputs.filter((o) => o.kind === "client_letter");
  const legalLedgerOutputs = outputs.filter((o) => o.kind === "deadline_ledger");
  const needsProfileOutputs = outputs.filter((o) => o.kind === "needs_profile");
  const studyPackOutputs = outputs.filter((o) => o.kind === "study_pack");
  const limit = list.data?.limit ?? null;
  const usedCount = list.data?.used_count ?? 0;

  return (
    <div className="space-y-4" data-testid="outputs-tab-panel">
      {isClinicalSession && me.data?.doctor_beta_eligible ? (
        <ClinicalOutputsSection
          detail={detail}
          soapOutputs={soapOutputs}
          instructionsOutputs={instructionsOutputs}
          canPlay={canPlay}
          onSeek={onSeek}
          onChanged={list.reload}
          onDelete={handleDelete}
          deletingId={deletingId}
        />
      ) : null}

      {isLegalSession && me.data?.lawyer_beta_eligible ? (
        <LegalOutputsSection
          detail={detail}
          minutesOutputs={legalMinutesOutputs}
          letterOutputs={legalLetterOutputs}
          ledgerOutputs={legalLedgerOutputs}
          canPlay={canPlay}
          onSeek={onSeek}
          onChanged={list.reload}
          onDelete={handleDelete}
          deletingId={deletingId}
        />
      ) : null}

      {isClientSession && me.data?.kts_beta_eligible ? (
        <KtsOutputsSection
          detail={detail}
          needsOutputs={needsProfileOutputs}
          canPlay={canPlay}
          onSeek={onSeek}
          onChanged={list.reload}
          onDelete={handleDelete}
          deletingId={deletingId}
          generating={generating}
          onGenerate={() => void handleGenerate("needs_profile")}
        />
      ) : null}

      {isStudySession && me.data?.student_beta_eligible ? (
        <StudyOutputsSection
          detail={detail}
          studyOutputs={studyPackOutputs}
          canPlay={canPlay}
          onSeek={onSeek}
          onChanged={list.reload}
          onDelete={handleDelete}
          deletingId={deletingId}
          generating={generating}
          onGenerate={() => void handleGenerate("study_pack")}
        />
      ) : null}

      <div className="rounded-card border border-line bg-surface p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <h2 className="text-body font-semibold text-ink">{t("heading")}</h2>
            <p className="text-caption text-ink-2">{t("description")}</p>
            {limit !== null ? (
              <p className="text-caption text-ink-3" data-testid="outputs-quota-text">
                {t("quotaUsage", { used: usedCount, limit })}
              </p>
            ) : null}
          </div>
          <Button
            variant="primary"
            disabled={generating}
            aria-busy={generating}
            data-testid="outputs-generate-action-items"
            onClick={() => void handleGenerate("action_items")}
            className="shrink-0"
          >
            <ListChecks aria-hidden={true} className="size-4" strokeWidth={1.75} />
            {generating ? t("generating") : t("generateActionItems")}
          </Button>
        </div>
      </div>

      {genError ? (
        <Banner
          kind={genError.kind === "quota" ? "quota" : "expiring"}
          action={
            genError.kind === "generic" ? (
              <Button
                variant="secondary"
                disabled={generating}
                data-testid="outputs-retry-btn"
                onClick={() => void handleGenerate("action_items")}
              >
                {t("retry")}
              </Button>
            ) : undefined
          }
        >
          {genError.message}
        </Banner>
      ) : null}

      {actionItemOutputs.length === 0 ? (
        <div
          className="rounded-card border border-line bg-surface p-6 text-center text-small text-ink-2"
          data-testid="outputs-empty"
        >
          {t("empty")}
        </div>
      ) : (
        <div className="space-y-3">
          {actionItemOutputs.map((out) => (
            <article
              key={out.id}
              data-testid="output-card"
              data-output-id={out.id}
              data-output-status={out.status}
              className="rounded-card border border-line bg-surface p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-small font-semibold text-ink">{t("kindActionItems")}</h3>
                    <span
                      className={
                        out.status === "ready"
                          ? "rounded-control bg-surface-2 px-2 py-0.5 text-caption text-ink-2"
                          : out.status === "failed"
                            ? "rounded-control bg-surface-2 px-2 py-0.5 text-caption text-tag-risk"
                            : "rounded-control bg-surface-2 px-2 py-0.5 text-caption text-ink-3"
                      }
                    >
                      {out.status === "ready"
                        ? t("statusReady")
                        : out.status === "failed"
                          ? t("statusFailed")
                          : t("statusPending")}
                    </span>
                  </div>
                  <p className="mt-0.5 text-caption text-ink-3">{shortDate(out.created_at, locale)}</p>
                </div>

                <div className="flex items-center gap-1.5">
                  {out.status === "ready" && isActionItemsData(out.kind, out.data) && out.data.items.length > 0 ? (
                    <Button
                      variant="secondary"
                      data-testid="output-copy-btn"
                      onClick={() => void handleCopy(out)}
                    >
                      {copiedId === out.id ? (
                        <Check aria-hidden={true} className="size-4" strokeWidth={1.75} />
                      ) : (
                        <Copy aria-hidden={true} className="size-4" strokeWidth={1.75} />
                      )}
                      {copiedId === out.id ? t("copied") : t("copy")}
                    </Button>
                  ) : null}
                  {out.status === "failed" ? (
                    <Button
                      variant="secondary"
                      disabled={generating}
                      data-testid="outputs-retry-btn"
                      onClick={() => void handleGenerate(out.kind)}
                    >
                      <RefreshCw aria-hidden={true} className="size-4" strokeWidth={1.75} />
                      {t("retry")}
                    </Button>
                  ) : null}
                  <Button
                    variant="ghost"
                    disabled={deletingId === out.id}
                    aria-label={t("delete")}
                    data-testid="output-delete-btn"
                    onClick={() => void handleDelete(out.id)}
                  >
                    <Trash2 aria-hidden={true} className="size-4 text-ink-3" strokeWidth={1.75} />
                  </Button>
                </div>
              </div>

              {out.status === "failed" ? (
                <div className="mt-3 flex items-start gap-2 text-small text-tag-risk">
                  <AlertTriangle aria-hidden={true} className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
                  <p>{t("failedDetail")}</p>
                </div>
              ) : out.status === "ready" && isActionItemsData(out.kind, out.data) ? (
                out.data.items.length === 0 ? (
                  <p className="mt-3 text-small text-ink-2">{t("noActionItemsFound")}</p>
                ) : (
                  <ul className="mt-3 divide-y divide-line">
                    {out.data.items.map((item, idx) => (
                      <li
                        key={`${out.id}-${idx}`}
                        data-testid="output-action-item"
                        className="py-3 first:pt-0 last:pb-0"
                      >
                        <p className="break-words text-body text-ink">{item.task}</p>
                        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-caption">
                          <span className="inline-flex items-center gap-1.5 text-ink-2">
                            <span className="text-ink-3">{t("ownerLabel")}:</span>
                            {item.owner ? (
                              <span className="font-medium text-ink">{item.owner}</span>
                            ) : (
                              <span
                                data-testid="output-needs-confirmation"
                                className="rounded-control bg-surface-2 px-2 py-0.5 font-medium text-ink-2"
                              >
                                {t("needsConfirmation")}
                              </span>
                            )}
                          </span>

                          <span className="inline-flex flex-wrap items-center gap-1.5 text-ink-2">
                            <span className="text-ink-3">{t("dueDateLabel")}:</span>
                            {item.due_date && item.needs_confirmation.includes("due_date") ? (
                              <span
                                data-testid="output-due-date-confirm-chip"
                                data-resolved-date={item.due_date}
                                className="inline-flex flex-wrap items-center gap-1.5 rounded-control border border-line bg-surface-2 px-2 py-0.5 text-caption text-ink"
                              >
                                <span className="font-medium">
                                  {item.due_text
                                    ? `${item.due_text} → ${formatIsoDateDdMmYyyy(item.due_date)}`
                                    : formatIsoDateDdMmYyyy(item.due_date)}
                                </span>
                                <button
                                  type="button"
                                  data-testid="output-confirm-due-date-btn"
                                  disabled={confirmingKey === `${out.id}:${idx}`}
                                  onClick={() => void handleConfirmDueDate(out.id, idx)}
                                  className="inline-flex min-h-7 items-center gap-1 rounded-control bg-sen px-2 py-0.5 text-caption font-medium text-on-sen hover:opacity-90 disabled:opacity-50"
                                >
                                  <Check aria-hidden={true} className="size-3.5" strokeWidth={2} />
                                  {confirmingKey === `${out.id}:${idx}`
                                    ? t("confirmingDueDate")
                                    : t("confirmDueDate")}
                                </button>
                              </span>
                            ) : item.due_date ? (
                              <span className="font-medium text-ink">{item.due_date}</span>
                            ) : (
                              <span
                                data-testid="output-needs-confirmation"
                                className="rounded-control bg-surface-2 px-2 py-0.5 font-medium text-ink-2"
                              >
                                {item.due_text
                                  ? `${item.due_text} (${t("needsConfirmation")})`
                                  : t("needsConfirmation")}
                              </span>
                            )}
                          </span>

                          {item.needs_confirmation.includes("numbers") ? (
                            <span
                              data-testid="output-needs-confirmation-numbers"
                              className="inline-flex items-center gap-1 rounded-control bg-surface-2 px-2 py-0.5 font-medium text-tag-risk"
                            >
                              <AlertTriangle aria-hidden={true} className="size-3.5" strokeWidth={1.75} />
                              {t("numbersNeedConfirmation")}
                            </span>
                          ) : null}

                          {item.needs_confirmation.includes("recipient") ? (
                            <span
                              data-testid="output-needs-confirmation-recipient"
                              className="inline-flex items-center gap-1 rounded-control bg-surface-2 px-2 py-0.5 font-medium text-tag-pending"
                            >
                              <AlertTriangle aria-hidden={true} className="size-3.5" strokeWidth={1.75} />
                              {t("recipientNeedsConfirmation")}
                            </span>
                          ) : null}
                        </div>

                        {isActionItemDueDateConfirmed(item) ? (
                          <CalendarActionRow
                            sessionId={detail.id}
                            task={item.task}
                            owner={item.owner}
                            dueDate={item.due_date}
                          />
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )
              ) : null}
            </article>
          ))}
        </div>
      )}

      <MeetingMinutesSection
        detail={detail}
        minutesOutputs={minutesOutputs}
        onChanged={list.reload}
        onDelete={handleDelete}
        deletingId={deletingId}
      />

      <IntentsSection detail={detail} />
    </div>
  );
}

function CalendarActionRow({
  sessionId,
  task,
  owner,
  dueDate,
}: {
  sessionId: string;
  task: string;
  owner: string | null;
  dueDate: string;
}) {
  const t = useTranslations("outputs");
  const toast = useToast();
  const [open, setOpen] = useState(false);

  const googleUrl = buildGoogleCalendarUrl({ task, owner, due_date: dueDate });

  function handleDownloadIcs() {
    try {
      const icsContent = buildIcs({ task, owner, due_date: dueDate });
      const blob = new Blob([icsContent], { type: "text/calendar;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `noteim-${dueDate}.ics`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      recordCalendarExport(sessionId, "ics", 1);
      toast.show({ tone: "success", message: t("calendarIcsDownloaded") });
    } catch {
      toast.show({ tone: "error", message: t("calendarExportError") });
    }
  }

  return (
    <div className="mt-2.5" data-testid="calendar-action-row">
      <Button
        variant="ghost"
        data-testid="calendar-add-toggle"
        onClick={() => setOpen((v) => !v)}
        className="h-9 px-2.5 text-caption"
      >
        <CalendarPlus aria-hidden={true} className="size-4 text-sen" strokeWidth={1.75} />
        {t("addToCalendar")}
      </Button>

      {open ? (
        <div
          data-testid="calendar-options-panel"
          className="mt-2 space-y-2 rounded-control border border-line bg-surface-2 p-3"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              data-testid="calendar-download-ics"
              onClick={handleDownloadIcs}
            >
              <Download aria-hidden={true} className="size-4" strokeWidth={1.75} />
              {t("downloadIcs")}
            </Button>
            <a
              href={googleUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="calendar-open-google"
              onClick={() => recordCalendarExport(sessionId, "google", 1)}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-control border border-line bg-surface px-3 text-small font-medium text-ink hover:bg-bg"
            >
              <ExternalLink aria-hidden={true} className="size-4 text-sen" strokeWidth={1.75} />
              {t("openGoogleCalendar")}
            </a>
          </div>
          <p className="text-caption text-ink-3" data-testid="calendar-google-note">
            {t("googleCalendarPrivacyNote")}
          </p>
        </div>
      ) : null}
    </div>
  );
}

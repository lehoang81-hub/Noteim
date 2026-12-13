"use client";

import {
  AlertTriangle,
  CalendarPlus,
  Check,
  Download,
  Pencil,
  Play,
  RefreshCw,
  Share2,
  Scale,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Banner } from "@/components/ui/feedback";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import { data, DataError, useData, type SessionDetail } from "@/lib/data";
import { downloadSessionDocx } from "@/lib/export/docx/download-client";
import {
  buildDeadlineLedgerIcs,
  formatClientLetterText,
  isDeadlineConfirmed,
} from "@/lib/outputs/legal-share";
import {
  isClientLetterData,
  isDeadlineLedgerData,
  isLegalMinutesData,
  type ClientLetterOutputData,
  type ConfirmationField,
  type DeadlineLedgerOutputData,
  type LegalBullet,
  type LegalMinutesOutputData,
  type SessionOutputRecord,
} from "@/lib/outputs/types";

function recordLegalShare(sessionId: string, method: "web_share" | "clipboard" | "ics") {
  void fetch(`/api/data/sessions/${encodeURIComponent(sessionId)}/outputs/legal-share`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ method }),
  }).catch(() => undefined);
}

function formatSecShort(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

function formatIsoDdMmYyyy(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

type MinutesSectionKey =
  | "case_info"
  | "matter_summary"
  | "client_questions"
  | "advice_given"
  | "documents_mentioned";

export function LegalOutputsSection({
  detail,
  minutesOutputs,
  letterOutputs,
  ledgerOutputs,
  canPlay,
  onSeek,
  onChanged,
  onDelete,
  deletingId,
}: {
  detail: SessionDetail;
  minutesOutputs: SessionOutputRecord[];
  letterOutputs: SessionOutputRecord[];
  ledgerOutputs: SessionOutputRecord[];
  canPlay?: boolean;
  onSeek?: (sec: number) => void;
  onChanged: () => void;
  onDelete: (outputId: string) => Promise<void>;
  deletingId: string | null;
}) {
  const t = useTranslations("legalOut");
  const toast = useToast();

  const me = useData(() => data.account.me(), []);
  const transcript = useData(() => data.sessions.getTranscript(detail.id), [detail.id]);

  const segStartMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const seg of transcript.data ?? []) {
      map.set(seg.id, seg.start_sec);
    }
    return map;
  }, [transcript.data]);

  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<{ kind: "quota" | "generic"; message: string } | null>(null);
  const [exportingKind, setExportingKind] = useState<"legal_minutes" | "client_letter" | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [reviewing, setReviewing] = useState(false);

  // Sửa 1 ý trong biên bản
  const [editingMinutes, setEditingMinutes] = useState<{
    outputId: string;
    section: MinutesSectionKey;
    index: number;
    value: string;
  } | null>(null);
  // Sửa 1 đoạn thư
  const [editingLetter, setEditingLetter] = useState<{ outputId: string; index: number; value: string } | null>(null);
  // Sửa 1 việc cần làm
  const [editingTask, setEditingTask] = useState<{ outputId: string; index: number; value: string } | null>(null);

  // Ngày tự chọn + xác nhận hạn trong sổ hạn
  const [confirmingEntry, setConfirmingEntry] = useState<{ outputId: string; index: number } | null>(null);
  const [manualDeadlineDate, setManualDeadlineDate] = useState("");
  const [confirmingDeadline, setConfirmingDeadline] = useState(false);

  const lawyerName = me.data?.lawyer_prefs?.lawyer_display_name ?? null;
  const latestMinutes = minutesOutputs[0] ?? null;
  const latestLetter = letterOutputs[0] ?? null;
  const latestLedger = ledgerOutputs[0] ?? null;

  function findFirstStartSec(sourceIds: string[]): number | null {
    for (const id of sourceIds) {
      const sec = segStartMap.get(id);
      if (typeof sec === "number") return sec;
    }
    return null;
  }

  function ListenButton({ sourceIds }: { sourceIds: string[] }) {
    const startSec = findFirstStartSec(sourceIds);
    if (startSec === null || !canPlay || !onSeek) return null;
    return (
      <button
        type="button"
        data-testid="legal-play-source"
        data-start-sec={startSec}
        onClick={() => onSeek(startSec)}
        className="inline-flex min-h-8 items-center gap-1 rounded-control px-2 text-caption text-sen underline-offset-2 hover:bg-surface-2 hover:underline"
      >
        <Play aria-hidden={true} className="size-3" strokeWidth={2} />
        <span>{t("listenAt", { time: formatSecShort(startSec) })}</span>
      </button>
    );
  }

  function ConfirmationChips({ fields }: { fields: ConfirmationField[] }) {
    if (!fields.length) return null;
    return (
      <span className="flex flex-wrap gap-1.5">
        {fields.map((f) => (
          <span
            key={f}
            data-testid="legal-needs-confirmation"
            data-confirmation-field={f}
            className="inline-flex items-center rounded-pill border border-tag-pending/40 bg-tag-pending/10 px-2 py-0.5 text-caption font-medium text-ink"
          >
            <AlertTriangle aria-hidden={true} className="mr-1 size-3 text-tag-pending" strokeWidth={2} />
            {confirmationLabel(f)}
          </span>
        ))}
      </span>
    );
  }

  function confirmationLabel(field: ConfirmationField): string {
    switch (field) {
      case "numbers":
        return t("confirmNumbers");
      case "party":
        return t("confirmParty");
      case "deadline":
        return t("confirmDeadline");
      case "document":
        return t("confirmDocument");
      default:
        return t("needsConfirmation");
    }
  }

  async function handleGenerateBundle() {
    if (generating) return;
    setGenerating(true);
    setGenError(null);
    try {
      const res = await data.sessions.createOutput(detail.id, "legal_minutes");
      if (res.output.status === "failed") {
        setGenError({ kind: "generic", message: t("generateFailed") });
      } else {
        toast.show({
          tone: "success",
          message: res.cached ? t("cachedToast") : t("createdToast"),
        });
      }
    } catch (err) {
      if (err instanceof DataError && err.code === "quota_exceeded") {
        setGenError({ kind: "quota", message: t("quotaExceeded") });
      } else {
        setGenError({ kind: "generic", message: t("generateFailed") });
      }
    } finally {
      setGenerating(false);
      onChanged();
    }
  }

  async function saveMinutesData(outputId: string, next: LegalMinutesOutputData, successMsg?: string) {
    setSavingEdit(true);
    try {
      await data.sessions.updateLegalOutput(detail.id, outputId, { action: "update_legal_minutes", data: next });
      if (successMsg) toast.show({ tone: "success", message: successMsg });
    } catch {
      toast.show({ tone: "error", message: t("saveFailed") });
    } finally {
      setSavingEdit(false);
      onChanged();
    }
  }

  async function saveLetterData(outputId: string, next: ClientLetterOutputData, successMsg?: string) {
    setSavingEdit(true);
    try {
      await data.sessions.updateLegalOutput(detail.id, outputId, {
        action: "update_client_letter",
        data: next,
      });
      if (successMsg) toast.show({ tone: "success", message: successMsg });
    } catch {
      toast.show({ tone: "error", message: t("saveFailed") });
    } finally {
      setSavingEdit(false);
      onChanged();
    }
  }

  async function handleMarkReviewed(outputId: string) {
    setReviewing(true);
    try {
      await data.sessions.updateLegalOutput(detail.id, outputId, { action: "mark_minutes_reviewed" });
      toast.show({ tone: "success", message: t("reviewedDone") });
    } catch {
      toast.show({ tone: "error", message: t("saveFailed") });
    } finally {
      setReviewing(false);
      onChanged();
    }
  }

  async function handleConfirmDeadline(outputId: string, index: number, currentIso: string | null) {
    setConfirmingDeadline(true);
    try {
      await data.sessions.updateLegalOutput(detail.id, outputId, {
        action: "confirm_deadline_entry",
        entry_index: index,
        ...(manualDeadlineDate ? { date_iso: manualDeadlineDate } : currentIso ? { date_iso: currentIso } : {}),
      });
      toast.show({ tone: "success", message: t("deadlineConfirmedToast") });
      setConfirmingEntry(null);
      setManualDeadlineDate("");
    } catch {
      toast.show({ tone: "error", message: t("deadlineConfirmFailed") });
    } finally {
      setConfirmingDeadline(false);
      onChanged();
    }
  }

  async function handleExportDocx(kind: "legal_minutes" | "client_letter", outputId: string | null) {
    if (exportingKind) return;
    setExportingKind(kind);
    try {
      await downloadSessionDocx(detail.id, kind, outputId ?? undefined);
      toast.show({ tone: "success", message: t("docxDownloaded") });
    } catch {
      toast.show({ tone: "error", message: t("docxFailed") });
    } finally {
      setExportingKind(null);
    }
  }

  async function handleShareLetter() {
    if (!latestLetter || !isClientLetterData(latestLetter.kind, latestLetter.data)) return;
    const text = formatClientLetterText(latestLetter.data, { lawyerName });
    try {
      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        await navigator.share({ title: "Thư tóm tắt buổi làm việc", text });
        recordLegalShare(detail.id, "web_share");
        toast.show({ tone: "success", message: t("sharedToast") });
      } else {
        await navigator.clipboard.writeText(text);
        recordLegalShare(detail.id, "clipboard");
        toast.show({ tone: "success", message: t("copiedForZaloToast") });
      }
    } catch {
      toast.show({ tone: "error", message: t("shareFailed") });
    }
  }

  function handleDownloadLedgerIcs() {
    if (!ledgerData) return;
    try {
      const ics = buildDeadlineLedgerIcs(ledgerData);
      if (!ics) {
        toast.show({ tone: "error", message: t("icsFailed") });
        return;
      }
      const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `so-han-${detail.id.slice(0, 8)}.ics`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      recordLegalShare(detail.id, "ics");
      toast.show({ tone: "success", message: t("icsDownloaded") });
    } catch {
      toast.show({ tone: "error", message: t("icsFailed") });
    }
  }

  const anyReady = latestMinutes?.status === "ready" || latestLetter?.status === "ready" || latestLedger?.status === "ready";

  const minutesData =
    latestMinutes && latestMinutes.status === "ready" && isLegalMinutesData(latestMinutes.kind, latestMinutes.data)
      ? latestMinutes.data
      : null;
  const letterData =
    latestLetter && latestLetter.status === "ready" && isClientLetterData(latestLetter.kind, latestLetter.data)
      ? latestLetter.data
      : null;
  const ledgerData =
    latestLedger && latestLedger.status === "ready" && isDeadlineLedgerData(latestLedger.kind, latestLedger.data)
      ? latestLedger.data
      : null;

  return (
    <section className="mt-4 space-y-4" data-testid="legal-outputs-section">
      {/* Bảng sinh bản nháp */}
      <div className="rounded-block border border-line bg-surface p-4">
        <div className="flex items-start gap-3">
          <Scale aria-hidden={true} className="mt-0.5 size-5 shrink-0 text-sen" strokeWidth={1.75} />
          <div className="flex-1">
            <h3 className="text-body font-semibold text-ink">{t("heading")}</h3>
            <p className="mt-0.5 text-caption text-ink-3">{t("description")}</p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            data-testid="legal-generate-btn"
            loading={generating}
            disabled={generating}
            onClick={() => void handleGenerateBundle()}
          >
            {generating ? t("generating") : anyReady ? t("regenerate") : t("generate")}
          </Button>
        </div>
        <p data-testid="legal-disclaimer" className="mt-3 rounded-control border border-line bg-surface-2 px-3 py-2 text-caption text-ink-2">
          {t("disclaimer")}
        </p>
        {genError ? (
          <Banner kind="expiring" className="mt-3" data-testid="legal-generate-error">
            {genError.message}
            <Button variant="secondary" className="ml-2 h-8" data-testid="legal-retry-btn" onClick={() => void handleGenerateBundle()}>
              <RefreshCw aria-hidden={true} className="size-4" strokeWidth={1.75} />
              {t("retry")}
            </Button>
          </Banner>
        ) : null}
      </div>

      {/* BIÊN BẢN TƯ VẤN */}
      {latestMinutes ? (
        <div
          className="rounded-block border border-line bg-surface p-4"
          data-testid="legal-minutes-card"
          data-output-id={latestMinutes.id}
          data-output-status={latestMinutes.status}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-body font-semibold text-ink">{t("minutesTitle")}</h4>
            <div className="flex items-center gap-2">
              {latestMinutes.status === "ready" ? (
                <>
                  {isLegalMinutesData(latestMinutes.kind, latestMinutes.data) &&
                  latestMinutes.data.reviewed_by_lawyer ? (
                    <span
                      data-testid="legal-reviewed-badge"
                      className="inline-flex items-center gap-1 rounded-pill border border-sen/40 bg-sen/10 px-2.5 py-0.5 text-caption font-medium text-ink"
                    >
                      <Check aria-hidden={true} className="size-3.5 text-sen" strokeWidth={2} />
                      {t("reviewedBadge")}
                    </span>
                  ) : (
                    <Button
                      variant="secondary"
                      className="h-9"
                      data-testid="legal-review-btn"
                      disabled={reviewing}
                      onClick={() => void handleMarkReviewed(latestMinutes.id)}
                    >
                      {t("reviewBtn")}
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    className="h-9"
                    data-testid="legal-minutes-export-docx"
                    disabled={exportingKind !== null}
                    onClick={() => void handleExportDocx("legal_minutes", latestMinutes.id)}
                  >
                    <Download aria-hidden={true} className="size-4" strokeWidth={1.75} />
                    {exportingKind === "legal_minutes" ? t("exportingDocx") : t("exportDocx")}
                  </Button>
                </>
              ) : null}
              <Button
                variant="ghost"
                className="h-9"
                data-testid="legal-minutes-delete"
                disabled={deletingId === latestMinutes.id}
                onClick={() => void onDelete(latestMinutes.id)}
              >
                <Trash2 aria-hidden={true} className="size-4" strokeWidth={1.75} />
                {t("delete")}
              </Button>
            </div>
          </div>
          <p className="mt-1 text-caption text-ink-2">{t("disclaimer")}</p>

          {latestMinutes.status === "failed" ? (
            <Banner kind="expiring" className="mt-3">
              {t("generateFailed")}
            </Banner>
          ) : null}

          {minutesData ? (
            <div className="mt-3 space-y-4">
              {minutesData.removed_ungrounded_parties.length > 0 ? (
                <p data-testid="legal-removed-parties" className="rounded-control border border-tag-pending/40 bg-tag-pending/10 px-3 py-2 text-caption text-ink">
                  {t("removedUngroundedParties", { names: minutesData.removed_ungrounded_parties.join(", ") })}
                </p>
              ) : null}

              {/* 1. Thông tin vụ việc */}
              <BulletSection
                title={t("secCaseInfo")}
                items={minutesData.case_info}
                testId="legal-case-info"
                editing={editingMinutes}
                setEditing={setEditingMinutes}
                outputId={latestMinutes.id}
                sectionKey="case_info"
                onSaveBullet={saveMinutesData}
                currentData={minutesData}
                ListenButton={ListenButton}
                ConfirmationChips={ConfirmationChips}
                t={t}
              />

              {/* 2. Các bên */}
              <div data-testid="legal-parties">
                <h5 className="text-small font-semibold text-ink">{t("secParties")}</h5>
                {minutesData.parties.length === 0 ? (
                  <p className="mt-1 text-small text-ink-3">{t("notMentioned")}</p>
                ) : (
                  <ul className="mt-1.5 space-y-2">
                    {minutesData.parties.map((p, idx) => (
                      <li key={`${p.name}-${idx}`} className="rounded-control border border-line bg-surface-2 px-3 py-2">
                        <p className="text-small text-ink">
                          <span className="font-medium">{p.name}</span>
                          {p.role ? <span className="text-ink-2"> ({p.role})</span> : null}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          <ListenButton sourceIds={p.source_segment_ids} />
                          <ConfirmationChips fields={p.needs_confirmation} />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* 3-6. Các mục ý */}
              {(
                [
                  ["matter_summary", t("secSummary"), "legal-matter-summary"],
                  ["client_questions", t("secQuestions"), "legal-questions"],
                  ["advice_given", t("secAdvice"), "legal-advice"],
                  ["documents_mentioned", t("secDocuments"), "legal-documents"],
                ] as Array<[MinutesSectionKey, string, string]>
              ).map(([key, title, testId]) => (
                <BulletSection
                  key={key}
                  title={title}
                  items={minutesData[key]}
                  testId={testId}
                  editing={editingMinutes}
                  setEditing={setEditingMinutes}
                  outputId={latestMinutes.id}
                  sectionKey={key}
                  onSaveBullet={saveMinutesData}
                  currentData={minutesData}
                  ListenButton={ListenButton}
                  ConfirmationChips={ConfirmationChips}
                  t={t}
                />
              ))}

              {/* 7. Việc cần làm */}
              <div data-testid="legal-tasks">
                <h5 className="text-small font-semibold text-ink">{t("secTasks")}</h5>
                {minutesData.tasks.length === 0 ? (
                  <p className="mt-1 text-small text-ink-3">{t("notMentioned")}</p>
                ) : (
                  <ul className="mt-1.5 space-y-2">
                    {minutesData.tasks.map((task, idx) => {
                      const editingThis =
                        editingTask && editingTask.outputId === latestMinutes.id && editingTask.index === idx;
                      return (
                        <li key={idx} className="rounded-control border border-line bg-surface-2 px-3 py-2">
                          {editingThis ? (
                            <div className="space-y-2">
                              <textarea
                                data-testid="legal-edit-input"
                                value={editingTask.value}
                                onChange={(e) => setEditingTask({ ...editingTask, value: e.target.value })}
                                className="min-h-16 w-full rounded-control border border-line bg-surface px-2.5 py-2 text-small text-ink focus:border-dien focus-visible:outline-none"
                              />
                              <div className="flex gap-2">
                                <Button
                                  variant="primary"
                                  className="h-9"
                                  data-testid="legal-edit-save"
                                  disabled={savingEdit}
                                  onClick={() => {
                                    const nextTasks = minutesData.tasks.map((x, i) =>
                                      i === idx
                                        ? { ...x, task: editingTask.value.trim() || null, needs_confirmation: [], edited: true }
                                        : x,
                                    );
                                    void saveMinutesData(
                                      latestMinutes.id,
                                      { ...minutesData, tasks: nextTasks },
                                      t("savedToast"),
                                    ).then(() => setEditingTask(null));
                                  }}
                                >
                                  {t("save")}
                                </Button>
                                <Button variant="secondary" className="h-9" data-testid="legal-edit-cancel" onClick={() => setEditingTask(null)}>
                                  {t("cancel")}
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <p className="text-small text-ink">
                                {task.task?.trim() ? (
                                  <>
                                    {task.task}
                                    {task.edited ? (
                                      <span className="ml-1.5 inline-flex rounded-pill border border-line bg-surface px-1.5 text-caption text-ink-3">
                                        {t("editedTag")}
                                      </span>
                                    ) : null}
                                  </>
                                ) : (
                                  <span className="font-medium text-tag-risk">{t("needsLawyerCheckFromAudio")}</span>
                                )}
                                {task.owner ? <span className="text-ink-2"> — {task.owner}</span> : null}
                              </p>
                              <div className="mt-1 flex flex-wrap items-center gap-2">
                                <ListenButton sourceIds={task.source_segment_ids} />
                                <ConfirmationChips fields={task.needs_confirmation} />
                                <button
                                  type="button"
                                  data-testid="legal-edit-item"
                                  onClick={() => setEditingTask({ outputId: latestMinutes.id, index: idx, value: task.task ?? "" })}
                                  className="inline-flex min-h-8 items-center gap-1 rounded-control px-2 text-caption text-ink-2 hover:bg-surface hover:text-ink"
                                >
                                  <Pencil aria-hidden={true} className="size-3" strokeWidth={2} />
                                  {t("editItem")}
                                </button>
                              </div>
                            </>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {/* Cờ rủi ro */}
              {minutesData.risk_flags.length > 0 ? (
                <div data-testid="legal-risk-flags" className="rounded-control border border-tag-risk/40 bg-tag-risk/10 px-3 py-2.5">
                  <p className="text-small font-semibold text-ink">{t("riskTitle")}</p>
                  <ul className="mt-1.5 space-y-1.5">
                    {minutesData.risk_flags.map((r, idx) => (
                      <li key={idx} className="text-small text-ink-2">
                        <span className="italic">&ldquo;{r.quote}&rdquo;</span>
                        <div className="mt-0.5">
                          <ListenButton sourceIds={r.source_segment_ids} />
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* THƯ GỬI KHÁCH */}
      {latestLetter ? (
        <div
          className="rounded-block border border-line bg-surface p-4"
          data-testid="legal-letter-card"
          data-output-id={latestLetter.id}
          data-output-status={latestLetter.status}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-body font-semibold text-ink">{t("letterTitle")}</h4>
            <div className="flex items-center gap-2">
              {latestLetter.status === "ready" ? (
                <>
                  <Button variant="secondary" className="h-9" data-testid="legal-share-letter" onClick={() => void handleShareLetter()}>
                    <Share2 aria-hidden={true} className="size-4" strokeWidth={1.75} />
                    {t("shareLetter")}
                  </Button>
                  <Button
                    variant="secondary"
                    className="h-9"
                    data-testid="legal-letter-export-docx"
                    disabled={exportingKind !== null}
                    onClick={() => void handleExportDocx("client_letter", latestLetter.id)}
                  >
                    <Download aria-hidden={true} className="size-4" strokeWidth={1.75} />
                    {exportingKind === "client_letter" ? t("exportingDocx") : t("exportDocx")}
                  </Button>
                </>
              ) : null}
              <Button variant="ghost" className="h-9" data-testid="legal-letter-delete" disabled={deletingId === latestLetter.id} onClick={() => void onDelete(latestLetter.id)}>
                <Trash2 aria-hidden={true} className="size-4" strokeWidth={1.75} />
                {t("delete")}
              </Button>
            </div>
          </div>
          <p className="mt-1 text-caption text-ink-2">{t("disclaimer")}</p>

          {latestLetter.status === "failed" ? (
            <Banner kind="expiring" className="mt-3">
              {t("generateFailed")}
            </Banner>
          ) : null}

          {letterData ? (
            <div className="mt-3 space-y-2">
              {letterData.greeting ? (
                <p className="text-small text-ink" data-testid="legal-letter-greeting">
                  {letterData.greeting}
                </p>
              ) : null}
              {letterData.paragraphs.map((p, idx) => {
                const editingThis = editingLetter && editingLetter.outputId === latestLetter.id && editingLetter.index === idx;
                return (
                  <div key={idx} className="rounded-control border border-line bg-surface-2 px-3 py-2">
                    {editingThis ? (
                      <div className="space-y-2">
                        <textarea
                          data-testid="legal-letter-edit-input"
                          value={editingLetter.value}
                          onChange={(e) => setEditingLetter({ ...editingLetter, value: e.target.value })}
                          className="min-h-20 w-full rounded-control border border-line bg-surface px-2.5 py-2 text-small text-ink focus:border-dien focus-visible:outline-none"
                        />
                        <div className="flex gap-2">
                          <Button
                            variant="primary"
                            className="h-9"
                            data-testid="legal-letter-edit-save"
                            disabled={savingEdit}
                            onClick={() => {
                              const nextParagraphs = letterData.paragraphs.map((x, i) =>
                                i === idx ? { ...x, text: editingLetter.value.trim() || null, needs_confirmation: [], edited: true } : x,
                              );
                              void saveLetterData(
                                latestLetter.id,
                                { ...letterData, paragraphs: nextParagraphs },
                                t("savedToast"),
                              ).then(() => setEditingLetter(null));
                            }}
                          >
                            {t("save")}
                          </Button>
                          <Button variant="secondary" className="h-9" data-testid="legal-letter-edit-cancel" onClick={() => setEditingLetter(null)}>
                            {t("cancel")}
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <p className="text-small text-ink">
                          {p.text?.trim() ? (
                            <>
                              {p.text}
                              {p.edited ? (
                                <span className="ml-1.5 inline-flex rounded-pill border border-line bg-surface px-1.5 text-caption text-ink-3">
                                  {t("editedTag")}
                                </span>
                              ) : null}
                            </>
                          ) : (
                            <span className="font-medium text-tag-risk">{t("needsLawyerCheckFromAudio")}</span>
                          )}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          <ListenButton sourceIds={p.source_segment_ids} />
                          <ConfirmationChips fields={p.needs_confirmation} />
                          <button
                            type="button"
                            data-testid="legal-letter-edit-item"
                            onClick={() => setEditingLetter({ outputId: latestLetter.id, index: idx, value: p.text ?? "" })}
                            className="inline-flex min-h-8 items-center gap-1 rounded-control px-2 text-caption text-ink-2 hover:bg-surface hover:text-ink"
                          >
                            <Pencil aria-hidden={true} className="size-3" strokeWidth={2} />
                            {t("editItem")}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
              {letterData.paragraphs.length === 0 ? (
                <p className="text-small text-ink-3">{t("notMentioned")}</p>
              ) : null}
              {letterData.preparations.length > 0 ? (
                <div data-testid="legal-preparations" className="mt-2">
                  <h5 className="text-small font-semibold text-ink">{t("secPreparations")}</h5>
                  <ul className="mt-1.5 space-y-1.5">
                    {letterData.preparations.map((p, idx) => (
                      <li key={idx} className="text-small text-ink-2">
                        {p.text?.trim() ? p.text : <span className="font-medium text-tag-risk">{t("needsLawyerCheckFromAudio")}</span>}
                        <div className="mt-0.5 flex flex-wrap items-center gap-2">
                          <ListenButton sourceIds={p.source_segment_ids} />
                          <ConfirmationChips fields={p.needs_confirmation} />
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* SỔ HẠN */}
      {latestLedger ? (
        <div
          className="rounded-block border border-line bg-surface p-4"
          data-testid="legal-ledger-card"
          data-output-id={latestLedger.id}
          data-output-status={latestLedger.status}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-body font-semibold text-ink">{t("ledgerTitle")}</h4>
            {latestLedger.status === "ready" ? (
              <Button
                variant="secondary"
                className="h-9"
                data-testid="legal-ledger-ics-btn"
                disabled={!ledgerData || !ledgerData.entries.some((e) => isDeadlineConfirmed(e))}
                onClick={handleDownloadLedgerIcs}
              >
                <CalendarPlus aria-hidden={true} className="size-4" strokeWidth={1.75} />
                {t("downloadLedgerIcs")}
              </Button>
            ) : null}
          </div>
          <p className="mt-1 text-caption text-ink-2">{t("disclaimer")}</p>
          {latestLedger.status === "failed" ? (
            <Banner kind="expiring" className="mt-3">
              {t("generateFailed")}
            </Banner>
          ) : null}
          {ledgerData ? (
            <ul className="mt-3 space-y-2">
              {ledgerData.entries.map((entry, idx) => {
                const isConfirmed = isDeadlineConfirmed(entry);
                const isEditingConfirm = confirmingEntry && confirmingEntry.outputId === latestLedger.id && confirmingEntry.index === idx;
                return (
                  <li key={idx} className="rounded-control border border-line bg-surface-2 px-3 py-2" data-testid="legal-ledger-entry" data-confirmed={isConfirmed ? "true" : "false"}>
                    <p className="text-small text-ink">
                      {entry.obligation?.trim() ? (
                        entry.obligation
                      ) : (
                        <span className="font-medium text-tag-risk">{t("needsLawyerCheckFromAudio")}</span>
                      )}
                    </p>
                    <p className="mt-1 text-caption text-ink-2">
                      {entry.owner ? <span>{t("ledgerOwner", { owner: entry.owner })}. </span> : null}
                      {entry.deadline_text ? (
                        <span>
                          {t("ledgerDeadline")}: {entry.deadline_text}
                          {entry.deadline_iso ? ` (${formatIsoDdMmYyyy(entry.deadline_iso)})` : ""}
                        </span>
                      ) : (
                        <span className="font-medium text-tag-pending">{t("ledgerNoDate")}</span>
                      )}
                      {isConfirmed ? (
                        <span className="ml-1.5 inline-flex items-center rounded-pill border border-sen/40 bg-sen/10 px-1.5 text-caption font-medium text-ink" data-testid="legal-ledger-confirmed">
                          <Check aria-hidden={true} className="mr-0.5 size-3 text-sen" strokeWidth={2} />
                          {t("deadlineConfirmedTag")}
                        </span>
                      ) : null}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <ListenButton sourceIds={entry.source_segment_ids} />
                      <ConfirmationChips fields={entry.needs_confirmation} />
                      {!isConfirmed ? (
                        <button
                          type="button"
                          data-testid="legal-ledger-confirm-btn"
                          onClick={() => {
                            setConfirmingEntry({ outputId: latestLedger.id, index: idx });
                            setManualDeadlineDate(entry.deadline_iso ?? "");
                          }}
                          className="inline-flex min-h-8 items-center gap-1 rounded-control px-2 text-caption text-sen underline-offset-2 hover:bg-surface hover:underline"
                        >
                          <Check aria-hidden={true} className="size-3" strokeWidth={2} />
                          {t("confirmDeadlineBtn")}
                        </button>
                      ) : null}
                    </div>
                    {isEditingConfirm ? (
                      <div className="mt-2 flex flex-wrap items-end gap-2 border-t border-line pt-2">
                        <label className="text-caption text-ink-2">
                          {t("confirmDateLabel")}
                          <input
                            type="date"
                            data-testid="legal-ledger-date-input"
                            value={manualDeadlineDate}
                            onChange={(e) => setManualDeadlineDate(e.target.value)}
                            className="mt-0.5 block h-10 rounded-control border border-line bg-surface px-2.5 text-small text-ink focus:border-dien focus-visible:outline-none"
                          />
                        </label>
                        <Button
                          variant="primary"
                          className="h-9"
                          data-testid="legal-ledger-confirm-save"
                          disabled={confirmingDeadline || !/^\d{4}-\d{2}-\d{2}$/.test(manualDeadlineDate)}
                          onClick={() => void handleConfirmDeadline(latestLedger.id, idx, entry.deadline_iso)}
                        >
                          {t("confirmDateSave")}
                        </Button>
                        <Button variant="secondary" className="h-9" data-testid="legal-ledger-confirm-cancel" onClick={() => setConfirmingEntry(null)}>
                          {t("cancel")}
                        </Button>
                      </div>
                    ) : null}
                  </li>
                );
              })}
              {ledgerData.entries.length === 0 ? <p className="text-small text-ink-3">{t("notMentioned")}</p> : null}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/* ---------- Phần ý dùng chung (bảng bullet có sửa + nghe lại) ---------- */

function BulletSection({
  title,
  items,
  testId,
  editing,
  setEditing,
  outputId,
  sectionKey,
  onSaveBullet,
  currentData,
  ListenButton,
  ConfirmationChips,
  t,
}: {
  title: string;
  items: LegalBullet[];
  testId: string;
  editing: { outputId: string; section: MinutesSectionKey; index: number; value: string } | null;
  setEditing: (v: { outputId: string; section: MinutesSectionKey; index: number; value: string } | null) => void;
  outputId: string;
  sectionKey: MinutesSectionKey;
  onSaveBullet: (outputId: string, next: LegalMinutesOutputData, successMsg?: string) => Promise<void>;
  currentData: LegalMinutesOutputData;
  ListenButton: (props: { sourceIds: string[] }) => React.ReactNode;
  ConfirmationChips: (props: { fields: ConfirmationField[] }) => React.ReactNode;
  t: (key: string, values?: Record<string, string | number>) => string;
}) {
  return (
    <div data-testid={testId}>
      <h5 className="text-small font-semibold text-ink">{title}</h5>
      {items.length === 0 ? (
        <p className="mt-1 text-small text-ink-3">{t("notMentioned")}</p>
      ) : (
        <ul className="mt-1.5 space-y-2">
          {items.map((bullet, idx) => {
            const editingThis = editing && editing.outputId === outputId && editing.section === sectionKey && editing.index === idx;
            return (
              <li key={idx} className="rounded-control border border-line bg-surface-2 px-3 py-2">
                {editingThis ? (
                  <div className="space-y-2">
                    <textarea
                      data-testid="legal-edit-input"
                      value={editing.value}
                      onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                      className="min-h-16 w-full rounded-control border border-line bg-surface px-2.5 py-2 text-small text-ink focus:border-dien focus-visible:outline-none"
                    />
                    <div className="flex gap-2">
                      <Button
                        variant="primary"
                        className="h-9"
                        data-testid="legal-edit-save"
                        onClick={() => {
                          const nextList = currentData[sectionKey].map((x, i) =>
                            i === idx ? { ...x, text: editing.value.trim() || null, needs_confirmation: [], edited: true } : x,
                          );
                          void onSaveBullet(outputId, { ...currentData, [sectionKey]: nextList }, t("savedToast")).then(() => setEditing(null));
                        }}
                      >
                        {t("save")}
                      </Button>
                      <Button variant="secondary" className="h-9" data-testid="legal-edit-cancel" onClick={() => setEditing(null)}>
                        {t("cancel")}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p className="text-small text-ink">
                      {bullet.text?.trim() ? (
                        <>
                          {bullet.text}
                          {bullet.edited ? (
                            <span className="ml-1.5 inline-flex rounded-pill border border-line bg-surface px-1.5 text-caption text-ink-3">
                              {t("editedTag")}
                            </span>
                          ) : null}
                        </>
                      ) : (
                        <span className="font-medium text-tag-risk">{t("needsLawyerCheckFromAudio")}</span>
                      )}
                    </p>
                    {bullet.source_quote ? (
                      <p className="mt-0.5 text-caption italic text-ink-3">
                        {t("sourceQuotePrefix")}: &ldquo;{bullet.source_quote.slice(0, 200)}&rdquo;
                      </p>
                    ) : null}
                    <div className={cn("mt-1 flex flex-wrap items-center gap-2")}>
                      <ListenButton sourceIds={bullet.source_segment_ids} />
                      <ConfirmationChips fields={bullet.needs_confirmation} />
                      <button
                        type="button"
                        data-testid="legal-edit-item"
                        onClick={() => setEditing({ outputId, section: sectionKey, index: idx, value: bullet.text ?? "" })}
                        className="inline-flex min-h-8 items-center gap-1 rounded-control px-2 text-caption text-ink-2 hover:bg-surface hover:text-ink"
                      >
                        <Pencil aria-hidden={true} className="size-3" strokeWidth={2} />
                        {t("editItem")}
                      </button>
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

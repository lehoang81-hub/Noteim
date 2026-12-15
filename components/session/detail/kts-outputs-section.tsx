"use client";

import { CheckCircle2, FileDown, MessageSquareText, Pencil, PencilRuler, Play, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { ReviewEditSheet, type EditTarget } from "@/components/kts/review-edit-sheet";
import { ReviewZaloSheet } from "@/components/kts/review-zalo-sheet";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Banner } from "@/components/ui/feedback";
import { useToast } from "@/components/ui/toast";
import {
  NeedsReviewClientError,
  downloadNeedsProfileDocx,
  editNeedsField,
  fetchNeedsProfile,
  markNeedsReviewed,
  prepareRegenerateNeeds,
} from "@/lib/kts/review-client";
import {
  BUDGET_KEY_LABELS_VI,
  CUT_FIRST_LABELS_VI,
  DAILY_FIELD_KEYS,
  DAILY_VALUE_LABELS_VI,
  MEMBER_FIELD_KEYS,
  PRIORITY_KEY_LABELS_VI,
  SPACE_KEY_LABELS_VI,
  formatReviewedAtVi,
  formatVnd,
  hasArchitectEdits,
  readReviewMeta,
  type NeedsReviewOutputResponse,
  type ReviewedNeedsProfileData,
} from "@/lib/kts/review-types";
import { isNeedsProfileData, type NeedsProfileOutputData, type SessionOutputRecord } from "@/lib/outputs/types";

function formatSecShort(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

/** Dòng kèm bằng chứng: câu khách nói + nút "Nghe lại đoạn này" seek đúng mốc. */
function EvidenceLine({
  quote,
  timestampSec,
  speaker,
  speakerNamed,
  canPlay,
  onSeek,
  onPlay,
}: {
  quote: string;
  timestampSec: number;
  speaker: string | null;
  speakerNamed: boolean;
  canPlay?: boolean;
  onSeek?: (sec: number) => void;
  onPlay?: () => void;
}) {
  const t = useTranslations("kts");
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 text-caption text-ink-3">
      <span className="min-w-0 flex-1 basis-52 italic">
        &ldquo;{quote}&rdquo;
        {speakerNamed && speaker ? ` - ${speaker}` : ""}
      </span>
      <button
        type="button"
        data-testid="kts-play-source"
        data-start-sec={timestampSec}
        disabled={!canPlay}
        onClick={() => {
          onSeek?.(timestampSec);
          onPlay?.();
        }}
        className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-control px-2 text-caption text-ink-3 underline-offset-2 hover:bg-surface-2 hover:text-ink hover:underline disabled:opacity-50"
      >
        <Play aria-hidden={true} className="size-3.5" strokeWidth={1.75} />
        {t("playSegment")} ({formatSecShort(timestampSec)})
      </button>
    </div>
  );
}

function VerifyChip({ label }: { label: string }) {
  return (
    <span
      data-testid="kts-verify-chip"
      className="inline-flex items-center rounded-pill border border-line bg-surface-2 px-2 py-0.5 text-caption font-medium text-ink-2"
    >
      {label}
    </span>
  );
}

function FieldStatusBadge({
  data,
  path,
}: {
  data: NeedsProfileOutputData;
  path: string;
}) {
  const t = useTranslations("kts");
  const status = data.field_status[path];
  if (status === "architect_edited") {
    return (
      <span
        data-testid="kts-status-edited"
        data-field-path={path}
        className="inline-flex items-center rounded-pill border border-line bg-surface-2 px-2 py-0.5 text-caption font-medium text-ink"
      >
        {t("reviewStatusEdited")}
      </span>
    );
  }
  if (status === "ai_extracted") {
    return (
      <span
        data-testid="kts-status-ai"
        data-field-path={path}
        className="inline-flex items-center rounded-pill border border-line bg-surface px-2 py-0.5 text-caption text-ink-3"
      >
        {t("reviewStatusAi")}
      </span>
    );
  }
  return null;
}

function EditFieldButton({
  path,
  label,
  onClick,
}: {
  path: string;
  label: string;
  onClick: () => void;
}) {
  const t = useTranslations("kts");
  return (
    <button
      type="button"
      data-testid="kts-edit-btn"
      data-field-path={path}
      aria-label={`${t("editBtn")} ${label}`}
      onClick={onClick}
      className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-control px-2 text-caption text-ink-2 hover:bg-surface-2 hover:text-ink"
    >
      <Pencil aria-hidden={true} className="size-3.5" strokeWidth={1.75} />
      {t("editBtn")}
    </button>
  );
}

function evidenceOf(data: NeedsProfileOutputData, path: string) {
  return data.evidence_index[path] ?? null;
}

function EvidenceEntry({
  data,
  path,
  canPlay,
  onSeek,
}: {
  data: NeedsProfileOutputData;
  path: string;
  canPlay?: boolean;
  onSeek?: (sec: number) => void;
}) {
  const ev = evidenceOf(data, path);
  if (!ev) return null;
  return (
    <EvidenceLine
      quote={ev.quote}
      timestampSec={ev.timestamp_sec}
      speaker={ev.speaker}
      speakerNamed={ev.speaker_named}
      canPlay={canPlay}
      onSeek={onSeek}
    />
  );
}

/**
 * P3-01 / P3-02 — Màn xem lại, sửa từng trường, xác nhận hồ sơ nhu cầu `needs_profile`,
 * xuất Word (.docx) và thư tóm tắt gửi khách qua Zalo của Gói KTS.
 */
export function KtsOutputsSection({
  detail,
  needsOutputs,
  canPlay,
  onSeek,
  onChanged,
  onDelete,
  deletingId,
  generating,
  onGenerate,
}: {
  detail: unknown;
  needsOutputs: SessionOutputRecord[];
  canPlay?: boolean;
  onSeek?: (sec: number) => void;
  onChanged: () => void;
  onDelete: (id: string) => void;
  deletingId: string | null;
  generating: boolean;
  onGenerate: () => void;
}) {
  const t = useTranslations("kts");
  const toast = useToast();

  const readyProp = needsOutputs.find((o) => o.status === "ready");
  const sessionId =
    detail && typeof detail === "object" && "id" in detail && typeof (detail as { id?: unknown }).id === "string"
      ? (detail as { id: string }).id
      : (readyProp?.session_id ?? "");

  // Tải bản đầy đủ (kèm `reviewed_at` / `reviewed_by`) từ route riêng `/needs-review`
  // để không phụ thuộc parseOutputData của outputs.ts (file của agent khác).
  const [loadedOutput, setLoadedOutput] = useState<NeedsReviewOutputResponse | null>(null);
  const readyPropId = readyProp?.id ?? null;
  const readyPropUpdatedAt = readyProp?.updated_at ?? null;

  useEffect(() => {
    if (!sessionId || !readyPropId) return;
    let cancelled = false;
    void fetchNeedsProfile(sessionId)
      .then((out) => {
        if (!cancelled) setLoadedOutput(out);
      })
      .catch(() => {
        // Giữ fallback từ prop nếu có
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId, readyPropId, readyPropUpdatedAt]);

  const matchedLoaded = readyPropId && loadedOutput?.id === readyPropId ? loadedOutput : null;
  const effectiveReady = matchedLoaded ?? readyProp ?? null;
  const baseData: NeedsProfileOutputData | null = matchedLoaded
    ? matchedLoaded.data
    : readyProp && isNeedsProfileData(readyProp.kind, readyProp.data)
      ? readyProp.data
      : null;
  const reviewMeta = readReviewMeta(matchedLoaded?.data ?? readyProp?.data);
  const data: ReviewedNeedsProfileData | null = baseData
    ? reviewMeta.reviewed_at && reviewMeta.reviewed_by
      ? { ...baseData, reviewed_at: reviewMeta.reviewed_at, reviewed_by: reviewMeta.reviewed_by }
      : baseData
    : null;
  const ready = effectiveReady;

  const [editTarget, setEditTarget] = useState<EditTarget | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [markingReviewed, setMarkingReviewed] = useState(false);
  const [exportingWord, setExportingWord] = useState(false);
  const [zaloOpen, setZaloOpen] = useState(false);
  const [regenConfirmOpen, setRegenConfirmOpen] = useState(false);
  const [regenerating, setRegenerating] = useState(false);

  const reviewedAtLabel = formatReviewedAtVi(data?.reviewed_at);

  async function handleSaveEdit(path: string, value: unknown) {
    if (!ready || !sessionId || savingEdit) return;
    setSavingEdit(true);
    setEditError(null);
    try {
      const res = await editNeedsField(sessionId, {
        outputId: ready.id,
        path,
        value,
        expectedUpdatedAt: ready.updated_at,
      });
      setLoadedOutput(res.output);
      setEditTarget(null);
      toast.show({
        tone: "success",
        message: res.changed ? t("editSavedToast") : t("editNoChangeToast"),
      });
      onChanged();
    } catch (err) {
      if (err instanceof NeedsReviewClientError) {
        setEditError(err.status === 409 ? t("reviewConflictReload") : err.message);
      } else {
        setEditError(t("generateFailed"));
      }
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleMarkReviewed() {
    if (!ready || !sessionId || markingReviewed) return;
    setMarkingReviewed(true);
    try {
      const updated = await markNeedsReviewed(sessionId, {
        outputId: ready.id,
        expectedUpdatedAt: ready.updated_at,
      });
      setLoadedOutput(updated);
      toast.show({ tone: "success", message: t("reviewMarkedToast") });
      onChanged();
    } catch (err) {
      const msg =
        err instanceof NeedsReviewClientError && err.status === 409
          ? t("reviewConflictReload")
          : t("generateFailed");
      toast.show({ tone: "error", message: msg });
    } finally {
      setMarkingReviewed(false);
    }
  }

  async function handleExportWord() {
    if (!ready || !sessionId || exportingWord) return;
    setExportingWord(true);
    try {
      await downloadNeedsProfileDocx(sessionId, ready.id);
      toast.show({ tone: "success", message: t("wordExportedToast") });
    } catch {
      toast.show({ tone: "error", message: t("wordExportFailed") });
    } finally {
      setExportingWord(false);
    }
  }

  async function runRegenerate() {
    if (!ready || !sessionId || regenerating) return;
    setRegenerating(true);
    setRegenConfirmOpen(false);
    try {
      await prepareRegenerateNeeds(sessionId, ready.id);
      onGenerate();
    } catch {
      toast.show({ tone: "error", message: t("generateFailed") });
    } finally {
      setRegenerating(false);
    }
  }

  function handleRegenerateClick() {
    if (!data) return;
    if (hasArchitectEdits(data)) {
      setRegenConfirmOpen(true);
      return;
    }
    void runRegenerate();
  }

  function openEdit(target: EditTarget) {
    setEditError(null);
    setEditTarget(target);
  }

  return (
    <section className="space-y-3" data-testid="kts-outputs-section">
      {/* Dòng bản nháp LUÔN hiện (kể cả khi chưa có hồ sơ) */}
      <div
        data-testid="kts-disclaimer"
        className="rounded-block border border-line bg-surface-2 px-3 py-2 text-caption text-ink-2"
      >
        {t("draftDisclaimer")}
      </div>

      {!data || !ready ? (
        <div className="rounded-card border border-line bg-surface p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1">
              <h2 className="text-body font-semibold text-ink">{t("profileTitle")}</h2>
              <p className="text-caption text-ink-2">{t("profileDesc")}</p>
            </div>
            <Button
              variant="primary"
              disabled={generating}
              aria-busy={generating}
              data-testid="kts-generate-btn"
              onClick={onGenerate}
              className="shrink-0"
            >
              {generating ? (
                <RefreshCw aria-hidden={true} className="size-4 animate-spin" strokeWidth={1.75} />
              ) : (
                <PencilRuler aria-hidden={true} className="size-4" strokeWidth={1.75} />
              )}
              {generating ? t("generating") : t("generateBtn")}
            </Button>
          </div>
          {needsOutputs.some((o) => o.status === "failed") ? (
            <Banner kind="expiring" className="mt-3">
              {t("generateFailed")}
            </Banner>
          ) : null}
        </div>
      ) : (
        <article
          data-testid="kts-profile-card"
          data-output-id={ready.id}
          className="rounded-card border border-line bg-surface p-4"
        >
          <div className="space-y-3 border-b border-line pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-body font-semibold text-ink">{t("profileTitle")}</h2>
                {reviewedAtLabel ? (
                  <span
                    data-testid="kts-reviewed-badge"
                    className="inline-flex items-center gap-1 rounded-pill border border-line bg-surface-2 px-2.5 py-0.5 text-caption font-medium text-ink"
                  >
                    <CheckCircle2 aria-hidden={true} className="size-3.5 text-tag-done" strokeWidth={2} />
                    {t("reviewBadgeWithTime", { time: reviewedAtLabel })}
                  </span>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {data.speaker_reliability === "low" ? (
                  <span
                    data-testid="kts-speaker-unreliable"
                    className="rounded-control bg-surface-2 px-2 py-0.5 text-caption text-tag-risk"
                  >
                    {t("speakerUnreliable")}
                  </span>
                ) : null}
                <Button
                  variant="ghost"
                  disabled={generating || regenerating}
                  data-testid="kts-regenerate-btn"
                  onClick={handleRegenerateClick}
                >
                  <RefreshCw
                    aria-hidden={true}
                    className={generating || regenerating ? "size-3.5 animate-spin" : "size-3.5"}
                    strokeWidth={1.75}
                  />
                  {t("reviewRegenerateBtn")}
                </Button>
                <Button
                  variant="ghost"
                  disabled={deletingId === ready.id}
                  onClick={() => {
                    onDelete(ready.id);
                    onChanged();
                  }}
                >
                  {t("delete")}
                </Button>
              </div>
            </div>

            {/* Thanh hành động P3-02: xác nhận đã xem lại, Xuất Word, Thư Zalo */}
            <div className="flex flex-wrap items-center gap-2">
              {!reviewedAtLabel ? (
                <Button
                  variant="primary"
                  disabled={markingReviewed}
                  aria-busy={markingReviewed}
                  data-testid="kts-mark-reviewed-btn"
                  onClick={() => void handleMarkReviewed()}
                >
                  <CheckCircle2 aria-hidden={true} className="size-4" strokeWidth={1.75} />
                  {markingReviewed ? t("reviewMarking") : t("reviewMarkBtn")}
                </Button>
              ) : null}
              <Button
                variant="secondary"
                disabled={exportingWord}
                aria-busy={exportingWord}
                data-testid="kts-export-docx-btn"
                onClick={() => void handleExportWord()}
              >
                <FileDown aria-hidden={true} className="size-4" strokeWidth={1.75} />
                {exportingWord ? t("wordExporting") : t("wordExportBtn")}
              </Button>
              <Button
                variant="secondary"
                data-testid="kts-zalo-btn"
                onClick={() => setZaloOpen(true)}
              >
                <MessageSquareText aria-hidden={true} className="size-4" strokeWidth={1.75} />
                {t("zaloOpenBtn")}
              </Button>
            </div>
          </div>

          <div className="mt-3 space-y-5 text-small text-ink-2">
            {/* 1. Thành viên nhà */}
            <div>
              <h3 className="font-semibold text-ink">{t("membersTitle")}</h3>
              <ul className="mt-1.5 space-y-2">
                {MEMBER_FIELD_KEYS.map((key) => {
                  const val = data.members[key];
                  const path = `members.${key}`;
                  const label = t(`member_${key}`);
                  return (
                    <li key={path} className="rounded-block border border-line/60 bg-surface-2/40 px-3 py-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-ink">
                            {label}: {val === null ? t("editEmptyValue") : val}
                          </span>
                          {val === null ? <VerifyChip label={t("needsVerify")} /> : null}
                          <FieldStatusBadge data={data} path={path} />
                        </div>
                        <EditFieldButton
                          path={path}
                          label={label}
                          onClick={() => openEdit({ kind: "member", path, label, current: val })}
                        />
                      </div>
                      <EvidenceEntry data={data} path={path} canPlay={canPlay} onSeek={onSeek} />
                    </li>
                  );
                })}
              </ul>
            </div>

            {/* 2. Ai quyết, ai góp ý */}
            {data.member_roles.length > 0 ? (
              <div>
                <h3 className="font-semibold text-ink">{t("rolesTitle")}</h3>
                <ul className="mt-1.5 space-y-2">
                  {data.member_roles.map((r, i) => {
                    const path = `member_roles[${i}]`;
                    return (
                      <li key={path} className="rounded-block border border-line/60 bg-surface-2/40 px-3 py-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-ink">
                              {r.label}
                              {r.relation ? ` (${r.relation})` : ""}
                              {r.decision_role
                                ? ` - ${t(`decision_${r.decision_role === "quyết" ? "decide" : "advise"}`)}`
                                : ""}
                            </span>
                            {r.decision_role === null ? <VerifyChip label={t("needsVerify")} /> : null}
                            <FieldStatusBadge data={data} path={path} />
                          </div>
                          <EditFieldButton
                            path={path}
                            label={r.label}
                            onClick={() =>
                              openEdit({ kind: "member_role", path, label: r.label, current: r })
                            }
                          />
                        </div>
                        <EvidenceEntry data={data} path={path} canPlay={canPlay} onSeek={onSeek} />
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}

            {/* 3. Sinh hoạt hằng ngày — chỉ giá trị trong bảng khóa Archi-Flow */}
            <div>
              <h3 className="font-semibold text-ink">{t("dailyTitle")}</h3>
              <ul className="mt-1.5 space-y-2">
                {DAILY_FIELD_KEYS.map((key) => {
                  const val = data.daily[key];
                  const path = `daily.${key}`;
                  const label = t(`daily_${key}`);
                  return (
                    <li key={path} className="rounded-block border border-line/60 bg-surface-2/40 px-3 py-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-ink">
                            {label}: {val ? (DAILY_VALUE_LABELS_VI[val] ?? val) : t("editEmptyValue")}
                          </span>
                          {val === null ? <VerifyChip label={t("needsVerify")} /> : null}
                          <FieldStatusBadge data={data} path={path} />
                        </div>
                        <EditFieldButton
                          path={path}
                          label={label}
                          onClick={() => openEdit({ kind: "daily", path, field: key, label, current: val })}
                        />
                      </div>
                      <EvidenceEntry data={data} path={path} canPlay={canPlay} onSeek={onSeek} />
                    </li>
                  );
                })}
              </ul>
            </div>

            {/* 4. Ưu tiên — nguyên văn + khóa (key null → chip cần xác nhận) */}
            {data.priorities.length > 0 ? (
              <div>
                <h3 className="font-semibold text-ink">{t("prioritiesTitle")}</h3>
                <ol className="mt-1.5 space-y-2">
                  {data.priorities.map((pr, i) => {
                    const path = `priorities[${i}]`;
                    return (
                      <li key={path} className="rounded-block border border-line/60 bg-surface-2/40 px-3 py-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-ink">
                              {i + 1}. {pr.label}
                              {pr.key ? ` (${PRIORITY_KEY_LABELS_VI[pr.key] ?? pr.key})` : ""}
                            </span>
                            {pr.key === null ? <VerifyChip label={t("needsVerify")} /> : null}
                            <FieldStatusBadge data={data} path={path} />
                          </div>
                          <EditFieldButton
                            path={path}
                            label={`${t("prioritiesTitle")} ${i + 1}`}
                            onClick={() =>
                              openEdit({
                                kind: "priority",
                                path,
                                label: `${t("prioritiesTitle")} ${i + 1}`,
                                current: pr,
                              })
                            }
                          />
                        </div>
                        <EvidenceEntry data={data} path={path} canPlay={canPlay} onSeek={onSeek} />
                      </li>
                    );
                  })}
                </ol>
              </div>
            ) : null}

            {/* 5. Không gian */}
            {data.spaces.length > 0 ? (
              <div>
                <h3 className="font-semibold text-ink">{t("spacesTitle")}</h3>
                <ul className="mt-1.5 space-y-2">
                  {data.spaces.map((sp, i) => {
                    const path = `spaces[${i}]`;
                    return (
                      <li key={path} className="rounded-block border border-line/60 bg-surface-2/40 px-3 py-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-ink">
                              {sp.label}
                              {sp.stance ? ` - ${t(`stance_${sp.stance}`)}` : ""}
                              {sp.key ? ` (${SPACE_KEY_LABELS_VI[sp.key] ?? sp.key})` : ""}
                            </span>
                            {sp.key === null ? <VerifyChip label={t("needsVerify")} /> : null}
                            <FieldStatusBadge data={data} path={path} />
                          </div>
                          <EditFieldButton
                            path={path}
                            label={sp.label}
                            onClick={() => openEdit({ kind: "space", path, label: sp.label, current: sp })}
                          />
                        </div>
                        <EvidenceEntry data={data} path={path} canPlay={canPlay} onSeek={onSeek} />
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}

            {/* 6. Ngân sách */}
            <div>
              <h3 className="font-semibold text-ink">{t("budgetTitle")}</h3>
              <div className="mt-1.5 space-y-2">
                <div className="rounded-block border border-line/60 bg-surface-2/40 px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-ink">
                        {t("budgetTotal")}:{" "}
                        {data.budget.total_vnd !== null ? formatVnd(data.budget.total_vnd) : t("budgetNoTotal")}
                      </span>
                      {data.budget.total_vnd === null ? <VerifyChip label={t("needsVerify")} /> : null}
                      <FieldStatusBadge data={data} path="budget.total_vnd" />
                    </div>
                    <EditFieldButton
                      path="budget.total_vnd"
                      label={t("budgetTotal")}
                      onClick={() =>
                        openEdit({
                          kind: "budget_total",
                          path: "budget.total_vnd",
                          label: t("budgetTotal"),
                          current: data.budget.total_vnd,
                        })
                      }
                    />
                  </div>
                  <EvidenceEntry data={data} path="budget.total_vnd" canPlay={canPlay} onSeek={onSeek} />
                </div>

                {data.budget.category_hints_vnd.map((h, i) => {
                  const path = `budget.category_hints_vnd[${i}]`;
                  return (
                    <div key={path} className="rounded-block border border-line/60 bg-surface-2/40 px-3 py-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-ink">
                            {h.label}
                            {h.amount_vnd !== null ? `: ${formatVnd(h.amount_vnd)}` : ""}
                            {h.key ? ` (${BUDGET_KEY_LABELS_VI[h.key] ?? h.key})` : ""}
                          </span>
                          {h.key === null || h.amount_vnd === null ? <VerifyChip label={t("needsVerify")} /> : null}
                          <FieldStatusBadge data={data} path={path} />
                        </div>
                        <EditFieldButton
                          path={path}
                          label={h.label}
                          onClick={() =>
                            openEdit({ kind: "budget_hint", path, label: h.label, current: h })
                          }
                        />
                      </div>
                      <EvidenceEntry data={data} path={path} canPlay={canPlay} onSeek={onSeek} />
                    </div>
                  );
                })}

                <div className="rounded-block border border-line/60 bg-surface-2/40 px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-ink">
                        {t("cutFirstTitle")}:{" "}
                        {data.budget.cut_first
                          ? (CUT_FIRST_LABELS_VI[data.budget.cut_first] ?? data.budget.cut_first)
                          : t("editEmptyValue")}
                      </span>
                      {data.budget.cut_first === null ? <VerifyChip label={t("needsVerify")} /> : null}
                      <FieldStatusBadge data={data} path="budget.cut_first" />
                    </div>
                    <EditFieldButton
                      path="budget.cut_first"
                      label={t("cutFirstTitle")}
                      onClick={() =>
                        openEdit({
                          kind: "budget_cut_first",
                          path: "budget.cut_first",
                          label: t("cutFirstTitle"),
                          current: data.budget.cut_first,
                        })
                      }
                    />
                  </div>
                  <EvidenceEntry data={data} path="budget.cut_first" canPlay={canPlay} onSeek={onSeek} />
                </div>
              </div>
            </div>

            {/* 7. Ghi chú nguyên văn */}
            <div>
              <h3 className="font-semibold text-ink">{t("notesTitle")}</h3>
              <div className="mt-1.5 space-y-2">
                <div className="rounded-block border border-line/60 bg-surface-2/40 px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-ink">
                        {t("editNotAcceptLabel")}: {data.notes.not_accept ?? t("editEmptyValue")}
                      </span>
                      {data.notes.not_accept === null ? <VerifyChip label={t("needsVerify")} /> : null}
                      <FieldStatusBadge data={data} path="notes.not_accept" />
                    </div>
                    <EditFieldButton
                      path="notes.not_accept"
                      label={t("editNotAcceptLabel")}
                      onClick={() =>
                        openEdit({
                          kind: "free_text",
                          path: "notes.not_accept",
                          label: t("editNotAcceptLabel"),
                          current: data.notes.not_accept,
                          nullable: true,
                        })
                      }
                    />
                  </div>
                  <EvidenceEntry data={data} path="notes.not_accept" canPlay={canPlay} onSeek={onSeek} />
                </div>

                <div className="rounded-block border border-line/60 bg-surface-2/40 px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-ink">
                        {t("editCurrentHomeLabel")}: {data.notes.current_home ?? t("editEmptyValue")}
                      </span>
                      {data.notes.current_home === null ? <VerifyChip label={t("needsVerify")} /> : null}
                      <FieldStatusBadge data={data} path="notes.current_home" />
                    </div>
                    <EditFieldButton
                      path="notes.current_home"
                      label={t("editCurrentHomeLabel")}
                      onClick={() =>
                        openEdit({
                          kind: "free_text",
                          path: "notes.current_home",
                          label: t("editCurrentHomeLabel"),
                          current: data.notes.current_home,
                          nullable: true,
                        })
                      }
                    />
                  </div>
                  <EvidenceEntry data={data} path="notes.current_home" canPlay={canPlay} onSeek={onSeek} />
                </div>
              </div>
            </div>

            {/* 8. Lô đất — chỉ điều khách nói + danh sách cần kiểm */}
            <div data-testid="kts-site-verification">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold text-ink">{t("siteTitle")}</h3>
                <EditFieldButton
                  path="site.needs_verification"
                  label={t("siteVerifyIntro")}
                  onClick={() =>
                    openEdit({
                      kind: "verify_list",
                      path: "site.needs_verification",
                      label: t("siteVerifyIntro"),
                      current: data.site.needs_verification,
                    })
                  }
                />
              </div>
              {data.site.stated_facts.length > 0 ? (
                <ul className="mt-1.5 space-y-2">
                  {data.site.stated_facts.map((f, i) => {
                    const path = `site.stated_facts[${i}]`;
                    return (
                      <li key={path} className="rounded-block border border-line/60 bg-surface-2/40 px-3 py-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-ink">{f.text}</span>
                            <FieldStatusBadge data={data} path={path} />
                          </div>
                          <EditFieldButton
                            path={path}
                            label={`${t("siteTitle")} ${i + 1}`}
                            onClick={() =>
                              openEdit({
                                kind: "free_text",
                                path,
                                label: `${t("siteTitle")} ${i + 1}`,
                                current: f.text,
                                nullable: false,
                                maxLength: 300,
                              })
                            }
                          />
                        </div>
                        <EvidenceEntry data={data} path={path} canPlay={canPlay} onSeek={onSeek} />
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              {data.site.needs_verification.length > 0 ? (
                <p className="mt-2 text-caption">
                  {t("siteVerifyIntro")} {data.site.needs_verification.join(", ")}
                </p>
              ) : null}
            </div>

            {/* 9. Mâu thuẫn — chỉ lập trường, không phán đúng sai */}
            {data.conflicts.length > 0 ? (
              <div data-testid="kts-conflicts-block">
                <h3 className="font-semibold text-ink">{t("conflictsTitle")}</h3>
                {data.conflicts.map((c, ci) => (
                  <div key={`cf-${ci}`} className="mt-1.5 rounded-block border border-line/60 bg-surface-2/40 px-3 py-2">
                    <p className="font-medium text-ink">{c.topic}</p>
                    <ul className="mt-1 space-y-1">
                      {c.positions.map((p, pi) => (
                        <li key={`pos-${pi}`}>
                          <span className="text-ink">
                            {p.who ? `${p.who}: ` : ""}
                            {p.wants}
                          </span>
                          <EvidenceEntry
                            data={data}
                            path={`conflicts[${ci}].positions[${pi}]`}
                            canPlay={canPlay}
                            onSeek={onSeek}
                          />
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          <ReviewEditSheet
            target={editTarget}
            data={data}
            saving={savingEdit}
            error={editError}
            onClose={() => {
              setEditError(null);
              setEditTarget(null);
            }}
            onSave={handleSaveEdit}
          />

          <ReviewZaloSheet
            open={zaloOpen}
            onOpenChange={setZaloOpen}
            sessionId={sessionId}
            outputId={ready.id}
            data={data}
          />

          <ConfirmDialog
            open={regenConfirmOpen}
            onOpenChange={setRegenConfirmOpen}
            title={t("reviewRegenerateTitle")}
            cancelLabel={t("reviewCancel")}
            confirmLabel={t("reviewRegenerateConfirm")}
            confirmVariant="danger"
            onConfirm={() => void runRegenerate()}
          >
            {t("reviewRegenerateBody")}
          </ConfirmDialog>
        </article>
      )}
    </section>
  );
}

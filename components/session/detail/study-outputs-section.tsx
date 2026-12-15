"use client";

/**
 * P2-01 — Khối đầu ra Gói sinh viên (study_pack): ghi chú học tập 1 trang +
 * "Điểm thầy nhấn mạnh" + "Bài tập, hạn nộp". Khuôn `kts-outputs-section.tsx`
 * (P3-01). Luật hiển thị:
 * - Dòng bản nháp BẮT BUỘC trên màn và trong mọi bản sao chép.
 * - "Nghe lại đoạn này" cho mọi ý — seek đúng mốc giây qua `onSeek`
 *   (khuôn legal-outputs-section: đọc bản chép của buổi, map mã đoạn → giây).
 * - Hạn tương đối chưa quy được ngày → chip "cần xác nhận" + ô nhập ngày;
 *   nút .ics chỉ mở khi ngày đã xác nhận (khuôn deadline_ledger luật sư).
 */

import { CalendarPlus, Check, Copy, RefreshCw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { data, useData } from "@/lib/data";
import { shortDate } from "@/lib/format";
import { buildIcs } from "@/lib/outputs/calendar";
import {
  isStudyPackData,
  type SessionOutputRecord,
  type StudyBullet,
  type StudyCue,
} from "@/lib/outputs/types";
import type { SessionDetail } from "@/lib/data/types";

function formatIsoDateDdMmYyyy(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

/** Mốc giây của ý — đọc bản chép của buổi, map mã đoạn → start_sec (khuôn legal-outputs-section). */
function useStartSecMap(sessionId: string): Map<string, number> {
  const transcript = useData(() => data.sessions.getTranscript(sessionId), [sessionId]);
  const map = new Map<string, number>();
  for (const seg of transcript.data ?? []) {
    if (Number.isFinite(seg.start_sec)) map.set(seg.id, Math.max(0, Math.round(seg.start_sec)));
  }
  return map;
}

function PlaySourceButton({
  startSecMap,
  onSeek,
  canPlay,
  segmentIds,
  label,
}: {
  startSecMap: Map<string, number>;
  onSeek?: (sec: number) => void;
  canPlay?: boolean;
  segmentIds: string[];
  label: string;
}) {
  if (!canPlay || !onSeek) return null;
  const id = segmentIds[0];
  const sec = id ? startSecMap.get(id) : undefined;
  if (sec === undefined) return null;
  return (
    <button
      type="button"
      data-testid="study-play-source"
      data-start-sec={sec}
      onClick={() => onSeek(sec)}
      className="inline-flex min-h-7 items-center gap-1 rounded-control bg-surface-2 px-2 py-0.5 text-caption font-medium text-ink-2 hover:text-ink"
    >
      {label}
    </button>
  );
}

function BulletRow({
  bullet,
  startSecMap,
  onSeek,
  canPlay,
}: {
  bullet: StudyBullet;
  startSecMap: Map<string, number>;
  onSeek?: (sec: number) => void;
  canPlay?: boolean;
}) {
  const t = useTranslations("study");
  return (
    <li className="py-2 first:pt-0 last:pb-0">
      <p className="break-words text-body text-ink">{bullet.text}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <p className="text-caption text-ink-3">{bullet.source_quote}</p>
        <PlaySourceButton
          startSecMap={startSecMap}
          onSeek={onSeek}
          canPlay={canPlay}
          segmentIds={bullet.source_segment_ids}
          label={t("playSource")}
        />
      </div>
    </li>
  );
}

function NoteSection({
  title,
  bullets,
  emptyLabel,
  startSecMap,
  onSeek,
  canPlay,
  testid,
}: {
  title: string;
  bullets: StudyBullet[];
  emptyLabel: string;
  startSecMap: Map<string, number>;
  onSeek?: (sec: number) => void;
  canPlay?: boolean;
  testid: string;
}) {
  return (
    <div data-testid={testid}>
      <h4 className="text-small font-semibold text-ink">{title}</h4>
      {bullets.length === 0 ? (
        <p className="mt-1 text-caption text-ink-3">{emptyLabel}</p>
      ) : (
        <ul className="mt-1 divide-y divide-line">
          {bullets.map((b, idx) => (
            <BulletRow key={`${testid}-${idx}`} bullet={b} startSecMap={startSecMap} onSeek={onSeek} canPlay={canPlay} />
          ))}
        </ul>
      )}
    </div>
  );
}

function CueRow({
  cue,
  startSecMap,
  onSeek,
  canPlay,
  kind,
}: {
  cue: StudyCue;
  startSecMap: Map<string, number>;
  onSeek?: (sec: number) => void;
  canPlay?: boolean;
  kind: "emphasis" | "assignment";
}) {
  const t = useTranslations("study");
  const [dateInput, setDateInput] = useState("");
  const [localDate, setLocalDate] = useState<string | null>(null);
  const dueDate = cue.due_date ?? localDate;
  // P2-01: .ics chỉ mở khi ngày đã xác nhận (AI quy được hoặc người dùng vừa nhập)
  const confirmed = cue.confirmed || localDate !== null;
  const testPrefix = kind === "emphasis" ? "study-emphasis" : "study-assignment";

  function handleConfirmDate() {
    // Ngày AI đã quy sẵn (candidate) → bấm xác nhận là đủ; chưa có ngày thì
    // phải nhập ngày hợp lệ (khuôn deadline_ledger: xác nhận mở khóa .ics).
    if (dueDate) {
      setLocalDate(dueDate);
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateInput)) return;
    setLocalDate(dateInput);
  }

  function handleDownloadIcs() {
    if (!dueDate || !confirmed) return;
    try {
      const icsContent = buildIcs({ task: cue.text, owner: null, due_date: dueDate });
      const blob = new Blob([icsContent], { type: "text/calendar;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `noteim-study-${dueDate}.ics`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      // im lặng — xuất lịch là tiện ích phụ
    }
  }

  return (
    <li className="py-3 first:pt-0 last:pb-0" data-testid={`${testPrefix}-item`}>
      <p className="break-words text-body text-ink">{cue.text}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <p className="text-caption text-ink-3">{cue.source_quote}</p>
        <PlaySourceButton
          startSecMap={startSecMap}
          onSeek={onSeek}
          canPlay={canPlay}
          segmentIds={cue.source_segment_ids}
          label={t("playSource")}
        />
      </div>
      {kind === "assignment" ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-caption" data-testid="study-assignment-due">
          <span className="text-ink-3">{t("dueDateLabel")}:</span>
          {dueDate ? (
            <span
              data-testid="study-due-chip"
              className="rounded-control bg-surface-2 px-2 py-0.5 font-medium text-ink"
            >
              {formatIsoDateDdMmYyyy(dueDate)}
            </span>
          ) : cue.due_text ? (
            <span
              data-testid="study-due-needs-confirmation"
              className="rounded-control bg-surface-2 px-2 py-0.5 font-medium text-ink-2"
            >
              {cue.due_text} ({t("needsConfirmation")})
            </span>
          ) : (
            <span className="text-ink-3">{t("noDueDate")}</span>
          )}
          {cue.due_text && !confirmed ? (
            <span className="inline-flex items-center gap-1.5">
              {!dueDate ? (
                <input
                  type="date"
                  value={dateInput}
                  onChange={(e) => setDateInput(e.target.value)}
                  data-testid="study-due-date-input"
                  aria-label={t("enterDueDate")}
                  className="h-8 rounded-control border border-line bg-surface px-2 text-caption text-ink"
                />
              ) : null}
              <Button
                variant="secondary"
                disabled={!dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dateInput)}
                data-testid="study-due-confirm-btn"
                onClick={handleConfirmDate}
                className="h-8 px-2 text-caption"
              >
                <Check aria-hidden={true} className="size-3.5" strokeWidth={2} />
                {t("confirmDate")}
              </Button>
            </span>
          ) : null}
          {dueDate && confirmed ? (
            <Button
              variant="secondary"
              data-testid="study-ics-btn"
              onClick={handleDownloadIcs}
              className="h-8 px-2 text-caption"
            >
              <CalendarPlus aria-hidden={true} className="size-3.5" strokeWidth={1.75} />
              {t("downloadIcs")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

export function StudyOutputsSection({
  detail,
  studyOutputs,
  canPlay,
  onSeek,
  onChanged,
  onDelete,
  deletingId,
  generating,
  onGenerate,
}: {
  detail: SessionDetail;
  studyOutputs: SessionOutputRecord[];
  canPlay?: boolean;
  onSeek?: (sec: number) => void;
  onChanged: () => void;
  onDelete: (outputId: string) => void;
  deletingId: string | null;
  generating: boolean;
  onGenerate: () => void;
}) {
  const t = useTranslations("study");
  const locale = useLocale();
  const toast = useToast();
  const startSecMap = useStartSecMap(detail.id);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  async function handleCopy(out: SessionOutputRecord) {
    if (!isStudyPackData(out.kind, out.data)) return;
    const lines: string[] = [];
    lines.push(out.data.disclaimer);
    const section = (title: string, bullets: StudyBullet[]) => {
      if (bullets.length === 0) return;
      lines.push("", `${title}:`);
      for (const b of bullets) lines.push(`- ${b.text}`);
    };
    section(t("mainIdeas"), out.data.study_notes.main_ideas);
    section(t("concepts"), out.data.study_notes.concepts);
    section(t("examples"), out.data.study_notes.examples);
    section(t("examWatch"), out.data.study_notes.exam_watch);
    if (out.data.lecturer_cues.emphases.length > 0) {
      lines.push("", `${t("emphases")}:`);
      for (const c of out.data.lecturer_cues.emphases) lines.push(`- ${c.text}`);
    }
    if (out.data.lecturer_cues.assignments.length > 0) {
      lines.push("", `${t("assignments")}:`);
      for (const c of out.data.lecturer_cues.assignments) {
        const due = c.due_date ? ` (${t("dueDateLabel")}: ${formatIsoDateDdMmYyyy(c.due_date)})` : "";
        lines.push(`- ${c.text}${due}`);
      }
    }
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopiedId(out.id);
      toast.show({ tone: "success", message: t("copiedToast") });
      setTimeout(() => setCopiedId((cur) => (cur === out.id ? null : cur)), 2000);
    } catch {
      toast.show({ tone: "error", message: t("copyFailed") });
    }
  }

  if (studyOutputs.length === 0) {
    return (
      <div className="rounded-card border border-line bg-surface p-4" data-testid="study-outputs-section">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <h2 className="text-body font-semibold text-ink">{t("heading")}</h2>
            <p className="text-caption text-ink-2">{t("description")}</p>
            {/* Dòng bản nháp LUÔN hiện trên màn — cả khi chưa tạo gói nào */}
            <p className="text-caption text-ink-3" data-testid="study-disclaimer">
              {t("draftDisclaimer")}
            </p>
          </div>
          <Button
            variant="primary"
            disabled={generating}
            aria-busy={generating}
            data-testid="study-generate-btn"
            onClick={onGenerate}
            className="shrink-0"
          >
            <RefreshCw aria-hidden={true} className="size-4" strokeWidth={1.75} />
            {generating ? t("generating") : t("generate")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="study-outputs-section">
      {studyOutputs.map((out) => {
        const dataOut = isStudyPackData(out.kind, out.data) ? out.data : null;
        return (
          <article
            key={out.id}
            data-testid="study-output-card"
            data-output-id={out.id}
            data-output-status={out.status}
            className="rounded-card border border-line bg-surface p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
              <div className="min-w-0">
                <h3 className="text-small font-semibold text-ink">{t("heading")}</h3>
                <p className="mt-0.5 text-caption text-ink-3">{shortDate(out.created_at, locale)}</p>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="primary"
                  disabled={generating}
                  data-testid="study-generate-btn"
                  onClick={onGenerate}
                  className="h-8 px-2.5 text-caption"
                >
                  <RefreshCw aria-hidden={true} className="size-3.5" strokeWidth={1.75} />
                  {generating ? t("generating") : t("regenerate")}
                </Button>
                {out.status === "ready" && dataOut ? (
                  <Button
                    variant="secondary"
                    data-testid="study-copy-btn"
                    onClick={() => void handleCopy(out)}
                    className="h-8 px-2.5 text-caption"
                  >
                    {copiedId === out.id ? (
                      <Check aria-hidden={true} className="size-3.5" strokeWidth={1.75} />
                    ) : (
                      <Copy aria-hidden={true} className="size-3.5" strokeWidth={1.75} />
                    )}
                    {copiedId === out.id ? t("copiedToast") : t("copy")}
                  </Button>
                ) : null}
                <Button
                  variant="ghost"
                  disabled={deletingId === out.id}
                  aria-label={t("delete")}
                  data-testid="study-delete-btn"
                  onClick={() => {
                    onDelete(out.id);
                    onChanged();
                  }}
                  className="h-8 px-2.5 text-caption"
                >
                  {t("delete")}
                </Button>
              </div>
            </div>

            {out.status === "failed" ? (
              <p className="mt-3 text-small text-tag-risk">{t("generateFailed")}</p>
            ) : dataOut ? (
              <div className="mt-3 space-y-4">
                <p className="rounded-control bg-surface-2 p-2.5 text-caption font-medium text-ink-2" data-testid="study-disclaimer">
                  {dataOut.disclaimer}
                </p>
                <NoteSection
                  title={t("mainIdeas")}
                  bullets={dataOut.study_notes.main_ideas}
                  emptyLabel={t("sectionEmpty")}
                  startSecMap={startSecMap}
                  onSeek={onSeek}
                  canPlay={canPlay}
                  testid="study-notes-main-ideas"
                />
                <NoteSection
                  title={t("concepts")}
                  bullets={dataOut.study_notes.concepts}
                  emptyLabel={t("sectionEmpty")}
                  startSecMap={startSecMap}
                  onSeek={onSeek}
                  canPlay={canPlay}
                  testid="study-notes-concepts"
                />
                <NoteSection
                  title={t("examples")}
                  bullets={dataOut.study_notes.examples}
                  emptyLabel={t("sectionEmpty")}
                  startSecMap={startSecMap}
                  onSeek={onSeek}
                  canPlay={canPlay}
                  testid="study-notes-examples"
                />
                <NoteSection
                  title={t("examWatch")}
                  bullets={dataOut.study_notes.exam_watch}
                  emptyLabel={t("sectionEmpty")}
                  startSecMap={startSecMap}
                  onSeek={onSeek}
                  canPlay={canPlay}
                  testid="study-notes-exam-watch"
                />
                {dataOut.lecturer_cues.emphases.length > 0 ? (
                  <div data-testid="study-emphases-block">
                    <h4 className="text-small font-semibold text-ink">{t("emphases")}</h4>
                    <ul className="mt-1 divide-y divide-line">
                      {dataOut.lecturer_cues.emphases.map((cue, idx) => (
                        <CueRow
                          key={`em-${out.id}-${idx}`}
                          cue={cue}
                          startSecMap={startSecMap}
                          onSeek={onSeek}
                          canPlay={canPlay}
                          kind="emphasis"
                        />
                      ))}
                    </ul>
                  </div>
                ) : null}
                {dataOut.lecturer_cues.assignments.length > 0 ? (
                  <div data-testid="study-assignments-block">
                    <h4 className="text-small font-semibold text-ink">{t("assignments")}</h4>
                    <ul className="mt-1 divide-y divide-line">
                      {dataOut.lecturer_cues.assignments.map((cue, idx) => (
                        <CueRow
                          key={`as-${out.id}-${idx}`}
                          cue={cue}
                          startSecMap={startSecMap}
                          onSeek={onSeek}
                          canPlay={canPlay}
                          kind="assignment"
                        />
                      ))}
                    </ul>
                  </div>
                ) : null}
                {dataOut.lecturer_cues.emphases.length === 0 && dataOut.lecturer_cues.assignments.length === 0 ? (
                  <p className="text-caption text-ink-3" data-testid="study-no-cues">
                    {t("noCues")}
                  </p>
                ) : null}
                {dataOut.removed_items.length > 0 ? (
                  <p className="text-caption text-ink-3" data-testid="study-removed-items">
                    {t("removedItems", { count: dataOut.removed_items.length })}
                  </p>
                ) : null}
              </div>
            ) : null}
          </article>
        );
      })}
    </div>
  );
}

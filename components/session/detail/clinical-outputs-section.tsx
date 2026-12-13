"use client";

import {
  AlertTriangle,
  CalendarPlus,
  Check,
  Download,
  FileText,
  Pencil,
  Play,
  RefreshCw,
  Share2,
  Stethoscope,
  Trash2,
  X,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Banner } from "@/components/ui/feedback";
import { useToast } from "@/components/ui/toast";
import { data, DataError, useData, type SessionDetail } from "@/lib/data";
import { downloadSessionDocx } from "@/lib/export/docx/download-client";
import { shortDate } from "@/lib/format";
import {
  buildFollowUpIcs,
  formatPatientInstructionsText,
  isFollowUpDateConfirmed,
} from "@/lib/outputs/clinical-share";
import {
  isPatientInstructionsData,
  isSoapNoteData,
  type ClinicalBullet,
  type ConfirmationField,
  type PatientInstructionsOutputData,
  type PatientMedicationEntry,
  type SessionOutputRecord,
  type SoapNoteOutputData,
} from "@/lib/outputs/types";

function recordClinicalShare(sessionId: string, method: "web_share" | "clipboard" | "ics") {
  void fetch(`/api/data/sessions/${encodeURIComponent(sessionId)}/outputs/clinical-share`, {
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

type SoapSectionKey =
  | "ly_do_kham"
  | "benh_su"
  | "tien_su_di_ung"
  | "thuoc_dang_dung"
  | "chu_quan"
  | "khach_quan"
  | "danh_gia"
  | "ke_hoach";

export function ClinicalOutputsSection({
  detail,
  soapOutputs,
  instructionsOutputs,
  canPlay,
  onSeek,
  onChanged,
  onDelete,
  deletingId,
}: {
  detail: SessionDetail;
  soapOutputs: SessionOutputRecord[];
  instructionsOutputs: SessionOutputRecord[];
  canPlay?: boolean;
  onSeek?: (sec: number) => void;
  onChanged: () => void;
  onDelete: (outputId: string) => Promise<void>;
  deletingId: string | null;
}) {
  const t = useTranslations("clinical");
  const locale = useLocale();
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
  const [exportingKind, setExportingKind] = useState<"soap_note" | "patient_instructions" | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  // Trạng thái sửa 1 ý trong SOAP
  const [editingSoap, setEditingSoap] = useState<{
    outputId: string;
    section: SoapSectionKey;
    index: number;
    value: string;
  } | null>(null);

  // Trạng thái sửa 1 thuốc trong Bản dặn dò
  const [editingMed, setEditingMed] = useState<{
    outputId: string;
    index: number;
    ten_thuoc: string;
    lieu_dung: string;
    cach_dung: string;
    so_ngay: string;
  } | null>(null);

  // Ngày tự chọn khi xác nhận ngày tái khám mơ hồ
  const [manualFollowUpDate, setManualFollowUpDate] = useState("");
  const [confirmingFollowUp, setConfirmingFollowUp] = useState(false);

  const doctorName = me.data?.doctor_prefs?.doctor_display_name ?? null;
  const latestSoap = soapOutputs[0] ?? null;
  const latestInst = instructionsOutputs[0] ?? null;

  function findFirstStartSec(sourceIds: string[]): number | null {
    for (const id of sourceIds) {
      const sec = segStartMap.get(id);
      if (typeof sec === "number") return sec;
    }
    return null;
  }

  async function handleGenerateBundle() {
    if (generating) return;
    setGenerating(true);
    setGenError(null);
    try {
      const res = await data.sessions.createOutput(detail.id, "soap_note");
      if (res.output.status === "failed") {
        setGenError({ kind: "generic", message: t("generateFailed") });
      } else {
        toast.show({
          tone: "success",
          message: res.cached ? t("cachedToast") : t("createdToast"),
        });
      }
      onChanged();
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

  async function handleExportDocx(kind: "soap_note" | "patient_instructions", outputId: string) {
    if (exportingKind) return;
    setExportingKind(kind);
    try {
      await downloadSessionDocx(detail.id, kind, outputId);
      toast.show({ tone: "success", message: t("docxDownloaded") });
    } catch {
      toast.show({ tone: "error", message: t("docxFailed") });
    } finally {
      setExportingKind(null);
    }
  }

  async function handleSaveSoapEdit(out: SessionOutputRecord, soap: SoapNoteOutputData) {
    if (!editingSoap || savingEdit) return;
    const trimmed = editingSoap.value.trim();
    if (!trimmed) return;
    setSavingEdit(true);
    try {
      const updateList = (arr: ClinicalBullet[], idx: number): ClinicalBullet[] =>
        arr.map((item, i) =>
          i === idx
            ? {
                ...item,
                text: trimmed,
                needs_confirmation: [],
                edited: true,
              }
            : item,
        );

      const next: SoapNoteOutputData = {
        ...soap,
        ly_do_kham:
          editingSoap.section === "ly_do_kham"
            ? updateList(soap.ly_do_kham, editingSoap.index)
            : soap.ly_do_kham,
        benh_su:
          editingSoap.section === "benh_su"
            ? updateList(soap.benh_su, editingSoap.index)
            : soap.benh_su,
        tien_su_di_ung:
          editingSoap.section === "tien_su_di_ung"
            ? {
                ...soap.tien_su_di_ung,
                items: updateList(soap.tien_su_di_ung.items, editingSoap.index),
              }
            : soap.tien_su_di_ung,
        thuoc_dang_dung:
          editingSoap.section === "thuoc_dang_dung"
            ? updateList(soap.thuoc_dang_dung, editingSoap.index)
            : soap.thuoc_dang_dung,
        kham_xet_nghiem: {
          chu_quan:
            editingSoap.section === "chu_quan"
              ? updateList(soap.kham_xet_nghiem.chu_quan, editingSoap.index)
              : soap.kham_xet_nghiem.chu_quan,
          khach_quan:
            editingSoap.section === "khach_quan"
              ? updateList(soap.kham_xet_nghiem.khach_quan, editingSoap.index)
              : soap.kham_xet_nghiem.khach_quan,
        },
        danh_gia:
          editingSoap.section === "danh_gia"
            ? updateList(soap.danh_gia, editingSoap.index)
            : soap.danh_gia,
        ke_hoach:
          editingSoap.section === "ke_hoach"
            ? updateList(soap.ke_hoach, editingSoap.index)
            : soap.ke_hoach,
      };

      await data.sessions.updateClinicalOutput(detail.id, out.id, {
        action: "update_soap",
        data: next,
      });
      setEditingSoap(null);
      toast.show({ tone: "success", message: t("savedToast") });
      onChanged();
    } catch {
      toast.show({ tone: "error", message: t("saveFailed") });
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleSaveMedEdit(
    out: SessionOutputRecord,
    inst: PatientInstructionsOutputData,
  ) {
    if (!editingMed || savingEdit) return;
    const cleanName = editingMed.ten_thuoc.trim();
    if (!cleanName) return;
    setSavingEdit(true);
    try {
      const nextThuoc: PatientMedicationEntry[] = inst.thuoc.map((m, idx) =>
        idx === editingMed.index
          ? {
              ...m,
              ten_thuoc: cleanName,
              lieu_dung: editingMed.lieu_dung.trim() || null,
              cach_dung: editingMed.cach_dung.trim() || null,
              so_ngay: editingMed.so_ngay.trim() || null,
              needs_confirmation: [],
              edited: true,
            }
          : m,
      );
      await data.sessions.updateClinicalOutput(detail.id, out.id, {
        action: "update_patient_instructions",
        data: { ...inst, thuoc: nextThuoc },
      });
      setEditingMed(null);
      toast.show({ tone: "success", message: t("savedToast") });
      onChanged();
    } catch {
      toast.show({ tone: "error", message: t("saveFailed") });
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleConfirmFollowUp(outputId: string, isoDate?: string) {
    if (confirmingFollowUp) return;
    setConfirmingFollowUp(true);
    try {
      await data.sessions.updateClinicalOutput(detail.id, outputId, {
        action: "confirm_follow_up_date",
        ...(isoDate ? { date_iso: isoDate } : {}),
      });
      setManualFollowUpDate("");
      toast.show({ tone: "success", message: t("followUpConfirmedToast") });
      onChanged();
    } catch {
      toast.show({ tone: "error", message: t("followUpConfirmFailed") });
    } finally {
      setConfirmingFollowUp(false);
    }
  }

  async function handleShareZalo(inst: PatientInstructionsOutputData) {
    const plainText = formatPatientInstructionsText(inst, { doctorName });
    const nav = typeof navigator !== "undefined" ? navigator : undefined;
    if (nav && typeof nav.share === "function") {
      try {
        await nav.share({ text: plainText });
        recordClinicalShare(detail.id, "web_share");
        toast.show({ tone: "success", message: t("sharedToast") });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(plainText);
      recordClinicalShare(detail.id, "clipboard");
      toast.show({ tone: "success", message: t("copiedForZaloToast") });
    } catch {
      toast.show({ tone: "error", message: t("shareFailed") });
    }
  }

  function handleDownloadFollowUpIcs(inst: PatientInstructionsOutputData) {
    const ics = buildFollowUpIcs(inst.tai_kham, { doctorName });
    if (!ics || !inst.tai_kham?.date_iso) return;
    try {
      const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `tai-kham-${inst.tai_kham.date_iso}.ics`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      recordClinicalShare(detail.id, "ics");
      toast.show({ tone: "success", message: t("icsDownloaded") });
    } catch {
      toast.show({ tone: "error", message: t("icsFailed") });
    }
  }

  function confirmationLabel(field: ConfirmationField): string {
    if (field === "numbers") return t("confirmNumbers");
    if (field === "medication") return t("confirmMedication");
    if (field === "allergy") return t("confirmAllergy");
    if (field === "follow_up") return t("confirmFollowUp");
    return t("needsConfirmation");
  }

  function renderBulletList(
    out: SessionOutputRecord,
    soap: SoapNoteOutputData,
    section: SoapSectionKey,
    bullets: ClinicalBullet[],
  ) {
    if (bullets.length === 0) {
      return <p className="text-caption italic text-ink-3">{t("notMentioned")}</p>;
    }
    return (
      <ul className="space-y-2">
        {bullets.map((item, idx) => {
          const isEditing =
            editingSoap?.outputId === out.id &&
            editingSoap.section === section &&
            editingSoap.index === idx;
          const startSec = findFirstStartSec(item.source_segment_ids);

          return (
            <li
              key={`${section}-${idx}`}
              data-testid={`soap-item-${section}`}
              className="rounded-control border border-line bg-surface-2/50 p-2.5 text-small"
            >
              {isEditing ? (
                <div className="space-y-2">
                  <textarea
                    rows={2}
                    data-testid="soap-edit-input"
                    value={editingSoap.value}
                    onChange={(e) =>
                      setEditingSoap((cur) => (cur ? { ...cur, value: e.target.value } : null))
                    }
                    className="w-full rounded-control border border-line bg-surface p-2 text-small text-ink focus:outline-none focus:ring-2 focus:ring-sen"
                  />
                  <div className="flex items-center gap-2">
                    <Button
                      variant="primary"
                      disabled={savingEdit}
                      data-testid="soap-edit-save"
                      onClick={() => void handleSaveSoapEdit(out, soap)}
                      className="h-9 px-3 text-caption"
                    >
                      <Check aria-hidden={true} className="size-3.5" strokeWidth={2} />
                      {t("save")}
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={savingEdit}
                      onClick={() => setEditingSoap(null)}
                      className="h-9 px-3 text-caption"
                    >
                      <X aria-hidden={true} className="size-3.5" strokeWidth={2} />
                      {t("cancel")}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    {item.text ? (
                      <p className="break-words text-ink">{item.text}</p>
                    ) : (
                      <p className="font-medium text-tag-risk" data-testid="clinical-null-value">
                        {t("needsDoctorCheckFromAudio")}
                      </p>
                    )}
                    {!item.text && item.source_quote ? (
                      <p className="text-caption italic text-ink-2">
                        {t("sourceQuotePrefix", { quote: item.source_quote })}
                      </p>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.needs_confirmation.map((field) => (
                        <span
                          key={field}
                          data-testid="clinical-needs-confirmation"
                          data-confirmation-field={field}
                          className="inline-flex items-center gap-1 rounded-control bg-surface px-2 py-0.5 text-caption font-medium text-tag-risk"
                        >
                          <AlertTriangle aria-hidden={true} className="size-3" strokeWidth={1.75} />
                          {confirmationLabel(field)}
                        </span>
                      ))}
                      {item.edited ? (
                        <span className="rounded-control bg-surface px-2 py-0.5 text-caption text-ink-3">
                          {t("editedTag")}
                        </span>
                      ) : null}
                      {startSec !== null && canPlay && onSeek ? (
                        <button
                          type="button"
                          data-testid="clinical-play-source"
                          data-start-sec={startSec}
                          onClick={() => onSeek(startSec)}
                          className="inline-flex min-h-7 items-center gap-1 rounded-control border border-line bg-surface px-2 py-0.5 text-caption text-sen hover:bg-bg"
                        >
                          <Play aria-hidden={true} className="size-3" strokeWidth={2} />
                          {t("listenAt", { time: formatSecShort(startSec) })}
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="soap-edit-item"
                    aria-label={t("editItem")}
                    onClick={() =>
                      setEditingSoap({
                        outputId: out.id,
                        section,
                        index: idx,
                        value: item.text ?? item.source_quote ?? "",
                      })
                    }
                    className="inline-flex size-8 shrink-0 items-center justify-center rounded-control text-ink-3 hover:bg-surface hover:text-ink"
                  >
                    <Pencil aria-hidden={true} className="size-3.5" strokeWidth={1.75} />
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <section className="space-y-4" data-testid="clinical-outputs-section">
      {/* Khung tạo đồng thời Bệnh án SOAP + Bản dặn dò trong 1 lần gọi AI */}
      <div className="rounded-card border border-line bg-surface p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2">
              <Stethoscope aria-hidden={true} className="size-4 text-sen" strokeWidth={1.75} />
              <h2 className="text-body font-semibold text-ink">{t("heading")}</h2>
            </div>
            <p className="text-caption text-ink-2">{t("description")}</p>
          </div>
          <Button
            variant="primary"
            disabled={generating}
            aria-busy={generating}
            data-testid="clinical-generate-btn"
            onClick={() => void handleGenerateBundle()}
            className="shrink-0"
          >
            <FileText aria-hidden={true} className="size-4" strokeWidth={1.75} />
            {generating ? t("generating") : t("generateBundle")}
          </Button>
        </div>

        {/* Dòng nhắc bản nháp bắt buộc (không thể gỡ) */}
        <p
          data-testid="clinical-disclaimer"
          className="mt-3 rounded-control border border-line bg-surface-2 px-3 py-2 text-caption font-medium text-ink"
        >
          {t("disclaimer")}
        </p>
      </div>

      {genError ? (
        <Banner
          kind={genError.kind === "quota" ? "quota" : "expiring"}
          action={
            genError.kind === "generic" ? (
              <Button
                variant="secondary"
                disabled={generating}
                data-testid="clinical-retry-btn"
                onClick={() => void handleGenerateBundle()}
              >
                <RefreshCw aria-hidden={true} className="size-4" strokeWidth={1.75} />
                {t("retry")}
              </Button>
            ) : undefined
          }
        >
          {genError.message}
        </Banner>
      ) : null}

      {/* THẺ 1: BẢN NHÁP BỆNH ÁN (SOAP) */}
      {latestSoap ? (
        <article
          data-testid="soap-note-card"
          data-output-id={latestSoap.id}
          data-output-status={latestSoap.status}
          className="rounded-card border border-line bg-surface p-4 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
            <div className="min-w-0">
              <h3 className="text-body font-semibold text-ink">{t("soapTitle")}</h3>
              <p className="mt-0.5 text-caption text-ink-3">{shortDate(latestSoap.created_at, locale)}</p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {latestSoap.status === "ready" ? (
                <Button
                  variant="secondary"
                  disabled={exportingKind === "soap_note"}
                  data-testid="soap-export-docx"
                  onClick={() => void handleExportDocx("soap_note", latestSoap.id)}
                >
                  <Download aria-hidden={true} className="size-4" strokeWidth={1.75} />
                  {exportingKind === "soap_note" ? t("exportingDocx") : t("exportDocx")}
                </Button>
              ) : null}
              <Button
                variant="ghost"
                disabled={deletingId === latestSoap.id}
                aria-label={t("delete")}
                data-testid="soap-delete-btn"
                onClick={() => void onDelete(latestSoap.id)}
              >
                <Trash2 aria-hidden={true} className="size-4 text-ink-3" strokeWidth={1.75} />
              </Button>
            </div>
          </div>

          <p className="rounded-control border border-line bg-surface-2 px-3 py-2 text-caption font-medium text-ink">
            {t("disclaimer")}
          </p>

          {latestSoap.status === "failed" ? (
            <div className="flex items-start gap-2 text-small text-tag-risk">
              <AlertTriangle aria-hidden={true} className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
              <p>{t("generateFailed")}</p>
            </div>
          ) : latestSoap.status === "ready" && isSoapNoteData(latestSoap.kind, latestSoap.data) ? (
            <div className="space-y-4">
              {latestSoap.data.removed_ungrounded_meds &&
              latestSoap.data.removed_ungrounded_meds.length > 0 ? (
                <div
                  data-testid="clinical-removed-meds"
                  className="rounded-control border border-line bg-surface-2 p-3 text-caption text-tag-risk"
                >
                  {t("removedUngroundedMeds", {
                    meds: latestSoap.data.removed_ungrounded_meds.join(", "),
                  })}
                </div>
              ) : null}

              {/* Khối nổi bật Tiền sử dị ứng / Chống chỉ định */}
              <div
                data-testid="soap-allergy-block"
                data-has-allergy={latestSoap.data.tien_su_di_ung.has_allergy_mention ? "true" : "false"}
                className={
                  latestSoap.data.tien_su_di_ung.has_allergy_mention
                    ? "rounded-control border-2 border-tag-risk bg-surface-2 p-3 space-y-2"
                    : "rounded-control border border-line bg-surface-2/40 p-3 space-y-1.5"
                }
              >
                <div className="flex items-center gap-1.5">
                  <AlertTriangle
                    aria-hidden={true}
                    className={
                      latestSoap.data.tien_su_di_ung.has_allergy_mention
                        ? "size-4 text-tag-risk"
                        : "size-4 text-ink-3"
                    }
                    strokeWidth={1.75}
                  />
                  <h4
                    className={
                      latestSoap.data.tien_su_di_ung.has_allergy_mention
                        ? "text-small font-semibold text-tag-risk"
                        : "text-small font-semibold text-ink"
                    }
                  >
                    {t("secAllergy")}
                  </h4>
                </div>
                {renderBulletList(
                  latestSoap,
                  latestSoap.data,
                  "tien_su_di_ung",
                  latestSoap.data.tien_su_di_ung.items,
                )}
              </div>

              {(
                [
                  { key: "ly_do_kham", label: t("secChiefComplaint"), bullets: latestSoap.data.ly_do_kham },
                  { key: "benh_su", label: t("secHistory"), bullets: latestSoap.data.benh_su },
                  { key: "thuoc_dang_dung", label: t("secCurrentMeds"), bullets: latestSoap.data.thuoc_dang_dung },
                  {
                    key: "chu_quan",
                    label: t("secSubjective"),
                    bullets: latestSoap.data.kham_xet_nghiem.chu_quan,
                  },
                  {
                    key: "khach_quan",
                    label: t("secObjective"),
                    bullets: latestSoap.data.kham_xet_nghiem.khach_quan,
                  },
                  { key: "danh_gia", label: t("secAssessment"), bullets: latestSoap.data.danh_gia },
                  { key: "ke_hoach", label: t("secPlan"), bullets: latestSoap.data.ke_hoach },
                ] as const
              ).map((sec) => (
                <div key={sec.key} className="space-y-1.5">
                  <h4 className="text-small font-semibold text-ink">{sec.label}</h4>
                  {renderBulletList(latestSoap, latestSoap.data as SoapNoteOutputData, sec.key, sec.bullets)}
                </div>
              ))}
            </div>
          ) : null}
        </article>
      ) : null}

      {/* THẺ 2: BẢN DẶN DÒ BỆNH NHÂN */}
      {latestInst ? (
        <article
          data-testid="patient-instructions-card"
          data-output-id={latestInst.id}
          data-output-status={latestInst.status}
          className="rounded-card border border-line bg-surface p-4 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
            <div className="min-w-0">
              <h3 className="text-body font-semibold text-ink">{t("instructionsTitle")}</h3>
              <p className="mt-0.5 text-caption text-ink-3">{shortDate(latestInst.created_at, locale)}</p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {latestInst.status === "ready" &&
              isPatientInstructionsData(latestInst.kind, latestInst.data) ? (
                <>
                  <Button
                    variant="primary"
                    data-testid="share-instructions-zalo"
                    onClick={() =>
                      void handleShareZalo(latestInst.data as PatientInstructionsOutputData)
                    }
                  >
                    <Share2 aria-hidden={true} className="size-4" strokeWidth={1.75} />
                    {t("shareZalo")}
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={exportingKind === "patient_instructions"}
                    data-testid="instructions-export-docx"
                    onClick={() => void handleExportDocx("patient_instructions", latestInst.id)}
                  >
                    <Download aria-hidden={true} className="size-4" strokeWidth={1.75} />
                    {exportingKind === "patient_instructions" ? t("exportingDocx") : t("exportDocx")}
                  </Button>
                </>
              ) : null}
              <Button
                variant="ghost"
                disabled={deletingId === latestInst.id}
                aria-label={t("delete")}
                data-testid="instructions-delete-btn"
                onClick={() => void onDelete(latestInst.id)}
              >
                <Trash2 aria-hidden={true} className="size-4 text-ink-3" strokeWidth={1.75} />
              </Button>
            </div>
          </div>

          <p className="rounded-control border border-line bg-surface-2 px-3 py-2 text-caption font-medium text-ink">
            {t("disclaimer")}
          </p>

          {latestInst.status === "failed" ? (
            <div className="flex items-start gap-2 text-small text-tag-risk">
              <AlertTriangle aria-hidden={true} className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
              <p>{t("generateFailed")}</p>
            </div>
          ) : latestInst.status === "ready" &&
            isPatientInstructionsData(latestInst.kind, latestInst.data) ? (
            <div className="space-y-4">
              {latestInst.data.removed_ungrounded_meds &&
              latestInst.data.removed_ungrounded_meds.length > 0 ? (
                <div
                  data-testid="clinical-removed-meds"
                  className="rounded-control border border-line bg-surface-2 p-3 text-caption text-tag-risk"
                >
                  {t("removedUngroundedMeds", {
                    meds: latestInst.data.removed_ungrounded_meds.join(", "),
                  })}
                </div>
              ) : null}

              {/* 1. Thuốc & liều dùng */}
              <div className="space-y-2">
                <h4 className="text-small font-semibold text-ink">{t("instMedications")}</h4>
                {latestInst.data.thuoc.length === 0 ? (
                  <p className="text-caption italic text-ink-3">{t("notMentioned")}</p>
                ) : (
                  <ul className="space-y-2">
                    {latestInst.data.thuoc.map((med, idx) => {
                      const isEditing =
                        editingMed?.outputId === latestInst.id && editingMed.index === idx;
                      const startSec = findFirstStartSec(med.source_segment_ids);
                      return (
                        <li
                          key={`med-${idx}`}
                          data-testid="instructions-med-item"
                          className="rounded-control border border-line bg-surface-2/50 p-3 text-small"
                        >
                          {isEditing ? (
                            <div className="space-y-2">
                              <input
                                type="text"
                                data-testid="med-edit-name"
                                value={editingMed.ten_thuoc}
                                onChange={(e) =>
                                  setEditingMed((c) => (c ? { ...c, ten_thuoc: e.target.value } : null))
                                }
                                placeholder={t("medName")}
                                className="w-full rounded-control border border-line bg-surface px-2.5 py-1.5 text-small text-ink"
                              />
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                                <input
                                  type="text"
                                  data-testid="med-edit-dose"
                                  value={editingMed.lieu_dung}
                                  onChange={(e) =>
                                    setEditingMed((c) => (c ? { ...c, lieu_dung: e.target.value } : null))
                                  }
                                  placeholder={t("medDose")}
                                  className="rounded-control border border-line bg-surface px-2.5 py-1.5 text-small text-ink"
                                />
                                <input
                                  type="text"
                                  value={editingMed.cach_dung}
                                  onChange={(e) =>
                                    setEditingMed((c) => (c ? { ...c, cach_dung: e.target.value } : null))
                                  }
                                  placeholder={t("medUsage")}
                                  className="rounded-control border border-line bg-surface px-2.5 py-1.5 text-small text-ink"
                                />
                                <input
                                  type="text"
                                  value={editingMed.so_ngay}
                                  onChange={(e) =>
                                    setEditingMed((c) => (c ? { ...c, so_ngay: e.target.value } : null))
                                  }
                                  placeholder={t("medDays")}
                                  className="rounded-control border border-line bg-surface px-2.5 py-1.5 text-small text-ink"
                                />
                              </div>
                              <div className="flex items-center gap-2">
                                <Button
                                  variant="primary"
                                  disabled={savingEdit}
                                  data-testid="med-edit-save"
                                  onClick={() =>
                                    void handleSaveMedEdit(
                                      latestInst,
                                      latestInst.data as PatientInstructionsOutputData,
                                    )
                                  }
                                  className="h-9 px-3 text-caption"
                                >
                                  <Check aria-hidden={true} className="size-3.5" strokeWidth={2} />
                                  {t("save")}
                                </Button>
                                <Button
                                  variant="ghost"
                                  disabled={savingEdit}
                                  onClick={() => setEditingMed(null)}
                                  className="h-9 px-3 text-caption"
                                >
                                  <X aria-hidden={true} className="size-3.5" strokeWidth={2} />
                                  {t("cancel")}
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1 space-y-1">
                                <p className="font-semibold text-ink">{med.ten_thuoc}</p>
                                <div className="flex flex-wrap gap-x-4 gap-y-1 text-caption text-ink-2">
                                  <span>
                                    {t("medDose")}:{" "}
                                    {med.lieu_dung ? (
                                      <strong className="text-ink">{med.lieu_dung}</strong>
                                    ) : (
                                      <span
                                        data-testid="clinical-needs-confirmation"
                                        data-confirmation-field="numbers"
                                        className="rounded-control bg-surface px-1.5 py-0.5 font-medium text-tag-risk"
                                      >
                                        {t("needsConfirmation")}
                                      </span>
                                    )}
                                  </span>
                                  <span>
                                    {t("medUsage")}:{" "}
                                    {med.cach_dung ?? (
                                      <span className="text-ink-3">{t("needsConfirmation")}</span>
                                    )}
                                  </span>
                                  <span>
                                    {t("medDays")}:{" "}
                                    {med.so_ngay ?? (
                                      <span className="text-ink-3">{t("needsConfirmation")}</span>
                                    )}
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                  {med.needs_confirmation.map((field) => (
                                    <span
                                      key={field}
                                      data-testid="clinical-needs-confirmation"
                                      data-confirmation-field={field}
                                      className="inline-flex items-center gap-1 rounded-control bg-surface px-2 py-0.5 text-caption font-medium text-tag-risk"
                                    >
                                      <AlertTriangle aria-hidden={true} className="size-3" strokeWidth={1.75} />
                                      {confirmationLabel(field)}
                                    </span>
                                  ))}
                                  {startSec !== null && canPlay && onSeek ? (
                                    <button
                                      type="button"
                                      data-testid="clinical-play-source"
                                      data-start-sec={startSec}
                                      onClick={() => onSeek(startSec)}
                                      className="inline-flex min-h-7 items-center gap-1 rounded-control border border-line bg-surface px-2 py-0.5 text-caption text-sen hover:bg-bg"
                                    >
                                      <Play aria-hidden={true} className="size-3" strokeWidth={2} />
                                      {t("listenAt", { time: formatSecShort(startSec) })}
                                    </button>
                                  ) : null}
                                </div>
                              </div>
                              <button
                                type="button"
                                data-testid="instructions-edit-med"
                                aria-label={t("editItem")}
                                onClick={() =>
                                  setEditingMed({
                                    outputId: latestInst.id,
                                    index: idx,
                                    ten_thuoc: med.ten_thuoc,
                                    lieu_dung: med.lieu_dung ?? "",
                                    cach_dung: med.cach_dung ?? "",
                                    so_ngay: med.so_ngay ?? "",
                                  })
                                }
                                className="inline-flex size-8 shrink-0 items-center justify-center rounded-control text-ink-3 hover:bg-surface hover:text-ink"
                              >
                                <Pencil aria-hidden={true} className="size-3.5" strokeWidth={1.75} />
                              </button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {/* 2. Cần kiêng */}
              <div className="space-y-1.5">
                <h4 className="text-small font-semibold text-ink">{t("instAvoid")}</h4>
                {latestInst.data.can_kieng.length === 0 ? (
                  <p className="text-caption italic text-ink-3">{t("notMentioned")}</p>
                ) : (
                  <ul className="space-y-1.5 text-small text-ink">
                    {latestInst.data.can_kieng.map((b, i) => (
                      <li key={`kieng-${i}`} className="rounded-control bg-surface-2/50 px-3 py-2">
                        {b.text ?? t("needsDoctorCheckFromAudio")}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* 3. Dấu hiệu cần đi khám ngay */}
              <div className="space-y-1.5">
                <h4 className="text-small font-semibold text-ink">{t("instRedFlags")}</h4>
                {latestInst.data.dau_hieu_can_di_kham_ngay.length === 0 ? (
                  <p className="text-caption italic text-ink-3">{t("notMentioned")}</p>
                ) : (
                  <ul className="space-y-1.5 text-small text-ink">
                    {latestInst.data.dau_hieu_can_di_kham_ngay.map((b, i) => (
                      <li key={`rf-${i}`} className="rounded-control bg-surface-2/50 px-3 py-2">
                        {b.text ?? t("needsDoctorCheckFromAudio")}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* 4. Hẹn tái khám + xác nhận ngày + tải .ics */}
              <div className="space-y-2 rounded-control border border-line bg-surface-2/40 p-3" data-testid="followup-block">
                <h4 className="text-small font-semibold text-ink">{t("instFollowUp")}</h4>
                {!latestInst.data.tai_kham ? (
                  <p className="text-caption italic text-ink-3">{t("notMentioned")}</p>
                ) : (
                  <div className="space-y-2 text-small">
                    <div className="flex flex-wrap items-center gap-2">
                      {latestInst.data.tai_kham.date_iso ? (
                        <span className="font-medium text-ink" data-testid="followup-date-value">
                          {latestInst.data.tai_kham.date_text &&
                          latestInst.data.tai_kham.date_text !== latestInst.data.tai_kham.date_iso
                            ? `${latestInst.data.tai_kham.date_text} (${formatIsoDdMmYyyy(latestInst.data.tai_kham.date_iso)})`
                            : formatIsoDdMmYyyy(latestInst.data.tai_kham.date_iso)}
                        </span>
                      ) : (
                        <span className="text-ink-2" data-testid="followup-ambiguous-text">
                          {latestInst.data.tai_kham.date_text || t("needsConfirmation")}
                        </span>
                      )}

                      {!isFollowUpDateConfirmed(latestInst.data.tai_kham) ? (
                        <span
                          data-testid="clinical-needs-confirmation"
                          data-confirmation-field="follow_up"
                          className="rounded-control bg-surface px-2 py-0.5 text-caption font-medium text-tag-risk"
                        >
                          {t("confirmFollowUp")}
                        </span>
                      ) : null}
                    </div>

                    {latestInst.data.tai_kham.note ? (
                      <p className="text-caption text-ink-2">{latestInst.data.tai_kham.note}</p>
                    ) : null}

                    {isFollowUpDateConfirmed(latestInst.data.tai_kham) ? (
                      <Button
                        variant="secondary"
                        data-testid="followup-ics-btn"
                        onClick={() =>
                          handleDownloadFollowUpIcs(latestInst.data as PatientInstructionsOutputData)
                        }
                      >
                        <CalendarPlus aria-hidden={true} className="size-4 text-sen" strokeWidth={1.75} />
                        {t("downloadFollowUpIcs")}
                      </Button>
                    ) : latestInst.data.tai_kham.date_iso ? (
                      <Button
                        variant="primary"
                        disabled={confirmingFollowUp}
                        data-testid="followup-confirm-btn"
                        onClick={() => void handleConfirmFollowUp(latestInst.id)}
                      >
                        <Check aria-hidden={true} className="size-4" strokeWidth={2} />
                        {t("confirmFollowUpBtn")}
                      </Button>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="date"
                          data-testid="followup-date-input"
                          value={manualFollowUpDate}
                          onChange={(e) => setManualFollowUpDate(e.target.value)}
                          className="min-h-10 rounded-control border border-line bg-surface px-2.5 text-small text-ink"
                        />
                        <Button
                          variant="secondary"
                          disabled={confirmingFollowUp || !manualFollowUpDate}
                          data-testid="followup-confirm-btn"
                          onClick={() =>
                            void handleConfirmFollowUp(latestInst.id, manualFollowUpDate)
                          }
                        >
                          <Check aria-hidden={true} className="size-4" strokeWidth={2} />
                          {t("confirmFollowUpBtn")}
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </article>
      ) : null}
    </section>
  );
}

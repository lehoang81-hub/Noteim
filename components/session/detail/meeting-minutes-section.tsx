"use client";

import { AlertTriangle, Download, FileText, RefreshCw, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Banner } from "@/components/ui/feedback";
import { TextField } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import { data, DataError, type SessionDetail } from "@/lib/data";
import { downloadSessionDocx } from "@/lib/export/docx/download-client";
import { shortDate } from "@/lib/format";
import {
  isMeetingMinutesData,
  MEETING_MINUTES_TEMPLATES,
  type MeetingMinutesMeta,
  type MeetingMinutesTemplate,
  type SessionOutputRecord,
} from "@/lib/outputs/types";

const META_STORAGE_KEY = "noteim-minutes-meta";
const DOTS = "……………";

type StoredMeta = {
  governing_body: string;
  organization: string;
  document_number: string;
  locality: string;
  extra_unit: string;
  school_year: string;
};

const EMPTY_STORED: StoredMeta = {
  governing_body: "",
  organization: "",
  document_number: "",
  locality: "",
  extra_unit: "",
  school_year: "",
};

function readStoredMeta(): StoredMeta {
  if (typeof window === "undefined") return EMPTY_STORED;
  try {
    const raw = window.localStorage.getItem(META_STORAGE_KEY);
    if (!raw) return EMPTY_STORED;
    const parsed = JSON.parse(raw) as Partial<StoredMeta>;
    return {
      governing_body: typeof parsed.governing_body === "string" ? parsed.governing_body.slice(0, 120) : "",
      organization: typeof parsed.organization === "string" ? parsed.organization.slice(0, 120) : "",
      // Số văn bản mỗi buổi một khác: KHÔNG nhớ từ lần trước.
      document_number: "",
      locality: typeof parsed.locality === "string" ? parsed.locality.slice(0, 80) : "",
      extra_unit: typeof parsed.extra_unit === "string" ? parsed.extra_unit.slice(0, 80) : "",
      school_year: typeof parsed.school_year === "string" ? parsed.school_year.slice(0, 40) : "",
    };
  } catch {
    return EMPTY_STORED;
  }
}

function writeStoredMeta(next: StoredMeta): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(META_STORAGE_KEY, JSON.stringify({ ...next, document_number: "" }));
  } catch {
    // Bỏ qua khi bộ nhớ trình duyệt bị chặn hoặc đầy
  }
}

const TEMPLATE_LABEL_KEY: Record<MeetingMinutesTemplate, string> = {
  agency: "minutesTplAgency",
  neighborhood: "minutesTplNeighborhood",
  parents: "minutesTplParents",
};

export function MeetingMinutesSection({
  detail,
  minutesOutputs,
  onChanged,
  onDelete,
  deletingId,
}: {
  detail: SessionDetail;
  minutesOutputs: SessionOutputRecord[];
  onChanged: () => void;
  onDelete: (outputId: string) => Promise<void>;
  deletingId: string | null;
}) {
  const t = useTranslations("outputs");
  const locale = useLocale();
  const toast = useToast();

  const [template, setTemplate] = useState<MeetingMinutesTemplate>("agency");
  const [form, setForm] = useState<StoredMeta>(() => readStoredMeta());
  const [generating, setGenerating] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [genError, setGenError] = useState<{ kind: "quota" | "generic"; message: string } | null>(null);

  function updateField(key: keyof StoredMeta, value: string) {
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      writeStoredMeta(next);
      return next;
    });
  }

  function buildMetaPayload(): Partial<MeetingMinutesMeta> {
    return {
      governing_body: form.governing_body.trim() || null,
      organization: form.organization.trim() || null,
      document_number: form.document_number.trim() || null,
      locality: form.locality.trim() || null,
      date_iso: null, // máy chủ tự điền ngày theo giờ Việt Nam (UTC+7)
      extra_unit: form.extra_unit.trim() || null,
      school_year: template === "parents" ? form.school_year.trim() || null : null,
    };
  }

  async function handleGenerate(targetTpl: MeetingMinutesTemplate = template) {
    if (generating) return;
    setGenerating(true);
    setGenError(null);
    try {
      const res = await data.sessions.createOutput(detail.id, "meeting_minutes", {
        template: targetTpl,
        meta: buildMetaPayload(),
      });
      if (res.output.status === "failed") {
        setGenError({ kind: "generic", message: t("generateFailed") });
      } else {
        toast.show({
          tone: "success",
          message: res.cached ? t("cachedToast") : t("minutesCreatedToast"),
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

  async function handleDownload(outputId: string) {
    if (downloadingId) return;
    setDownloadingId(outputId);
    try {
      await downloadSessionDocx(detail.id, "minutes", outputId);
      toast.show({ tone: "success", message: t("docxDownloaded") });
    } catch (err) {
      const code = err instanceof Error ? err.message : "export_failed";
      toast.show({
        tone: "error",
        message:
          code === "rate_limited"
            ? t("docxRateLimited")
            : code === "export_too_large"
              ? t("docxTooLarge")
              : t("docxDownloadError"),
      });
    } finally {
      setDownloadingId(null);
    }
  }

  return (
    <section
      className="space-y-4 rounded-card border border-line bg-surface p-4"
      data-testid="minutes-section"
    >
      <div className="space-y-1">
        <h2 className="text-body font-semibold text-ink">{t("minutesHeading")}</h2>
        <p className="text-caption text-ink-2">{t("minutesDescription")}</p>
      </div>

      {/* Chọn 1 trong 3 mẫu văn bản hành chính Việt Nam */}
      <div
        role="radiogroup"
        aria-label={t("minutesTemplateLabel")}
        className="flex flex-wrap gap-2"
      >
        {MEETING_MINUTES_TEMPLATES.map((tpl) => (
          <button
            key={tpl}
            type="button"
            role="radio"
            aria-checked={template === tpl}
            data-testid={`minutes-tpl-${tpl}`}
            onClick={() => setTemplate(tpl)}
            className={cn(
              "min-h-11 rounded-control border px-3 text-small font-medium transition-colors ease-noteim duration-(--t-quick)",
              template === tpl
                ? "border-sen bg-sen/10 text-ink"
                : "border-line bg-surface text-ink-2 hover:bg-surface-2",
            )}
          >
            {t(TEMPLATE_LABEL_KEY[tpl])}
          </button>
        ))}
      </div>

      {/* Form thông tin hành chính tự nhập (AI không đụng, nhớ trên localStorage) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextField
          label={t("minutesGoverningBody")}
          placeholder={t("minutesGoverningBodyPlaceholder")}
          value={form.governing_body}
          onChange={(e) => updateField("governing_body", e.target.value)}
        />
        <TextField
          label={t("minutesOrganization")}
          placeholder={t("minutesOrganizationPlaceholder")}
          value={form.organization}
          onChange={(e) => updateField("organization", e.target.value)}
        />
        <TextField
          label={t("minutesDocNumber")}
          placeholder={t("minutesDocNumberPlaceholder")}
          value={form.document_number}
          onChange={(e) => updateField("document_number", e.target.value)}
        />
        <TextField
          label={t("minutesLocality")}
          placeholder={t("minutesLocalityPlaceholder")}
          value={form.locality}
          onChange={(e) => updateField("locality", e.target.value)}
        />
        {template === "neighborhood" ? (
          <TextField
            label={t("minutesNeighborhoodUnit")}
            placeholder={t("minutesNeighborhoodUnitPlaceholder")}
            value={form.extra_unit}
            onChange={(e) => updateField("extra_unit", e.target.value)}
          />
        ) : null}
        {template === "parents" ? (
          <>
            <TextField
              label={t("minutesClassLabel")}
              placeholder={t("minutesClassPlaceholder")}
              value={form.extra_unit}
              onChange={(e) => updateField("extra_unit", e.target.value)}
            />
            <TextField
              label={t("minutesSchoolYear")}
              placeholder={t("minutesSchoolYearPlaceholder")}
              value={form.school_year}
              onChange={(e) => updateField("school_year", e.target.value)}
            />
          </>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          disabled={generating}
          aria-busy={generating}
          data-testid="minutes-generate-btn"
          onClick={() => void handleGenerate(template)}
        >
          <FileText aria-hidden={true} className="size-4" strokeWidth={1.75} />
          {generating ? t("generating") : t("minutesGenerateBtn")}
        </Button>
      </div>

      {genError ? (
        <Banner
          kind={genError.kind === "quota" ? "quota" : "expiring"}
          action={
            genError.kind === "generic" ? (
              <Button
                variant="secondary"
                disabled={generating}
                onClick={() => void handleGenerate(template)}
              >
                {t("retry")}
              </Button>
            ) : undefined
          }
        >
          {genError.message}
        </Banner>
      ) : null}

      {/* Danh sách biên bản họp đã tạo */}
      {minutesOutputs.length > 0 ? (
        <div className="space-y-3">
          {minutesOutputs.map((out) => {
            const validData = isMeetingMinutesData(out.kind, out.data) ? out.data : null;
            return (
              <article
                key={out.id}
                data-testid="minutes-output-card"
                data-output-id={out.id}
                data-output-status={out.status}
                className="rounded-card border border-line bg-surface-2/40 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-small font-semibold text-ink">
                        {validData
                          ? `${t("kindMeetingMinutes")} (${t(TEMPLATE_LABEL_KEY[validData.template])})`
                          : t("kindMeetingMinutes")}
                      </h3>
                      <span
                        className={
                          out.status === "ready"
                            ? "rounded-control bg-surface px-2 py-0.5 text-caption text-ink-2"
                            : out.status === "failed"
                              ? "rounded-control bg-surface px-2 py-0.5 text-caption text-tag-risk"
                              : "rounded-control bg-surface px-2 py-0.5 text-caption text-ink-3"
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
                    {out.status === "ready" && validData ? (
                      <Button
                        variant="primary"
                        disabled={downloadingId === out.id}
                        data-testid="minutes-download-docx"
                        onClick={() => void handleDownload(out.id)}
                      >
                        <Download aria-hidden={true} className="size-4" strokeWidth={1.75} />
                        {downloadingId === out.id ? t("docxDownloading") : t("downloadWord")}
                      </Button>
                    ) : null}
                    {out.status === "failed" ? (
                      <Button
                        variant="secondary"
                        disabled={generating}
                        onClick={() => void handleGenerate(validData?.template ?? template)}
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
                      onClick={() => void onDelete(out.id)}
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
                ) : out.status === "ready" && validData ? (
                  <div className="mt-3 space-y-3">
                    <div
                      className="max-h-80 space-y-2 overflow-y-auto rounded-control border border-line bg-surface p-3 text-small text-ink"
                      data-testid="minutes-preview"
                    >
                      <p className="font-semibold">
                        {validData.content.ten_cuoc_hop || DOTS}
                      </p>
                      <p className="text-caption text-ink-2">
                        {t("minutesPreviewTime")}: {validData.content.thoi_gian || DOTS}
                      </p>
                      <p className="text-caption text-ink-2">
                        {t("minutesPreviewLocation")}: {validData.content.dia_diem || DOTS}
                      </p>
                      <p className="text-caption text-ink-2">
                        {t("minutesPreviewChair")}: {validData.content.chu_tri || DOTS}
                      </p>
                      <p className="text-caption text-ink-2">
                        {t("minutesPreviewSecretary")}: {validData.content.thu_ky || DOTS}
                      </p>

                      {validData.content.noi_dung.length > 0 ? (
                        <div className="space-y-1.5 pt-1">
                          {validData.content.noi_dung.map((sec, idx) => (
                            <div key={`${out.id}-nd-${idx}`} className="space-y-0.5">
                              <p className="font-medium break-words">
                                {idx + 1}. {sec.van_de}
                              </p>
                              {sec.y_kien.map((yk, j) => (
                                <p key={`${out.id}-yk-${idx}-${j}`} className="pl-3 text-caption text-ink-2 break-words">
                                  - {yk}
                                </p>
                              ))}
                            </div>
                          ))}
                        </div>
                      ) : null}

                      {validData.content.ket_luan.length > 0 ? (
                        <div className="space-y-1 pt-1">
                          <p className="font-medium">{t("minutesPreviewConclusions")}</p>
                          {validData.content.ket_luan.map((kl, idx) => (
                            <p key={`${out.id}-kl-${idx}`} className="pl-3 text-caption text-ink-2 break-words">
                              - {kl}
                            </p>
                          ))}
                        </div>
                      ) : null}
                    </div>

                    <p className="text-caption text-ink-3" data-testid="minutes-ai-disclaimer">
                      {t("minutesAiDisclaimer")}
                    </p>
                  </div>
                ) : (
                  <p className="mt-3 text-small text-ink-3">{t("generating")}</p>
                )}
              </article>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

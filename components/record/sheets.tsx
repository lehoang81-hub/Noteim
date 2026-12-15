"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, FolderOpen, Mic, TriangleAlert } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Sheet } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { MicDrawing } from "@/components/ui/feedback";
import { Switch } from "@/components/ui/form";
import { cn } from "@/lib/cn";
import { data, useData, type Folder } from "@/lib/data";
import { templateName } from "@/lib/data/localize";
import { professionRequiresConsent } from "@/lib/intake-templates";
import { STUDY_TEMPLATE_ID } from "@/lib/study/types";
import type { ConsentReceipt, Lang } from "@/lib/data/types";

/*
 * Các bảng trượt của màn hình ghi (docs/03-screens.md mục 2):
 * - Xin quyền micro: lần đầu tiên trong đời, một câu giải thích + hình minh họa.
 * - Hỏi đồng ý ghi âm: bảng nhỏ tự đóng sau 3 giây, đóng là coi như đồng ý,
 *   có ô "Phát câu thông báo ghi âm". M6-02 (issue #44): thêm dòng Ngôn ngữ —
 *   chip ngôn ngữ chính (mặc định theo Cài đặt) và công tắc "Có thể có tiếng
 *   khác" (mặc định bật); bấm vào dòng ngôn ngữ thì hẹn giờ tự đóng chạy lại
 *   để người dùng kịp chọn, không thêm lần chạm nào cho người không cần đổi.
 * - Đổi mẫu: chạm tên mẫu ở giữa trên để đổi ngay trong lúc ghi.
 */

const SPEECH_LANGS: Array<{ id: Lang; labelKey: string }> = [
  // Tên ngôn ngữ theo NGÔN NGỮ GIAO DIỆN (summary.lang*) — thống nhất với các
  // chip khác (review PR #52 mục 6); giao diện vi/en không còn chữ Hàn trên chip
  { id: "vi", labelKey: "summary.langVi" },
  { id: "en", labelKey: "summary.langEn" },
  { id: "ko", labelKey: "summary.langKo" },
];

export type SpeechChoice = { primary_language: Lang; auto_detect: boolean };

/** Bảng xin quyền micro (lần đầu tiên). Đóng bằng Esc hoặc nền mờ là hủy. */
export function MicPermissionSheet({
  open,
  onCancel,
  onAllowed,
  micStatus,
}: {
  open: boolean;
  onCancel: () => void;
  /** Gọi khi đã đọc được micro (bấm "Cho phép micro" và được cấp quyền). */
  onAllowed: () => void;
  micStatus: string;
}) {
  const t = useTranslations("record");
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onCancel()} title={t("permissionTitle")} size="half">
      <div className="flex flex-col items-center gap-3 py-2 text-center">
        <MicDrawing className="size-20 text-ink-3" />
        <p className="max-w-[36ch] text-body text-ink-2">{t("permissionBody")}</p>
        {micStatus === "denied" ? <p className="text-small font-medium text-tag-risk">{t("micDeniedHint")}</p> : null}
        {micStatus === "unsupported" ? <p className="text-small font-medium text-tag-risk">{t("micUnsupportedHint")}</p> : null}
      </div>
      <Button
        variant="primary"
        block
        loading={micStatus === "asking"}
        onClick={onAllowed}
        className="mt-4"
      >
        <Mic aria-hidden={true} className="size-5" strokeWidth={1.75} />
        {t("allowMic")}
      </Button>
    </Sheet>
  );
}

/** Bảng hỏi đồng ý ghi âm: tự đóng sau 3 giây, đóng là coi như đồng ý.
 * GC-05 (đặc tả v1.1 §4.7): thêm dòng Thư mục — chọn thư mục để buổi mới
 * kế thừa mẫu của thư mục; không chọn thì dùng mẫu mặc định.
 * GC-05 (đặc tả v1.1 §4.6): mẫu nhạy cảm (requires_consent) thì bắt buộc biên
 * nhận: nhập ai đồng ý, TẮT tự đóng (tự đóng là đồng ý mà không có biên nhận
 * — sai luật), nút xác nhận khóa cho đến khi có tên. Luồng biên nhận giữ bản
 * GC khi gộp với GY1 (PR #76): ô "ai đồng ý" chỉ hiện với mẫu nhạy cảm. */
/**
 * P2-01 Gói sinh viên: bật chế độ "Buổi học" — buổi là buổi THƯỜNG về nhạy cảm
 * ('normal'), nhận biết qua mẫu hệ thống `student_lecture` (KHÔNG thêm cột).
 */
export type ClinicalStartChoice = {
  isHealthData: boolean;
  patientConsentAt?: string;
  /** P1.7b: buổi làm việc với khách hàng (Gói luật sư). */
  isPrivileged?: boolean;
  /** P3-01 Gói KTS: buổi khách hàng của studio (mức 'client'). */
  isClientData?: boolean;
  /** Mốc thời điểm khách đồng ý ghi âm (ISO) — dùng chung cho luật sư và Gói KTS. */
  clientConsentAt?: string;
  /** P2-01 Gói sinh viên: dùng mẫu hệ thống "Buổi học" cho buổi này. */
  studyMode?: boolean;
};

export function ConsentSheet({
  open,
  defaultLanguage,
  defaultAutoDetect,
  defaultTemplateId,
  doctorBetaEligible = false,
  defaultClinicalMode = false,
  lawyerBetaEligible = false,
  defaultLawyerMode = false,
  ktsBetaEligible = false,
  defaultKtsMode = false,
  studentBetaEligible = false,
  defaultStudyMode = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  /** Ngôn ngữ chính mặc định theo Cài đặt (M6-02) */
  defaultLanguage: Lang;
  /** Công tắc "Có thể có tiếng khác" mặc định theo Cài đặt */
  defaultAutoDetect: boolean;
  /** Mẫu sẽ dùng khi không chọn thư mục (GC-05): quyết định có cần biên nhận không */
  defaultTemplateId: string | null;
  /** P1.7a: chỉ tài khoản được bật beta Gói bác sĩ mới thấy công tắc chế độ khám bệnh */
  doctorBetaEligible?: boolean;
  /** P1.7a: mặc định bật chế độ khám bệnh theo Cài đặt > Gói bác sĩ */
  defaultClinicalMode?: boolean;
  /** P1.7b: chỉ tài khoản được bật beta Gói luật sư mới thấy công tắc buổi làm việc với khách hàng */
  lawyerBetaEligible?: boolean;
  /** P1.7b: mặc định bật theo Cài đặt > Gói luật sư */
  defaultLawyerMode?: boolean;
  /** P3-01: chỉ tài khoản được bật beta Gói KTS mới thấy công tắc "Buổi khách hàng của studio" */
  ktsBetaEligible?: boolean;
  /** P3-01: mặc định bật theo Cài đặt > Gói KTS */
  defaultKtsMode?: boolean;
  /** P2-01: chỉ tài khoản được bật beta Gói sinh viên mới thấy công tắc "Buổi học" */
  studentBetaEligible?: boolean;
  /** P2-01: mặc định bật theo Cài đặt > Gói sinh viên */
  defaultStudyMode?: boolean;
  /** announced: có phát câu thông báo ghi âm hay không; folderId: thư mục
   * chọn cho buổi mới (null là không thuộc thư mục nào); receipts: biên nhận
   * khi mẫu nhạy cảm (không có khi mẫu thường); clinical: chế độ khám bệnh */
  onConfirm: (
    announced: boolean,
    speech: SpeechChoice,
    folderId: string | null,
    receipts?: ConsentReceipt[],
    clinical?: ClinicalStartChoice,
  ) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("record");
  // P2-01: khóa riêng Buổi học lấy từ khối "study" (không thêm khóa vào khối "record" dùng chung)
  const tStudy = useTranslations("study");
  const tr = useTranslations(); // tên ngôn ngữ ở namespace settings (M6-02)
  const folders = useData(() => data.folders.list(), []);
  const templates = useData(() => data.account.templates(), []);
  const [announce, setAnnounce] = useState(false);
  const [language, setLanguage] = useState<Lang>(defaultLanguage);
  const [autoDetect, setAutoDetect] = useState(defaultAutoDetect);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [who, setWho] = useState("");
  const [clinicalMode, setClinicalMode] = useState<boolean>(doctorBetaEligible && defaultClinicalMode);
  const [clinicalConsentChecked, setClinicalConsentChecked] = useState(false);
  const [lawyerMode, setLawyerMode] = useState<boolean>(lawyerBetaEligible && defaultLawyerMode);
  const [lawyerConsentChecked, setLawyerConsentChecked] = useState(false);
  const [ktsMode, setKtsMode] = useState<boolean>(ktsBetaEligible && defaultKtsMode);
  const [ktsConsentChecked, setKtsConsentChecked] = useState(false);
  const [studyMode, setStudyMode] = useState<boolean>(studentBetaEligible && defaultStudyMode);

  // Đồng bộ công tắc mặc định khi hồ sơ vừa nạp xong và bảng mới mở
  const [prevDefaultClinical, setPrevDefaultClinical] = useState(doctorBetaEligible && defaultClinicalMode);
  const nextDefaultClinical = doctorBetaEligible && defaultClinicalMode;
  if (nextDefaultClinical !== prevDefaultClinical) {
    setPrevDefaultClinical(nextDefaultClinical);
    setClinicalMode(nextDefaultClinical);
  }
  const [prevDefaultLawyer, setPrevDefaultLawyer] = useState(lawyerBetaEligible && defaultLawyerMode);
  const nextDefaultLawyer = lawyerBetaEligible && defaultLawyerMode;
  if (nextDefaultLawyer !== prevDefaultLawyer) {
    setPrevDefaultLawyer(nextDefaultLawyer);
    setLawyerMode(nextDefaultLawyer);
  }
  const [prevDefaultKts, setPrevDefaultKts] = useState(ktsBetaEligible && defaultKtsMode);
  const nextDefaultKts = ktsBetaEligible && defaultKtsMode;
  if (nextDefaultKts !== prevDefaultKts) {
    setPrevDefaultKts(nextDefaultKts);
    setKtsMode(nextDefaultKts);
  }
  const [prevDefaultStudy, setPrevDefaultStudy] = useState(studentBetaEligible && defaultStudyMode);
  const nextDefaultStudy = studentBetaEligible && defaultStudyMode;
  if (nextDefaultStudy !== prevDefaultStudy) {
    setPrevDefaultStudy(nextDefaultStudy);
    setStudyMode(nextDefaultStudy);
  }

  const latest = useRef({
    announce,
    language,
    autoDetect,
    folderId,
    who,
    clinicalMode,
    clinicalConsentChecked,
    lawyerMode,
    lawyerConsentChecked,
    ktsMode,
    ktsConsentChecked,
    studyMode,
  });
  useEffect(() => {
    latest.current = {
      announce,
      language,
      autoDetect,
      folderId,
      who,
      clinicalMode,
      clinicalConsentChecked,
      lawyerMode,
      lawyerConsentChecked,
      ktsMode,
      ktsConsentChecked,
      studyMode,
    };
  }, [announce, language, autoDetect, folderId, who, clinicalMode, clinicalConsentChecked, lawyerMode, lawyerConsentChecked, ktsMode, ktsConsentChecked, studyMode]);

  // Mẫu sẽ dùng theo thư mục chọn (kế thừa, đặc tả §4.7); mẫu nhạy cảm cần
  // biên nhận trước khi ghi (đặc tả §4.6). Khi đang bật chế độ khám bệnh (P1.7a)
  // hay buổi làm việc với khách hàng (P1.7b), dùng ô xác nhận đồng ý (không yêu cầu
  // nhập tên để tránh lộ PII).
  const folder = folderId ? (folders.data ?? []).find((f) => f.id === folderId) : null;
  // P2-01: Buổi học dùng mẫu hệ thống `student_lecture` — chế độ thắng cả mẫu thư mục
  const resolvedTemplateId = studyMode
    ? STUDY_TEMPLATE_ID
    : folder?.template_id ?? defaultTemplateId ?? (templates.data?.[0]?.id ?? null);
  const resolvedProfession = templates.data?.find((tp) => tp.id === resolvedTemplateId)?.profession;
  const needsReceipt = !clinicalMode && !lawyerMode && !ktsMode && !studyMode && professionRequiresConsent(resolvedProfession);
  const blocksAutoClose = needsReceipt || clinicalMode || lawyerMode || ktsMode;
  const receiptReady = clinicalMode
    ? clinicalConsentChecked
    : lawyerMode
      ? lawyerConsentChecked
      : ktsMode
        ? ktsConsentChecked
        : !needsReceipt || who.trim().length > 0;

  // Tự đóng sau 3 giây: đóng là coi như đồng ý (docs/03-screens.md mục 2).
  // Bấm chip ngôn ngữ hay công tắc thì hẹn giờ chạy lại — người dùng đang
  // tương tác thì không tự đóng giữa chừng. Mẫu nhạy cảm / chế độ khám bệnh KHÔNG tự đóng.
  const [interactedAt, setInteractedAt] = useState(0);
  useEffect(() => {
    if (!open || blocksAutoClose) return;
    const id = window.setTimeout(
      () =>
        onConfirm(
          latest.current.announce,
          { primary_language: latest.current.language, auto_detect: latest.current.autoDetect },
          latest.current.folderId,
          undefined,
          { isHealthData: false },
        ),
      3000,
    );
    return () => window.clearTimeout(id);
    // confirm đọc qua ref nên không cần vào deps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, interactedAt, blocksAutoClose]);

  /** Biên nhận khi mẫu nhạy cảm, chế độ khám bệnh hoặc buổi làm việc với khách hàng. */
  function buildConfirmPayload(): { receipts?: ConsentReceipt[]; clinical: ClinicalStartChoice } {
    const nowIso = new Date().toISOString();
    // P2-01: Buổi học — nhắc xin phép giảng viên, KHÔNG chặn, KHÔNG biên nhận,
    // không đổi mức nhạy cảm (buổi thường 'normal').
    if (latest.current.studyMode) {
      return {
        receipts: undefined,
        clinical: { isHealthData: false, studyMode: true },
      };
    }
    if (latest.current.ktsMode) {
      return {
        receipts: [
          {
            id: `cr-${Date.now().toString(36)}`,
            who: [t("ktsConsentClientLabel")],
            at: nowIso,
            method: "button",
            announcement_text: t("ktsConsentScript"),
          },
        ],
        clinical: {
          isHealthData: false,
          isClientData: true,
          clientConsentAt: nowIso,
        },
      };
    }
    if (latest.current.lawyerMode) {
      return {
        receipts: [
          {
            id: `cr-${Date.now().toString(36)}`,
            who: [t("lawyerConsentClientLabel")],
            at: nowIso,
            method: "button",
            announcement_text: t("lawyerConsentScript"),
          },
        ],
        clinical: {
          isHealthData: false,
          isPrivileged: true,
          clientConsentAt: nowIso,
        },
      };
    }
    if (latest.current.clinicalMode) {
      return {
        receipts: [
          {
            id: `cr-${Date.now().toString(36)}`,
            who: [t("clinicalConsentPatientLabel")],
            at: nowIso,
            method: "button",
            announcement_text: t("clinicalConsentScript"),
          },
        ],
        clinical: {
          isHealthData: true,
          patientConsentAt: nowIso,
        },
      };
    }
    if (!needsReceipt) {
      return { receipts: undefined, clinical: { isHealthData: false } };
    }
    return {
      receipts: [
        {
          id: `cr-${Date.now().toString(36)}`,
          who: latest.current.who.split(",").map((s) => s.trim()).filter(Boolean),
          at: nowIso,
          method: "button",
          announcement_text: latest.current.announce ? t("announceSentence") : undefined,
        },
      ],
      clinical: { isHealthData: false },
    };
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next && receiptReady) {
          const payload = buildConfirmPayload();
          onConfirm(
            latest.current.announce,
            { primary_language: latest.current.language, auto_detect: latest.current.autoDetect },
            latest.current.folderId,
            payload.receipts,
            payload.clinical,
          );
        }
      }}
      title={t("consentTitle")}
      size="half"
    >
      <div className="flex flex-col gap-3 py-1">
        {studentBetaEligible ? (
          <div className="rounded-block border border-line bg-surface-2 p-3" data-testid="study-mode-box">
            <Switch
              checked={studyMode}
              onCheckedChange={(v) => {
                setStudyMode(v);
                if (v) {
                  setClinicalMode(false);
                  setClinicalConsentChecked(false);
                  setLawyerMode(false);
                  setLawyerConsentChecked(false);
                  setKtsMode(false);
                  setKtsConsentChecked(false);
                }
                setInteractedAt((n) => n + 1);
              }}
              label={tStudy("studyModeToggle")}
            />
            {studyMode ? (
              <div className="mt-3 space-y-2.5 border-t border-line pt-3">
                {/* P2-01: màn đồng ý NHẸ — chỉ nhắc, không chặn ghi (khuôn consent_reminder) */}
                <p
                  data-testid="study-consent-reminder"
                  className="rounded-control border border-line bg-surface p-2.5 text-small text-ink-2"
                >
                  {tStudy("studyConsentReminder")}
                </p>
                <p className="text-caption text-ink-3">{t("legalReviewNote")}</p>
              </div>
            ) : null}
          </div>
        ) : null}
        {ktsBetaEligible ? (
          <div className="rounded-block border border-line bg-surface-2 p-3" data-testid="kts-mode-box">
            <Switch
              checked={ktsMode}
              onCheckedChange={(v) => {
                setKtsMode(v);
                setKtsConsentChecked(false);
                if (v) {
                  setClinicalMode(false);
                  setClinicalConsentChecked(false);
                  setLawyerMode(false);
                  setLawyerConsentChecked(false);
                }
                setInteractedAt((n) => n + 1);
              }}
              label={t("ktsModeToggle")}
            />
            {ktsMode ? (
              <div className="mt-3 space-y-2.5 border-t border-line pt-3">
                <p className="text-caption font-medium text-ink">{t("ktsConsentScriptLabel")}</p>
                <p
                  data-testid="kts-consent-script"
                  className="rounded-control border border-line bg-surface p-2.5 text-small italic text-ink-2"
                >
                  {t("ktsConsentScript")}
                </p>
                <label className="flex min-h-11 cursor-pointer items-start gap-2.5 pt-1 text-small font-medium text-ink">
                  <input
                    type="checkbox"
                    data-testid="kts-consent-checkbox"
                    checked={ktsConsentChecked}
                    onChange={(e) => setKtsConsentChecked(e.target.checked)}
                    className="mt-0.5 size-5 shrink-0 accent-[var(--sen)]"
                  />
                  <span>{t("ktsConsentConfirmLabel")}</span>
                </label>
                <p className="text-caption text-ink-3">{t("legalReviewNote")}</p>
              </div>
            ) : null}
          </div>
        ) : null}
        {lawyerBetaEligible ? (
          <div className="rounded-block border border-line bg-surface-2 p-3" data-testid="lawyer-mode-box">
            <Switch
              checked={lawyerMode}
              onCheckedChange={(v) => {
                setLawyerMode(v);
                setLawyerConsentChecked(false);
                if (v) {
                  setClinicalMode(false);
                  setClinicalConsentChecked(false);
                  setKtsMode(false);
                  setKtsConsentChecked(false);
                }
                setInteractedAt((n) => n + 1);
              }}
              label={t("lawyerModeToggle")}
            />
            {lawyerMode ? (
              <div className="mt-3 space-y-2.5 border-t border-line pt-3">
                <p className="text-caption font-medium text-ink">{t("lawyerConsentScriptLabel")}</p>
                <p
                  data-testid="lawyer-consent-script"
                  className="rounded-control border border-line bg-surface p-2.5 text-small italic text-ink-2"
                >
                  {t("lawyerConsentScript")}
                </p>
                <label className="flex min-h-11 cursor-pointer items-start gap-2.5 pt-1 text-small font-medium text-ink">
                  <input
                    type="checkbox"
                    data-testid="lawyer-consent-checkbox"
                    checked={lawyerConsentChecked}
                    onChange={(e) => setLawyerConsentChecked(e.target.checked)}
                    className="mt-0.5 size-5 shrink-0 accent-[var(--sen)]"
                  />
                  <span>{t("lawyerConsentConfirmLabel")}</span>
                </label>
              </div>
            ) : null}
          </div>
        ) : null}
        {doctorBetaEligible ? (
          <div className="rounded-block border border-line bg-surface-2 p-3" data-testid="clinical-mode-box">
            <Switch
              checked={clinicalMode}
              onCheckedChange={(v) => {
                setClinicalMode(v);
                setClinicalConsentChecked(false);
                if (v) {
                  setLawyerMode(false);
                  setLawyerConsentChecked(false);
                  setKtsMode(false);
                  setKtsConsentChecked(false);
                }
                setInteractedAt((n) => n + 1);
              }}
              label={t("clinicalModeToggle")}
            />
            {clinicalMode ? (
              <div className="mt-3 space-y-2.5 border-t border-line pt-3">
                <p className="text-caption font-medium text-ink">{t("clinicalConsentScriptLabel")}</p>
                <p
                  data-testid="clinical-consent-script"
                  className="rounded-control border border-line bg-surface p-2.5 text-small italic text-ink-2"
                >
                  {t("clinicalConsentScript")}
                </p>
                <label className="flex min-h-11 cursor-pointer items-start gap-2.5 pt-1 text-small font-medium text-ink">
                  <input
                    type="checkbox"
                    data-testid="clinical-consent-checkbox"
                    checked={clinicalConsentChecked}
                    onChange={(e) => setClinicalConsentChecked(e.target.checked)}
                    className="mt-0.5 size-5 shrink-0 accent-[var(--sen)]"
                  />
                  <span>{t("clinicalConsentConfirmLabel")}</span>
                </label>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Dòng Ngôn ngữ (M6-02): chip ngôn ngữ chính + công tắc tiếng khác */}
        <fieldset>
          <legend className="mb-1.5 text-small font-medium text-ink">{t("languageLabel")}</legend>
          <div role="radiogroup" aria-label={t("languageLabel")} className="flex flex-wrap gap-2">
            {SPEECH_LANGS.map(({ id, labelKey }) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={language === id}
                onClick={() => (setLanguage(id), setInteractedAt((n) => n + 1))}
                className={cn(
                  "h-11 rounded-control border px-3 text-small font-medium transition-colors ease-noteim duration-(--t-quick)",
                  language === id ? "border-sen bg-sen/10 text-ink" : "border-line bg-surface text-ink-2 hover:bg-surface-2",
                )}
              >
                <span>{tr(labelKey)}</span>
              </button>
            ))}
          </div>
          <div className="mt-2">
            <Switch
              checked={autoDetect}
              onCheckedChange={(v) => (setAutoDetect(v), setInteractedAt((n) => n + 1))}
              label={t("autoDetect")}
            />
          </div>
        </fieldset>
        <Switch checked={announce} onCheckedChange={setAnnounce} label={t("announce")} />
        {/* Biên nhận đồng ý bắt buộc khi mẫu nhạy cảm (GC-05, đặc tả §4.6):
            ai đồng ý — không có tên thì không ghi được */}
        {needsReceipt ? (
          <fieldset>
            <legend className="mb-1.5 flex items-center gap-1.5 text-small font-medium text-ink">
              <TriangleAlert aria-hidden={true} className="size-4 shrink-0 text-tag-pending" strokeWidth={2} />
              {t("receiptWhoLabel")}
            </legend>
            <p className="mb-2 text-caption text-ink-3">{t("receiptRequiredHint")}</p>
            <input
              value={who}
              onChange={(e) => setWho(e.target.value)}
              aria-label={t("receiptWhoLabel")}
              placeholder={t("receiptWhoPlaceholder")}
              className="h-11 w-full rounded-control border border-line bg-surface px-3 text-body text-ink placeholder:text-ink-3 focus:border-dien focus-visible:outline-none"
            />
          </fieldset>
        ) : null}
        {/* Dòng Thư mục (GC-05): buổi mới kế thừa mẫu của thư mục chọn */}
        <fieldset>
          <legend className="mb-1.5 text-small font-medium text-ink">{t("folderLabel")}</legend>
          <div role="radiogroup" aria-label={t("folderLabel")} className="flex flex-wrap gap-2">
            <button
              type="button"
              role="radio"
              aria-checked={folderId === null}
              onClick={() => (setFolderId(null), setInteractedAt((n) => n + 1))}
              className={cn(
                "h-11 rounded-control border px-3 text-small font-medium transition-colors ease-noteim duration-(--t-quick)",
                folderId === null ? "border-sen bg-sen/10 text-ink" : "border-line bg-surface text-ink-2 hover:bg-surface-2",
              )}
            >
              {t("folderNone")}
            </button>
            {(folders.data ?? []).map((f: Folder) => (
              <button
                key={f.id}
                type="button"
                role="radio"
                aria-checked={folderId === f.id}
                onClick={() => (setFolderId(f.id), setInteractedAt((n) => n + 1))}
                className={cn(
                  "inline-flex h-11 max-w-full items-center gap-1.5 rounded-control border px-3 text-small font-medium transition-colors ease-noteim duration-(--t-quick)",
                  folderId === f.id ? "border-sen bg-sen/10 text-ink" : "border-line bg-surface text-ink-2 hover:bg-surface-2",
                )}
              >
                <FolderOpen aria-hidden={true} className="size-3.5 shrink-0" strokeWidth={2} />
                <span className="min-w-0 truncate">{f.name}</span>
              </button>
            ))}
          </div>
        </fieldset>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={onCancel}>
          {t("consentCancel")}
        </Button>
        <Button
          variant="primary"
          disabled={!receiptReady}
          data-testid="consent-confirm-btn"
          onClick={() => {
            const payload = buildConfirmPayload();
            onConfirm(
              latest.current.announce,
              { primary_language: latest.current.language, auto_detect: latest.current.autoDetect },
              latest.current.folderId,
              payload.receipts,
              payload.clinical,
            );
          }}
        >
          {t("consentConfirm")}
        </Button>
      </div>
    </Sheet>
  );
}

/** Bảng biên nhận khi đang ghi đổi sang mẫu nhạy cảm (GC-05, đặc tả v1.1
 * §4.6): phải ghi ai đồng ý rồi mới được dùng mẫu này; Bỏ là giữ mẫu cũ. */
export function ConsentReceiptSheet({
  open,
  templateName: switchingTo,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  /** Tên mẫu nhạy cảm đang chuyển sang */
  templateName: string;
  /** who: tên những người đồng ý; announced: có phát câu thông báo */
  onConfirm: (who: string[], announced: boolean) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("record");
  const [who, setWho] = useState("");
  const [announce, setAnnounce] = useState(false);
  const latest = useRef({ who, announce });
  useEffect(() => {
    latest.current = { who, announce };
  }, [who, announce]);

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => !next && onCancel()}
      title={t("consentReceiptTitle")}
      size="half"
    >
      <div className="flex flex-col gap-3 py-1">
        <p className="text-body text-ink-2">{t("receiptSwitchHint", { template: switchingTo })}</p>
        <fieldset>
          <legend className="mb-1.5 text-small font-medium text-ink">{t("receiptWhoLabel")}</legend>
          <input
            value={who}
            onChange={(e) => setWho(e.target.value)}
            aria-label={t("receiptWhoLabel")}
            placeholder={t("receiptWhoPlaceholder")}
            className="h-11 w-full rounded-control border border-line bg-surface px-3 text-body text-ink placeholder:text-ink-3 focus:border-dien focus-visible:outline-none"
          />
        </fieldset>
        <Switch checked={announce} onCheckedChange={setAnnounce} label={t("announce")} />
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={onCancel}>
          {t("receiptCancel")}
        </Button>
        <Button
          variant="primary"
          disabled={!who.trim()}
          onClick={() =>
            onConfirm(
              latest.current.who.split(",").map((s) => s.trim()).filter(Boolean),
              latest.current.announce,
            )
          }
        >
          {t("receiptMidConfirm")}
        </Button>
      </div>
    </Sheet>
  );
}

/** Bảng chọn mẫu: chạm tên mẫu ở giữa trên màn hình ghi để mở. */
export function TemplateSheet({
  open,
  onOpenChange,
  selectedId,
  onSelect,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedId: string | null;
  onSelect: (templateId: string) => void;
}) {
  const t = useTranslations("record");
  const locale = useLocale();
  const templates = useData(() => data.account.templates(), []);
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={t("pickTemplate")} size="half">
      <ul className="flex flex-col">
        {(templates.data ?? []).map((tp) => {
          const active = tp.id === selectedId;
          return (
            <li key={tp.id}>
              <button
                type="button"
                onClick={() => onSelect(tp.id)}
                aria-current={active || undefined}
                className={cn(
                  "flex min-h-11 w-full items-center justify-between gap-3 rounded-control px-3 py-2.5 text-left text-body",
                  "transition-colors ease-noteim duration-(--t-quick) hover:bg-surface-2",
                  active && "bg-surface-2 font-semibold text-ink",
                )}
              >
                <span className="min-w-0 truncate">{templateName(tp, locale)}</span>
                {active ? <ChevronDown aria-hidden={true} className="size-4 shrink-0 text-ink-3" /> : null}
              </button>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}

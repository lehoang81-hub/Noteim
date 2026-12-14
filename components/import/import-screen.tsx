"use client";

import { ArrowLeft, FileAudio, FileVideo, Info, Trash2, TriangleAlert, UploadCloud } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { data, useData, type Lang } from "@/lib/data";
import { templateName } from "@/lib/data/localize";
import { durationParts } from "@/lib/format";
import { takeImportFile } from "@/lib/import-file";
import { importMimeFor, markImportFlow } from "@/lib/import/import-flow";
import {
  clearSharedInbox,
  isIosDevice,
  readSharedInbox,
  validateSharedFiles,
  type ShareInboxErrorCode,
  type SharedFileEntry,
} from "@/lib/import/shared-inbox";
import { storeWholeFile } from "@/lib/audio/chunk-store";
import { schedulePendingUpload } from "@/lib/audio/upload-manager";
import { cn } from "@/lib/cn";

/*
 * Nhập file có sẵn (docs/03-screens.md mục 10, issue M4-02 + P1 Phase 1.8 M9 Web Share Target;
 * P-IMP nhập file THẬT thay cho hotfix tắt nhập giả).
 * - Chọn hoặc kéo thả file âm thanh, video. Hiện tên, thời lượng (đọc bằng thẻ
 *   audio/video), dung lượng.
 * - Nhận tối đa 3 file chia sẻ từ Zalo/app khác (Android Web Share Target -> SW lưu IndexedDB -> /import?shared=1).
 * - Bấm "Bắt đầu": tạo buổi CHỜ ÂM THANH (không sinh nội dung mẫu), lưu NGUYÊN
 *   FILE vào IndexedDB đúng khuôn băng ghi âm (chunk-store, khóa sessionKey)
 *   rồi upload-manager presign → PUT thẳng lên R2 → complete — xong complete
 *   máy chủ mới chạy chép lời Soniox + tóm tắt như buổi ghi thật.
 * - Định dạng chặn sớm tại đây theo đúng bảng của máy chủ (import-flow);
 *   giới hạn dung lượng/thời lượng vẫn do /api/audio/presign chốt.
 * - Trên iOS (không hỗ trợ Web Share Target): hiện hướng dẫn "Lưu vào Tệp" rồi nhập file.
 */

type Picked = {
  file: File;
  kind: "audio" | "video";
  durationSec: number | null; // null là chưa đọc được metadata
  sizeBytes: number;
};

const OK_EXT = /\.(mp3|m4a|wav|aac|ogg|oga|opus|flac|webm|mp4|mov|m4v)$/i;
const EMPTY_SUB = () => () => {};

function readDuration(file: File, kind: "audio" | "video"): Promise<number> {
  return new Promise((resolve, reject) => {
    const el = document.createElement(kind);
    const url = URL.createObjectURL(file);
    el.preload = "metadata";
    el.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(el.duration) ? el.duration : 0);
    };
    el.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("metadata"));
    };
    el.src = url;
  });
}

function formatMb(bytes: number, locale: string): string {
  if (bytes < 100_000) {
    return `${Math.max(1, Math.round(bytes / 1000))} KB`;
  }
  return `${new Intl.NumberFormat(locale === "en" ? "en-US" : "vi-VN", { maximumFractionDigits: 1 }).format(bytes / 1_000_000)} MB`;
}

export function ImportScreen() {
  const t = useTranslations("import");
  const locale = useLocale();
  const tl = useTranslations("library");
  const ts = useTranslations("session");
  const toast = useToast();
  const router = useRouter();
  const [picked, setPicked] = useState<Picked | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sharedFiles, setSharedFiles] = useState<SharedFileEntry[]>([]);
  const [sharedError, setSharedError] = useState<ShareInboxErrorCode | null>(null);
  const [uploadingShared, setUploadingShared] = useState(false);
  const iosDevice = useSyncExternalStore(EMPTY_SUB, () => isIosDevice(), () => false);
  const inputRef = useRef<HTMLInputElement>(null);
  const mounted = useRef(false);

  const me = useData(() => data.account.me(), []);
  const quota = useData(() => data.account.quota(), []);
  const templates = useData(() => data.account.templates(), []);
  const [templateId, setTemplateId] = useState("");
  const [language, setLanguage] = useState<Lang>("vi");
  // Công tắc "Có thể có tiếng khác" (M6-02), mặc định theo Cài đặt
  const [autoDetect, setAutoDetect] = useState(true);
  const [initialized, setInitialized] = useState(false);
  // Cài đặt nạp xong thì đặt mặc định một lần; người dùng đổi tay sau đó thì giữ
  if (me.data && !initialized) {
    setInitialized(true);
    setLanguage(me.data.default_speech_language);
    setAutoDetect(me.data.auto_detect_languages);
  }

  useEffect(() => {
    mounted.current = true;
    const params = new URLSearchParams(window.location.search);
    const errParam = params.get("share_error");

    // Nạp file nhận qua Web Share Target (nếu có trong IndexedDB)
    void readSharedInbox().then((inbox) => {
      if (
        errParam === "too_many_files" ||
        errParam === "invalid_format" ||
        errParam === "file_too_large" ||
        errParam === "storage_failed"
      ) {
        setSharedError(errParam);
      }
      if (!inbox || !inbox.items.length) return;
      const check = validateSharedFiles(inbox.items);
      if (!check.ok) {
        setSharedError(check.code);
        void clearSharedInbox();
        return;
      }
      setSharedFiles(inbox.items);
    });

    // File giữ từ lúc kéo thả ở thư viện (nếu có)
    const held = takeImportFile();
    if (held) void pick(held);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Mặc định chọn mẫu theo nghề của người dùng. Chờ cả templates và me về rồi
  // mới đặt — nếu templates về trước mà đặt ngay sẽ chọn mẫu đầu tiên rồi giữ
  // nguyên mãi, bỏ qua default_template_id đã lưu theo nghề (review PR #35).
  // Đặt lúc vẽ theo khuyến nghị của React, không dùng effect.
  if (mounted.current && !templateId && templates.data && me.data) {
    setTemplateId(me.data.default_template_id || templates.data[0]?.id || "");
  }

  function durationLabel(sec: number): string {
    if (sec < 60) return tl("seconds", { s: Math.round(sec) });
    const { h, m } = durationParts(Math.round(sec));
    return h > 0 ? tl("hours", { h, m: String(m).padStart(2, "0") }) : tl("minutes", { m });
  }

  async function pick(file: File) {
    setError(null);
    const kind: "audio" | "video" | null = file.type.startsWith("audio/")
      ? "audio"
      : file.type.startsWith("video/")
        ? "video"
        : OK_EXT.test(file.name)
          ? "audio"
          : null;
    if (!kind) {
      setPicked(null);
      setError(t("badFormat", { name: file.name }));
      return;
    }
    // P-IMP: chặn sớm theo ĐÚNG bảng của máy chủ (gồm bí danh x-m4a/x-wav…)
    // — file không nằm trong danh sách sẽ bị presign từ chối 400 như nhau,
    // báo lỗi ngay để người dùng không chờ tải lên vô ích (định dạng 3gp…)
    if (!importMimeFor(file)) {
      setPicked(null);
      setError(t("badFormat", { name: file.name }));
      return;
    }
    const item: Picked = { file, kind, durationSec: null, sizeBytes: file.size };
    setPicked(item);
    try {
      const sec = await readDuration(file, kind);
      setPicked((p) => (p && p.file === file ? { ...p, durationSec: sec } : p));
    } catch {
      setPicked((p) => (p && p.file === file ? { ...p, durationSec: null } : p));
    }
  }

  function onSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f) void pick(f);
    e.target.value = "";
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files?.[0];
    if (f) void pick(f);
  }

  async function handleDiscardShared() {
    await clearSharedInbox();
    setSharedFiles([]);
    setSharedError(null);
  }

  async function handleUploadShared() {
    if (sharedFiles.length === 0 || !templateId || uploadingShared) return;
    setUploadingShared(true);
    setSharedError(null);
    try {
      let firstSessionId: string | null = null;
      for (const entry of sharedFiles) {
        let sec = 60;
        const asFile = new File([entry.blob], entry.name, { type: entry.type || "" });
        const mime = importMimeFor(asFile);
        // P-IMP: file hộp chia sẻ lệch bảng của máy chủ thì báo rõ, giữ lại
        // hộp thư để người dùng bỏ từng file — KHÔNG tạo buổi rồi kẹt chờ
        if (!mime) {
          toast.show({ tone: "error", message: t("badFormat", { name: entry.name }) });
          setUploadingShared(false);
          return;
        }
        try {
          const kind = mime.startsWith("video/") ? "video" : "audio";
          const measured = await readDuration(asFile, kind);
          if (Number.isFinite(measured) && measured > 0) sec = Math.round(measured);
        } catch {
          // Giữ ước lượng mặc định khi trình duyệt không đọc được metadata
        }
        const { id } = await data.sessions.createFromImport({
          file_name: entry.name,
          duration_sec: sec,
          template_id: templateId,
          language,
          auto_detect_languages: autoDetect,
        });
        // Lưu nguyên file đúng khuôn băng ghi âm rồi đưa vào hàng tải lên:
        // presign → PUT thẳng → complete → máy chủ chạy ASR + AI như buổi thật
        await storeWholeFile(id, asFile, mime);
        markImportFlow(id);
        schedulePendingUpload(id);
        if (!firstSessionId) firstSessionId = id;
      }
      await clearSharedInbox();
      setSharedFiles([]);
      toast.show({ tone: "success", message: t("imported") });
      if (firstSessionId) router.push(`/s/${firstSessionId}/processing`);
    } catch {
      toast.show({ tone: "error", message: ts("saveError") });
      setUploadingShared(false);
    }
  }

  const q = quota.data;
  const quotaReady = q !== undefined;
  const maxSessionSec = (q?.max_session_minutes ?? 45) * 60;
  const monthLeftSec = q ? (q.minutes_limit - q.minutes_used) * 60 : 0;
  const dur = picked?.durationSec ?? null;

  const tooLong = dur !== null && dur > maxSessionSec;
  // fix/db-treo: hạn mức CHƯA TẢI được không coi là 0 phút — chỉ kết luận
  // vượt hạn mức tháng khi đã có dữ liệu hạn mức thật.
  const overMonth = !tooLong && quotaReady && dur !== null && dur > monthLeftSec;
  const ready = picked && dur !== null && quotaReady && !tooLong && !overMonth && templateId;

  async function start() {
    if (!picked || dur === null || !templateId) return;
    setBusy(true);
    try {
      const { id } = await data.sessions.createFromImport({
        file_name: picked.file.name,
        duration_sec: Math.round(dur),
        template_id: templateId,
        language,
        auto_detect_languages: autoDetect,
      });
      const mime = importMimeFor(picked.file);
      if (!mime) throw new Error("bad_format"); // pick() đã chặn — phòng thủ thêm
      // Nhập THẬT (P-IMP): nguyên file vào kho cục bộ đúng khuôn băng ghi âm,
      // buổi ở trạng thái chờ — máy chủ chỉ chạy chép lời sau khi complete
      await storeWholeFile(id, picked.file, mime);
      markImportFlow(id);
      schedulePendingUpload(id);
      await clearSharedInbox();
      toast.show({ tone: "success", message: t("imported") });
      router.push(`/s/${id}/processing`);
    } catch {
      toast.show({ tone: "error", message: ts("saveError") });
      setBusy(false);
    }
  }

  const sharedErrorText =
    sharedError === "too_many_files"
      ? t("sharedErrorTooMany")
      : sharedError === "file_too_large"
        ? t("sharedErrorTooLarge")
        : sharedError === "storage_failed"
          ? t("sharedErrorStorage")
          : sharedError === "invalid_format"
            ? t("sharedErrorInvalidFormat")
            : null;

  return (
    <div className="mx-auto min-h-dvh w-full max-w-2xl">
      <header className="flex min-h-14 items-center gap-1 px-page pt-2 lg:px-8 lg:pt-4">
        <Link
          href="/"
          aria-label={ts("back")}
          className="-ml-2 flex size-11 items-center justify-center rounded-control text-ink hover:bg-surface-2"
        >
          <ArrowLeft aria-hidden={true} className="size-5" strokeWidth={1.75} />
        </Link>
        <p className="flex-1 text-body-strong font-semibold text-ink">{t("title")}</p>
      </header>

      <div className="px-page pb-40 pt-4 lg:px-8">
        {iosDevice ? (
          <div
            data-testid="import-ios-guide"
            className="mb-4 flex items-start gap-2.5 rounded-block border border-line bg-surface p-3.5 text-small text-ink-2"
          >
            <Info aria-hidden={true} className="mt-0.5 size-4 shrink-0 text-sen" strokeWidth={1.75} />
            <p>{t("iosShareGuide")}</p>
          </div>
        ) : null}

        {sharedErrorText ? (
          <div data-testid="shared-inbox-error" className="mb-4">
            <BannerError>{sharedErrorText}</BannerError>
          </div>
        ) : null}

        {sharedFiles.length > 0 && !picked ? (
          <section
            data-testid="shared-inbox-panel"
            className="mb-5 space-y-3 rounded-block border border-sen bg-surface p-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-body-strong font-semibold text-ink">{t("sharedInboxTitle")}</h2>
                <p className="mt-0.5 text-caption text-ink-2">{t("sharedInboxHint")}</p>
              </div>
              <Button
                variant="ghost"
                icon={Trash2}
                data-testid="shared-inbox-discard"
                onClick={() => void handleDiscardShared()}
                className="text-tag-risk"
              >
                {t("sharedInboxDiscard")}
              </Button>
            </div>
            <ul className="divide-y divide-line rounded-control border border-line bg-bg px-3">
              {sharedFiles.map((f, idx) => (
                <li
                  key={`${f.name}-${idx}`}
                  data-testid="shared-inbox-file"
                  className="flex items-center justify-between gap-2 py-2.5 text-small"
                >
                  <span className="min-w-0 flex-1 truncate font-medium text-ink">{f.name}</span>
                  <span className="shrink-0 text-caption tabular-nums text-ink-3">
                    {formatMb(f.size, locale)}
                  </span>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                loading={uploadingShared}
                disabled={!templateId || uploadingShared}
                data-testid="shared-inbox-upload"
                onClick={() => void handleUploadShared()}
              >
                {t("sharedInboxUpload")}
              </Button>
            </div>
          </section>
        ) : null}

        {!picked ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
          >
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className={cn(
                "flex min-h-56 w-full flex-col items-center justify-center gap-3 rounded-block border-2 border-dashed p-6 text-center transition-colors ease-noteim duration-(--t-quick)",
                dragOver ? "border-dien bg-dien-tint" : "border-line bg-surface hover:bg-surface-2",
              )}
            >
              <UploadCloud aria-hidden={true} className="size-10 text-ink-3" strokeWidth={1.5} />
              <span className="text-body font-semibold text-ink">{t("dropTitle")}</span>
              <span className="max-w-xs text-small text-ink-2">{t("dropHint")}</span>
            </button>
            <input ref={inputRef} type="file" accept="audio/*,video/*" onChange={onSelect} className="sr-only" aria-label={t("title")} />
          </div>
        ) : (
          <div>
            <div className="flex items-start gap-3 rounded-block border border-line bg-surface p-4">
              {picked.kind === "audio" ? (
                <FileAudio aria-hidden={true} className="mt-0.5 size-8 shrink-0 text-ink-2" strokeWidth={1.5} />
              ) : (
                <FileVideo aria-hidden={true} className="mt-0.5 size-8 shrink-0 text-ink-2" strokeWidth={1.5} />
              )}
              <div className="min-w-0 flex-1">
                <p className="text-body-strong font-semibold text-ink">{picked.file.name}</p>
                <p aria-live="polite" className="mt-0.5 text-small text-ink-2">
                  {picked.durationSec === null
                    ? t("readingDuration")
                    : `${durationLabel(picked.durationSec)}, ${new Intl.NumberFormat(locale === "en" ? "en-US" : "vi-VN", { maximumFractionDigits: 1 }).format(picked.sizeBytes / 1_000_000)} MB`}
                </p>
              </div>
              <Button
                variant="ghost"
                onClick={() => {
                  setPicked(null);
                  setError(null);
                }}
              >
                {ts("cancel")}
              </Button>
            </div>

            {quota.error && !q ? (
              <div>
                <BannerError>{t("quotaError")}</BannerError>
                <div className="mt-2">
                  <Button onClick={quota.reload}>{t("quotaRetry")}</Button>
                </div>
              </div>
            ) : !quotaReady ? (
              <p className="text-small text-ink-3" data-testid="import-quota-loading">
                {t("quotaLoading")}
              </p>
            ) : tooLong ? (
              <BannerError>{t("tooLong", { duration: durationLabel(dur ?? 0), limit: q?.max_session_minutes ?? 45 })}</BannerError>
            ) : overMonth ? (
              <BannerError>{t("overMonth", { minutes: Math.floor(monthLeftSec / 60) })}</BannerError>
            ) : null}

            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <label className="text-small font-medium text-ink">
                {t("templateLabel")}
                <select
                  value={templateId}
                  onChange={(e) => setTemplateId(e.target.value)}
                  className="mt-1.5 h-11 w-full rounded-control border border-line bg-surface px-2 text-small text-ink"
                >
                  {(templates.data ?? []).map((tp) => (
                    <option key={tp.id} value={tp.id}>
                      {templateName(tp, locale)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-small font-medium text-ink">
                {t("languageLabel")}
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as Lang)}
                  className="mt-1.5 h-11 w-full rounded-control border border-line bg-surface px-2 text-small text-ink"
                >
                  <option value="vi">{t("langVi")}</option>
                  <option value="en">{t("langEn")}</option>
                  <option value="ko">한국어</option>
                </select>
              </label>
            </div>

            {/* Có thể có tiếng khác: app tự nhận các đoạn tiếng Anh, tiếng Hàn (M6-02) */}
            <div className="mt-4">
              <Switch checked={autoDetect} onCheckedChange={setAutoDetect} label={t("autoDetect")} />
            </div>

            <div className="mt-6 flex flex-wrap gap-2">
              <Button variant="primary" disabled={!ready} loading={busy} onClick={() => void start()}>
                {t("start")}
              </Button>
              {picked && dur === null && !tooLong ? <p className="mt-2 w-full text-small text-ink-3">{t("cannotReadDuration")}</p> : null}
            </div>
          </div>
        )}

        {error && !picked ? (
          <div className="mt-4">
            <BannerError>{error}</BannerError>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function BannerError({ children }: { children: React.ReactNode }) {
  return (
    <div role="alert" className="mt-4 flex items-start gap-3 rounded-block border border-line bg-surface p-4">
      <TriangleAlert aria-hidden={true} className="mt-0.5 size-5 shrink-0 text-tag-risk" strokeWidth={1.75} />
      <p className="text-small text-ink">{children}</p>
    </div>
  );
}

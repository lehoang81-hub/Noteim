"use client";

import { AlertTriangle, Archive, ArrowLeft, Check, Ellipsis, ExternalLink, FolderOpen, MapPin, MessageCircle, Pencil, PencilRuler, Scale, Share2, ShieldCheck, Stethoscope, Trash2, UserRoundPen, X } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { ResummarizeBanner } from "./resummarize-banner";
import { LegalMcpPanel } from "./legal-mcp-panel";
import { FloatingPlayer } from "@/components/session/floating-player";
import { Button } from "@/components/ui/button";
import { SpeakerName } from "@/components/ui/chips";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Banner, EmptyState, SkeletonParagraph } from "@/components/ui/feedback";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/form";
import { Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { sensitivityOf } from "@/lib/data/sensitivity";
import { data, dataNow, DataError, useData, useIsRemoteSession, type ListeningPrefs, type ActionItem, type Lang, type SessionDetail, type SummaryVersion } from "@/lib/data";
import { durationParts, intlLocale, shortDate } from "@/lib/format";
import { externalMapUrl, formatGeoCoords } from "@/lib/geo/capture";
import { cleanDurationOf, skipsFromMap } from "@/lib/listening/skips";
import { templateName as localizedTemplateName, speakerLabel, asrErrorKey } from "@/lib/data/localize";
import { analyzeSpeakerConfidence } from "@/lib/transcript/speaker-confidence";
import { useAudioUpload } from "@/lib/audio/upload-store";
import { pendingUploadKeys, uploadSessionAudio } from "@/lib/audio/upload-manager";
import { sessionKey } from "@/lib/audio/chunk-store";
import { useDebugFlags } from "@/lib/debug/flags";
import { createAudioPlayer } from "@/lib/player/audio-player";
import { CleanAudioChain } from "@/lib/player/clean-audio";
import { createMockPlayer, usePlayerState, type Player } from "@/lib/player/mock-player";
import { GapChecklist } from "./gap-checklist";
import { SummaryTab } from "./summary-tab";
import type { ShareIntent } from "./share-sheet";

/* Tab và bảng ít dùng nạp chậm để giảm JS khởi tạo (M5-04):
 * tab Tóm tắt là mặc định nên giữ nạp sẵn, phần còn lại tải khi mở. */
const SendMinutesSheet = dynamic(() => import("./send-minutes").then((m) => m.SendMinutesSheet), { ssr: false });
const ShareSheet = dynamic(() => import("./share-sheet").then((m) => m.ShareSheet), { ssr: false });
const SpeakerSheet = dynamic(() => import("./speaker-sheet").then((m) => m.SpeakerSheet), { ssr: false });
const TaskSheet = dynamic(() => import("./task-sheet").then((m) => m.TaskSheet), { ssr: false });
const TasksTab = dynamic(() => import("./tasks-tab").then((m) => m.TasksTab), { ssr: false });
const TranscriptTab = dynamic(() => import("./transcript-tab").then((m) => m.TranscriptTab), { ssr: false });
const VisualTab = dynamic(() => import("./visual-tab").then((m) => m.VisualTab), { ssr: false });
const AiTab = dynamic(() => import("./ai-tab").then((m) => m.AiTab), { ssr: false });
const OutputsTab = dynamic(() => import("./outputs-tab").then((m) => m.OutputsTab), { ssr: false });
const SessionTour = dynamic(() => import("@/components/welcome/session-tour").then((m) => m.SessionTour), { ssr: false });

/*
 * Chi tiết buổi ghi (docs/03-screens.md mục 5).
 * M1: phần đầu, tab Tóm tắt, tab Việc cần làm, trình phát giả lập, chạm ý để tua.
 * M3-01: tab Lời. M3-02: đặt tên người nói. M3-03: tab Hình, Hỏi AI.
 * M4-01: bảng chia sẻ (nút chia sẻ + menu nhấn giữ ý), menu ⋯: đổi mẫu và
 * tóm tắt lại, gửi biên bản, xuất file, dọn bản gốc, xóa (có Hoàn tác).
 */

const TABS = ["summary", "tasks", "transcript", "visual", "ai", "outputs"] as const;
type TabId = (typeof TABS)[number];
const TAB_LABEL: Record<TabId, string> = {
  summary: "tSummary",
  tasks: "tTasks",
  transcript: "tTranscript",
  visual: "tVisual",
  ai: "tAi",
  outputs: "tOutputs",
};

const sessionPrefsListeners = new Set<() => void>();
function subscribeSessionPrefs(cb: () => void) {
  sessionPrefsListeners.add(cb);
  return () => {
    sessionPrefsListeners.delete(cb);
  };
}
function notifySessionPrefs() {
  for (const cb of sessionPrefsListeners) cb();
}

function overlapDismissKey(sessionId: string): string {
  return `noteim-overlap-banner-dismissed:${sessionId}`;
}
function confirmedAssigneesKey(sessionId: string): string {
  return `noteim-task-assignee-confirmed:${sessionId}`;
}

function readOverlapDismissed(sessionId: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(overlapDismissKey(sessionId)) === "1";
  } catch {
    return false;
  }
}

function dismissOverlapBannerForSession(sessionId: string): void {
  try {
    window.localStorage.setItem(overlapDismissKey(sessionId), "1");
  } catch {
    // bộ nhớ trình duyệt đầy/khóa -> vẫn cập nhật trạng thái trong phiên hiện tại
  }
  notifySessionPrefs();
}

function readConfirmedAssigneesRaw(sessionId: string): string {
  if (typeof window === "undefined") return "[]";
  try {
    return window.localStorage.getItem(confirmedAssigneesKey(sessionId)) ?? "[]";
  } catch {
    return "[]";
  }
}

function markTaskAssigneeConfirmed(sessionId: string, taskId: string): void {
  try {
    const prevRaw = window.localStorage.getItem(confirmedAssigneesKey(sessionId));
    const parsed = prevRaw ? (JSON.parse(prevRaw) as unknown) : [];
    const list = Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
    if (!list.includes(taskId)) {
      list.push(taskId);
      window.localStorage.setItem(confirmedAssigneesKey(sessionId), JSON.stringify(list));
    }
  } catch {
    // bỏ qua lỗi localStorage
  }
  notifySessionPrefs();
}

export function SessionDetailScreen() {
  const { id } = useParams<{ id: string }>();
  const t = useTranslations("session");
  const locale = useLocale();
  const detail = useData(() => data.sessions.get(id), [id]);
  const templates = useData(() => data.account.templates(), []);
  const contacts = useData(() => data.account.contacts(), []);
  const folders = useData(() => data.folders.list(), []);

  const back = (
    <Link
      href="/"
      aria-label={t("back")}
      className="-ml-2 flex size-11 items-center justify-center rounded-control text-ink hover:bg-surface-2 lg:hidden"
    >
      <ArrowLeft aria-hidden={true} className="size-5" strokeWidth={1.75} />
    </Link>
  );

  if (detail.initialLoading) {
    return (
      <div className="px-page pt-2" aria-busy={true}>
        <div className="flex min-h-14 items-center">{back}</div>
        <SkeletonParagraph lines={2} />
        <div className="mt-8">
          <SkeletonParagraph lines={5} />
        </div>
      </div>
    );
  }

  if (!detail.data) {
    const notFound = detail.error?.code === "not_found";
    const forbidden = detail.error?.code === "forbidden";
    return (
      <div className="px-page pt-2">
        <div className="flex min-h-14 items-center">{back}</div>
        <EmptyState
          drawing={<span />}
          message={forbidden ? t("forbidden") : notFound ? t("notFound") : t("loadError")}
          action={
            forbidden || notFound ? (
              <Link
                href="/"
                className="inline-flex h-11 items-center rounded-control border border-line bg-surface px-4 text-small font-semibold text-ink hover:bg-surface-2"
              >
                {t("back")}
              </Link>
            ) : (
              <Button onClick={detail.reload}>{t("retry")}</Button>
            )
          }
        />
      </div>
    );
  }

  const template = templates.data?.find((tp) => tp.id === detail.data!.template_id);
  // Thư mục chứa buổi (GC-05, đặc tả v1.1 §4.7): buổi lưu xong được ghi vào
  // session_ids của thư mục đã chọn lúc bắt đầu ghi
  const folderOf = folders.data?.find((f) => f.session_ids.includes(detail.data!.id));
  return (
    <Loaded
      key={detail.data.id}
      detail={detail.data}
      templateName={template ? localizedTemplateName(template, locale) : ""}
      template={template}
      folderName={folderOf?.name ?? null}
      templates={templates.data ?? []}
      contacts={contacts.data ?? []}
      back={back}
    />
  );
}

function Loaded({
  detail,
  template,
  templateName,
  folderName,
  templates,
  contacts,
  back,
}: {
  detail: SessionDetail;
  template: Parameters<typeof SummaryTab>[0]["template"];
  templateName: string;
  folderName: string | null;
  templates: Awaited<ReturnType<typeof data.account.templates>>;
  contacts: NonNullable<ReturnType<typeof useData<Awaited<ReturnType<typeof data.account.contacts>>>>["data"]>;
  back: React.ReactNode;
}) {
  const t = useTranslations("session");
  // Bộ dịch cấp gốc cho nhãn hệ thống của người nói chưa đặt tên (review #41 mục 5)
  const tr = useTranslations();
  const tl = useTranslations("styleguide.tags");
  const tlLib = useTranslations("library");
  const locale = useLocale();
  const toast = useToast();
  const router = useRouter();
  const search = useSearchParams();
  const now = dataNow();
  const isRemote = useIsRemoteSession();
  const me = useData(() => data.account.me(), []);
  const overlapDismissed = useSyncExternalStore(
    subscribeSessionPrefs,
    () => readOverlapDismissed(detail.id),
    () => false,
  );
  const confirmedAssigneesRaw = useSyncExternalStore(
    subscribeSessionPrefs,
    () => readConfirmedAssigneesRaw(detail.id),
    () => "[]",
  );
  const confirmedAssigneeIds = useMemo(() => {
    try {
      const arr = JSON.parse(confirmedAssigneesRaw) as unknown;
      return new Set(Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : []);
    } catch {
      return new Set<string>();
    }
  }, [confirmedAssigneesRaw]);
  // Thành viên nhóm để giao việc và hiện tên người phụ trách (M7-01);
  // chỉ buổi thuộc không gian Nhóm mới cần
  const members = useData(
    () => (detail.workspace_id ? data.workspaces.members(detail.workspace_id) : Promise.resolve([])),
    [detail.workspace_id],
  );
  const memberNames = Object.fromEntries((members.data ?? []).map((m) => [m.user_id, m.display_name]));
  const planFlag: "free" | "pro" = me.data?.plan ?? "free";

  const tab: TabId = (TABS as readonly string[]).includes(search.get("tab") ?? "") ? (search.get("tab") as TabId) : "summary";
  const setTab = (v: string) => router.replace(`/s/${detail.id}?tab=${v}`, { scroll: false });

  // Buổi có file âm thanh thật dùng trình phát thật (M9-01); cờ "Âm thanh giả"
  // ép dùng đồng hồ giả cho cả 3 buổi đó (để bộ kiểm thử cũ chạy nhanh)
  const flags = useDebugFlags();
  const audioUrl = detail.audio_url && !flags.audioMock ? detail.audio_url : null;
  const cleanChain = useRef<CleanAudioChain | null>(null);
  function makePlayer(url: string | null): Player {
    if (!url) {
      cleanChain.current = null;
      return createMockPlayer(detail.duration_sec);
    }
    const chain = new CleanAudioChain();
    cleanChain.current = chain;
    return createAudioPlayer(url, detail.duration_sec, chain);
  }
  const [player, setPlayer] = useState<Player>(() => makePlayer(audioUrl));
  // Đổi cờ "Âm thanh giả": thay trình phát, không giữ vị trí cũ của loại kia
  const playerKind = useRef(audioUrl ? "audio" : "mock");
  useEffect(() => {
    const kind = audioUrl ? "audio" : "mock";
    if (playerKind.current === kind) return;
    playerKind.current = kind;
    player.pause();
    player.destroy?.();
    setPlayer(makePlayer(audioUrl));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioUrl]);
  useEffect(() => () => {
    player.pause();
    player.destroy?.();
  }, [player]);
  const ps = usePlayerState(player);

  const [expanded, setExpanded] = useState(false);
  // Checklist "Cần bổ sung sau buổi" (GC-04): câu hỏi gửi thẳng sang Hỏi AI
  const [aiAsk, setAiAsk] = useState<string | null>(null);
  // Mở sâu từ Tổng quan (?sheet=speakers, M7-02): vào trang là bảng đặt tên người nói
  const [naming, setNaming] = useState(() => search.get("sheet") === "speakers");
  // Các bảng nạp chậm chỉ dựng sau lần mở đầu tiên (M5-04): tránh tải chunk
  // ngay khi vào trang dù chưa bấm gì.
  const [namingOnce, setNamingOnce] = useState(false);
  if (naming && !namingOnce) setNamingOnce(true);
  const [editingTask, setEditingTask] = useState<ActionItem | null>(null);
  const [taskSheet, setTaskSheet] = useState(false);
  const [taskSheetOnce, setTaskSheetOnce] = useState(false);
  if (taskSheet && !taskSheetOnce) setTaskSheetOnce(true);
  const [sending, setSending] = useState(false);
  const [sendingOnce, setSendingOnce] = useState(false);
  if (sending && !sendingOnce) setSendingOnce(true);
  // Mở sâu từ Tổng quan (?sheet=share, M7-02): vào trang là bảng chia sẻ
  const [sharing, setSharing] = useState(() => search.get("sheet") === "share");
  const [sharingOnce, setSharingOnce] = useState(false);
  if (sharing && !sharingOnce) setSharingOnce(true);
  const [shareIntent, setShareIntent] = useState<ShareIntent>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [reprocessOpen, setReprocessOpen] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmPurge, setConfirmPurge] = useState(false);
  const [keepOpen, setKeepOpen] = useState(false);
  // Tour làm quen (?tour=1): 3 chú thích nổi, hiện khi buổi ghi tải xong (M4-04)
  const tourParam = search.get("tour") === "1";
  const [tourDone, setTourDone] = useState(false);
  const touched = useRef(false);

  // Buổi không có file âm thanh (audio_url thiếu/null — sau PR #87): ẩn trình
  // phát và mọi nút nghe/tua (canPlay), hiện dòng "Chưa có âm thanh". Cờ
  // "Âm thanh giả" chỉ đổi loại trình phát của buổi CÓ file, không coi là thiếu.
  const hasAudio = !!detail.audio_url;
  const isTrialRecording = detail.trial_recording === true;
  const canPlay = detail.storage_status === "full" && detail.status === "ready" && hasAudio;

  // Băng ghi còn chờ tải lên (C1-06): nằm trong IndexedDB của trình duyệt
  // (khóa session:<id>) hoặc lần PUT gần nhất của buổi này vừa lỗi. Xong tải
  // thì snapshot upload đổi — đọc lại danh sách phần chờ theo đó.
  const upload = useAudioUpload();
  const [pendingAudio, setPendingAudio] = useState(false);
  useEffect(() => {
    let alive = true;
    void pendingUploadKeys().then((keys) => {
      if (alive) setPendingAudio(keys.includes(sessionKey(detail.id)));
    });
    return () => {
      alive = false;
    };
  }, [detail.id, upload]);
  function seek(time: number) {
    touched.current = true;
    player.seek(time);
    player.play();
  }

  // Nghe sạch (M8-01): bản đồ nghe của buổi + lựa chọn của người dùng. Kim
  // nhảy qua khoảng lặng/tiếng đệm khi phát; file gốc không bị cắt sửa.
  const listeningMap = useData(
    () => (canPlay ? data.sessions.getListeningMap(detail.id) : Promise.resolve(null)),
    [detail.id, canPlay],
  );
  const prefs: ListeningPrefs | null = me.data?.listening_prefs ?? null;
  const skips = useMemo(() => skipsFromMap(listeningMap.data, prefs), [listeningMap.data, prefs]);
  useEffect(() => {
    player.setSkips(skips);
  }, [player, skips]);
  const cleanDuration = cleanDurationOf(detail.duration_sec, skips);
  function setPrefs(patch: Partial<ListeningPrefs>) {
    void data.account
      .updateMe({ listening_prefs: { ...(prefs ?? { enabled: false, denoise: true, level: true, skip_silence: true, skip_fillers: false }), ...patch } })
      .catch(() => undefined);
  }

  // Nghe sạch qua Web Audio (M9-01, trình phát thật): bộ lọc áp theo lựa chọn
  // và người nói đang phát. Gain đang áp dụng cũng ghi ra thuộc tính dữ liệu
  // trên trình phát (data-gain-db) cho kiểm thử. Tắt Nghe sạch là đi thẳng.
  const cleanOn = !!listeningMap.data && !!prefs?.enabled;
  const currentSpeakerId = useMemo(() => {
    const t = ps.currentTime;
    return detail.speaker_spans.find((sp) => t >= sp.start_sec && t < sp.end_sec)?.speaker_id ?? null;
  }, [detail.speaker_spans, ps.currentTime]);
  const appliedGainDb =
    cleanOn && !!prefs?.level && currentSpeakerId
      ? (listeningMap.data?.speaker_gain_db[currentSpeakerId] ?? null)
      : null;
  useEffect(() => {
    cleanChain.current?.setClean(cleanOn);
  }, [cleanOn]);
  useEffect(() => {
    cleanChain.current?.setDenoise(prefs?.denoise ?? true);
  }, [prefs?.denoise]);
  useEffect(() => {
    cleanChain.current?.setLevel(prefs?.level ?? true);
  }, [prefs?.level]);
  useEffect(() => {
    cleanChain.current?.setSpeakerGainDb(appliedGainDb);
  }, [appliedGainDb]);

  // /tasks và /search dẫn tới đây kèm mốc thời gian (?t=giây): tua tới đúng
  // đoạn rồi dọn URL, giữ nguyên tab đang mở (M4-02: vào từ tab Lời)
  const didSeekParam = useRef(false);
  useEffect(() => {
    if (didSeekParam.current || !canPlay) return;
    const tParam = Number(search.get("t"));
    if (search.get("t") && !Number.isNaN(tParam) && tParam > 0) {
      didSeekParam.current = true;
      seek(tParam);
      const tab = search.get("tab") ?? "summary";
      router.replace(`/s/${detail.id}?tab=${tab}`, { scroll: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canPlay, search]);

  const bullets = useMemo(
    () => detail.topics.flatMap((tp) => tp.bullets).sort((a, b) => a.timestamp_sec - b.timestamp_sec),
    [detail.topics],
  );
  const playingBulletId = useMemo(() => {
    if (!touched.current && !ps.playing && ps.currentTime === 0) return null;
    let current: string | null = null;
    for (const b of bullets) if (b.timestamp_sec <= ps.currentTime + 0.5) current = b.id;
    return current;
  }, [bullets, ps.currentTime, ps.playing]);

  // Bản tóm tắt đang xem (M6-03): mặc định bản gốc, đổi qua ô "Tóm tắt bằng".
  // Bản gốc có sẵn trong detail — dựng bản ngay không chờ fetch, nhờ điểm
  // nội dung lớn nhất (tóm tắt chung) vẽ cùng lần đầu, LCP không bị đẩy xa.
  const [verLang, setVerLang] = useState<Lang>(detail.original_report_language);
  const summaryFetch = useData(() => data.sessions.getSummary(detail.id, verLang), [detail.id, verLang]);
  const summary =
    verLang === detail.original_report_language
      ? ({
          session_id: detail.id,
          lang: detail.original_report_language,
          source: "original",
          translated_from: null,
          created_at: detail.created_at,
          stale: false,
          executive_summary: detail.executive_summary,
          topics: detail.topics,
          task_texts: Object.fromEntries(detail.action_items.map((a) => [a.id, a.task])),
        } as SummaryVersion)
      : summaryFetch.data;

  const [items, setItems] = useState(detail.action_items);
  // Dữ liệu tải lại (sửa việc ở nơi khác, thêm việc...) thì đồng bộ lại danh sách;
  // làm lúc vẽ thay vì trong effect
  const [prevItems, setPrevItems] = useState(detail.action_items);
  if (detail.action_items !== prevItems) {
    setPrevItems(detail.action_items);
    setItems(detail.action_items);
  }
  async function toggle(item: ActionItem, isUndo = false) {
    setItems((list) => list.map((a) => (a.id === item.id ? { ...a, done: !a.done, done_at: a.done ? null : new Date().toISOString() } : a)));
    try {
      const updated = await data.tasks.toggleDone(item.id);
      setItems((list) => list.map((a) => (a.id === item.id ? updated : a)));
      if (!isUndo)
        toast.show({
          tone: "success",
          message: updated.done ? t("taskDone") : t("taskUndone"),
          action: { label: t("undo"), onClick: () => toggle(updated, true) },
        });
    } catch (e) {
      setItems((list) => list.map((a) => (a.id === item.id ? item : a)));
      toast.show({ tone: "error", message: e instanceof DataError && e.code === "offline" ? t("saveError") : t("saveError") });
    }
  }

  const { h, m } = durationParts(detail.duration_sec);
  const durationLabel = h > 0 ? tlLib("hours", { h, m: String(m).padStart(2, "0") }) : tlLib("minutes", { m });
  // Biên nhận đồng ý ghi âm (góp ý vòng 1, #75 + GC-05 §4.6): buổi chỉ có
  // một biên nhận ghi lúc bắt đầu; buổi cũ không có thì không hiện dòng này
  const receipt = detail.consent.receipts?.[0] ?? null;
  const receiptClock = receipt
    ? new Intl.DateTimeFormat(intlLocale(locale), { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(receipt.at))
    : "";
  const receiptMethod = receipt ? t(receipt.method === "button" ? "receiptMethodButton" : "receiptMethodAuto") : "";
  const receiptWho = receipt ? (receipt.who.length ? receipt.who.join(", ") : t("receiptWhoEmpty")) : "";
  // C1-09 mục 2: người nói hết đoạn (tỉ lệ 0, đổi hết đoạn sang người khác)
  // ẩn khỏi đầu buổi và khỏi chip "chưa có tên", dữ liệu giữ nguyên
  const visibleSpeakers = detail.speakers.filter((s) => s.talk_ratio_percent > 0);
  const unnamed = visibleSpeakers.filter((s) => !s.contact_id && !s.is_me).length;
  const expiresSoon =
    detail.storage_status === "full" &&
    detail.audio_expires_at &&
    new Date(detail.audio_expires_at).getTime() - now.getTime() < 48 * 3600_000;
  const lastSent = detail.send_history.length ? detail.send_history[detail.send_history.length - 1] : null;

  const tagLabels = { decided: tl("decided"), pending: tl("pending"), risk: tl("risk"), idea: tl("idea"), figure: tl("figure") };

  /** Mở bảng chia sẻ với một lựa chọn chỉ định (thẻ trích dẫn, đoạn tinh túy, xuất file). */
  function openShare(intent: ShareIntent) {
    setShareIntent(intent);
    setSharing(true);
  }

  async function deleteSession() {
    try {
      await data.sessions.remove(detail.id);
      setConfirmDelete(false);
      toast.show({
        tone: "success",
        message: t("deletedToast"),
        action: {
          label: t("undo"),
          onClick: () => {
            void data.sessions
              .restore(detail.id)
              .catch(() => toast.show({ tone: "error", message: t("saveError") }));
          },
        },
      });
      router.push("/");
    } catch {
      toast.show({ tone: "error", message: t("saveError") });
      setConfirmDelete(false);
    }
  }

  async function purge() {
    try {
      const { freed_bytes } = await data.sessions.purgeRaw([detail.id]);
      setConfirmPurge(false);
      toast.show({ tone: "success", message: t("purgedToast", { mb: Math.max(1, Math.round(freed_bytes / 1_000_000)) }) });
    } catch {
      toast.show({ tone: "error", message: t("saveError") });
      setConfirmPurge(false);
    }
  }

  async function reprocess(templateId: string) {
    try {
      await data.sessions.reprocess(detail.id, templateId);
      setReprocessOpen(false);
      setMoreOpen(false);
      router.push(`/s/${detail.id}/processing`);
    } catch {
      toast.show({ tone: "error", message: t("saveError") });
    }
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <div className="px-page pt-2 lg:px-8 lg:pt-4">
        <div className="flex min-h-14 items-center gap-1">
          {back}
          <span className="flex-1" />
          <Button
            variant="ghost"
            icon={MessageCircle}
            data-testid="session-zalo-btn"
            onClick={() => openShare({ kind: "link", viaZalo: true })}
          >
            {t("sendViaZalo")}
          </Button>
          <Button variant="ghost" icon={Share2} iconOnly aria-label={t("share")} onClick={() => openShare(null)} />
          <Button variant="ghost" icon={Ellipsis} iconOnly aria-label={t("more")} onClick={() => setMoreOpen(true)} />
        </div>
        <TitleEditor id={detail.id} title={detail.title} />
        <p className="mt-1 text-small text-ink-2">
          {t("meta", { date: shortDate(detail.created_at, locale), duration: durationLabel, template: templateName })}
          {lastSent ? `, ${t("sentAt", { date: shortDate(lastSent.sent_at, locale) })}` : ""}
        </p>
        {detail.geo_lat != null && detail.geo_lng != null ? (
          <div
            data-testid="session-geo-row"
            className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-ink-2"
          >
            <span className="inline-flex items-center gap-1.5 font-medium text-ink">
              <MapPin aria-hidden={true} className="size-3.5 shrink-0 text-sen" strokeWidth={1.75} />
              <span data-testid="session-geo-coords" className="tabular-nums">
                {detail.geo_label || formatGeoCoords(detail.geo_lat, detail.geo_lng)}
              </span>
            </span>
            <a
              data-testid="session-geo-map-link"
              href={externalMapUrl(detail.geo_lat, detail.geo_lng)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-8 items-center gap-1 font-medium text-sen underline-offset-2 hover:underline"
            >
              <span>{t("geoOpenMap")}</span>
              <ExternalLink aria-hidden={true} className="size-3" strokeWidth={1.75} />
            </a>
            {!detail.is_sample ? (
              <button
                type="button"
                data-testid="session-geo-delete"
                onClick={async () => {
                  try {
                    await data.sessions.clearGeo(detail.id);
                    toast.show({ tone: "success", message: t("geoRemoved") });
                  } catch {
                    toast.show({ tone: "error", message: t("geoRemoveError") });
                  }
                }}
                className="inline-flex min-h-8 items-center gap-1 text-ink-3 underline-offset-2 hover:text-ink hover:underline"
              >
                <Trash2 aria-hidden={true} className="size-3" strokeWidth={1.75} />
                <span>{t("geoRemove")}</span>
              </button>
            ) : null}
          </div>
        ) : null}
        {/* Huy hiệu "Mẫu" và dòng thiếu âm thanh (sau PR #87, hết nhầm buổi mẫu/
            buổi thử với buổi thật): đặt ngay dưới dòng meta của buổi. */}
        {detail.is_sample || detail.is_health_data || detail.is_privileged || detail.sensitivity === "client" || me.data?.doctor_beta_eligible || me.data?.lawyer_beta_eligible || me.data?.kts_beta_eligible ? (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {detail.is_sample ? (
              <span className="inline-flex items-center rounded-pill border border-line bg-surface px-2.5 py-0.5 text-caption font-medium text-ink-2">
                {t("sampleBadge")}
              </span>
            ) : null}
            {detail.is_privileged ? (
              <span
                data-testid="privileged-data-badge"
                className="inline-flex items-center gap-1 rounded-pill border border-sen/40 bg-sen/10 px-2.5 py-0.5 text-caption font-medium text-ink"
              >
                <Scale aria-hidden={true} className="size-3.5 text-sen" strokeWidth={1.75} />
                {t("privilegedDataBadge")}
              </span>
            ) : null}
            {me.data?.lawyer_beta_eligible && !detail.is_sample ? (
              <button
                type="button"
                data-testid="session-privileged-toggle"
                onClick={async () => {
                  try {
                    await data.sessions.update(detail.id, { is_privileged: !detail.is_privileged });
                    toast.show({
                      tone: "success",
                      message: !detail.is_privileged ? t("privilegedModeOnToast") : t("privilegedModeOffToast"),
                    });
                  } catch {
                    toast.show({ tone: "error", message: t("saveError") });
                  }
                }}
                className="inline-flex min-h-8 items-center gap-1 rounded-control px-2 text-caption text-ink-3 underline-offset-2 hover:bg-surface-2 hover:text-ink hover:underline"
              >
                {detail.is_privileged ? t("privilegedModeTurnOff") : t("privilegedModeTurnOn")}
              </button>
            ) : null}
            {detail.is_health_data ? (
              <span
                data-testid="health-data-badge"
                className="inline-flex items-center gap-1 rounded-pill border border-sen/40 bg-sen/10 px-2.5 py-0.5 text-caption font-medium text-ink"
              >
                <Stethoscope aria-hidden={true} className="size-3.5 text-sen" strokeWidth={1.75} />
                {t("healthDataBadge")}
              </span>
            ) : null}
            {me.data?.doctor_beta_eligible && !detail.is_sample ? (
              <button
                type="button"
                data-testid="session-clinical-toggle"
                onClick={async () => {
                  try {
                    await data.sessions.update(detail.id, { is_health_data: !detail.is_health_data });
                    toast.show({
                      tone: "success",
                      message: !detail.is_health_data ? t("clinicalModeOnToast") : t("clinicalModeOffToast"),
                    });
                  } catch {
                    toast.show({ tone: "error", message: t("saveError") });
                  }
                }}
                className="inline-flex min-h-8 items-center gap-1 rounded-control px-2 text-caption text-ink-3 underline-offset-2 hover:bg-surface-2 hover:text-ink hover:underline"
              >
                {detail.is_health_data ? t("clinicalModeTurnOff") : t("clinicalModeTurnOn")}
              </button>
            ) : null}
            {sensitivityOf(detail) === "client" ? (
              <span
                data-testid="client-data-badge"
                className="inline-flex items-center gap-1 rounded-pill border border-sen/40 bg-sen/10 px-2.5 py-0.5 text-caption font-medium text-ink"
              >
                <PencilRuler aria-hidden={true} className="size-3.5 text-sen" strokeWidth={1.75} />
                {t("clientDataBadge")}
              </span>
            ) : null}
            {me.data?.kts_beta_eligible && !detail.is_sample ? (
              <button
                type="button"
                data-testid="session-client-toggle"
                onClick={async () => {
                  try {
                    const isClient = sensitivityOf(detail) === "client";
                    await data.sessions.update(detail.id, { sensitivity: isClient ? "normal" : "client" });
                    toast.show({
                      tone: "success",
                      message: !isClient ? t("clientModeOnToast") : t("clientModeOffToast"),
                    });
                  } catch {
                    toast.show({ tone: "error", message: t("saveError") });
                  }
                }}
                className="inline-flex min-h-8 items-center gap-1 rounded-control px-2 text-caption text-ink-3 underline-offset-2 hover:bg-surface-2 hover:text-ink hover:underline"
              >
                {sensitivityOf(detail) === "client" ? t("clientModeTurnOff") : t("clientModeTurnOn")}
              </button>
            ) : null}
          </div>
        ) : null}
        {detail.status === "ready" && !hasAudio ? (
          pendingAudio ? (
            /* Băng còn nằm trong IndexedDB nhưng tải lên lỗi/đang chờ (C1-06):
            * nói rõ sẽ tự thử lại và cho bấm Thử lại ngay — băng không mất. */
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="upload-pending-note">
              <p className="text-small text-ink-3">{t("uploadPending")}</p>
              <Button variant="ghost" className="h-9" onClick={() => void uploadSessionAudio(detail.id)}>
                {t("retry")}
              </Button>
            </div>
          ) : (
            <p className="mt-2 text-small text-ink-3" data-testid="no-audio-note">
              {isTrialRecording ? t("trialRecording") : t("noAudio")}
            </p>
          )
        ) : null}
        {folderName ? (
          <p className="mt-1 flex items-center gap-1.5 text-small text-ink-2">
            <FolderOpen aria-hidden={true} className="size-4 shrink-0" strokeWidth={1.75} />
            {t("folderOf", { name: folderName })}
          </p>
        ) : null}
        {receipt ? (
          <button
            type="button"
            onClick={() => setReceiptOpen(true)}
            className="-mx-1 mt-2 inline-flex min-h-11 max-w-full items-start gap-2 rounded-control px-1 text-left text-small text-ink-2 transition-colors ease-noteim duration-(--t-quick) hover:text-ink"
          >
            <ShieldCheck aria-hidden={true} className="mt-0.5 size-4 shrink-0 text-sen" strokeWidth={1.75} />
            <span className="min-w-0">
              {receipt.who.length
                ? t("receiptLine", { who: receiptWho, time: receiptClock, method: receiptMethod })
                : t("receiptLineNoWho", { time: receiptClock, method: receiptMethod })}
            </span>
          </button>
        ) : null}
        {visibleSpeakers.length ? (
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
            {visibleSpeakers.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setNaming(true)}
                aria-label={`${t("nameSpeakers")}: ${speakerLabel(s, detail.speakers, tr)}`}
                className="-mx-1 rounded-control px-1 py-0.5 text-left"
              >
                <SpeakerName colorIndex={s.color_index} name={speakerLabel(s, detail.speakers, tr)} named={!!s.contact_id || s.is_me} />
              </button>
            ))}
          </div>
        ) : null}
        {detail.status === "ready" ? (
          <SpeakerUncertaintyNotice
            detail={detail}
            onOpenSpeakerSheet={() => setNaming(true)}
            onOpenTranscript={() => setTab("transcript")}
          />
        ) : null}
      </div>

      {detail.status === "ready" && detail.speaker_reliability === "low" && !overlapDismissed ? (
        <div data-testid="speaker-overlap-banner" className="mt-3 lg:px-8">
          <Banner
            kind="offline"
            icon={AlertTriangle}
            action={
              <button
                type="button"
                data-testid="speaker-overlap-banner-dismiss"
                aria-label={t("dismissOverlapBanner")}
                onClick={() => dismissOverlapBannerForSession(detail.id)}
                className="-m-2 inline-flex size-11 items-center justify-center rounded-control text-ink-2 hover:text-ink"
              >
                <X aria-hidden={true} className="size-4" strokeWidth={1.75} />
              </button>
            }
          >
            {t("speakerOverlapBanner")}
          </Banner>
        </div>
      ) : null}
      {unnamed && detail.status === "ready" ? (
        <Banner
          kind="offline"
          icon={UserRoundPen}
          className="mt-3 lg:px-8"
          action={
            <button type="button" onClick={() => setNaming(true)} className="-my-2 inline-flex h-11 items-center px-1 font-semibold underline underline-offset-2">
              {t("nameThem")}
            </button>
          }
        >
          {t("unnamed", { count: unnamed })}
        </Banner>
      ) : null}
      {expiresSoon ? (
        <Banner
          kind="expiring"
          className="mt-2 lg:px-8"
          action={
            <button type="button" onClick={() => setKeepOpen(true)} className="-my-2 inline-flex h-11 items-center px-1 font-semibold underline underline-offset-2">
              {t("keep")}
            </button>
          }
        >
          {t("expiring", { date: shortDate(detail.audio_expires_at!, locale) })}
        </Banner>
      ) : null}
      {detail.storage_status === "essence_only" ? (
        <Banner kind="offline" icon={Archive} className="mt-3 lg:px-8">
          {t("essence")}
        </Banner>
      ) : null}

      {detail.status !== "ready" ? (
        <StatusBlock detail={detail} />
      ) : (
        <>
          {/* Checklist "Cần bổ sung sau buổi" (GC-04, đặc tả v1.1 §4.5): đứng
              ngay trên các tab để thấy được khi vừa vào buổi; không có kết quả
              rà hoặc đã đủ dữ liệu thì tự ẩn. */}
          <GapChecklist
            detail={detail}
            onAskAi={(question) => {
              setAiAsk(question);
              setTab("ai");
            }}
          />
          {/* P1.7b bước 5: công tắc "Cho phép Claude đọc buổi này" — chỉ buổi luật sư */}
          <div className="mt-4">
            <LegalMcpPanel detail={detail} />
          </div>
          <Tabs value={tab} onValueChange={setTab} className="mt-4 flex-1">
          <div className="sticky top-0 z-10 bg-bg px-page lg:px-8">
            <TabsList label={t("tabs")}>
              {TABS.map((id) => (
                <TabsTrigger key={id} value={id}>
                  {t(TAB_LABEL[id])}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          <div className="px-page pb-40 pt-5 lg:px-8">
            <TabsContent value="summary">
              <ResummarizeBanner detail={detail} className="mb-4" />
              {summary ? (
                <SummaryTab
                  detail={detail}
                  template={template}
                  tagLabels={tagLabels}
                  playingBulletId={playingBulletId}
                  canSeek={canPlay}
                  onSeek={seek}
                  onAskAi={() => setTab("ai")}
                  onSendMinutes={isRemote ? undefined : () => setSending(true)}
                  onShareIntent={openShare}
                  version={summary}
                  verLang={verLang}
                  onVerLang={setVerLang}
                  versions={detail.report_languages.length ? detail.report_languages : [detail.original_report_language]}
                  originalLang={detail.original_report_language}
                  plan={planFlag}
                />
              ) : (
                <div aria-busy={true}>
                  <SkeletonParagraph lines={4} />
                </div>
              )}
            </TabsContent>
            <TabsContent value="tasks">
              <ResummarizeBanner detail={detail} className="mb-4" />
              <TasksTab
                items={items.map((a) => (summary?.task_texts?.[a.id] ? { ...a, task: summary.task_texts[a.id] } : a))}
                lang={verLang}
                contacts={contacts}
                memberNames={memberNames}
                now={now}
                canSeek={canPlay}
                onSeek={seek}
                onToggle={(a) => toggle(a)}
                onOpen={(a) => (setEditingTask(a), setTaskSheet(true))}
                onAdd={() => (setEditingTask(null), setTaskSheet(true))}
                onEmail={isRemote ? undefined : () => setSending(true)}
                confirmedAssigneeIds={confirmedAssigneeIds}
              />
            </TabsContent>
            {(["transcript"] as const).map((id) => (
              <TabsContent key={id} value={id}>
                <TranscriptTab
                  detail={detail}
                  canPlay={canPlay}
                  currentTime={ps.currentTime}
                  playing={ps.playing}
                  onSeek={seek}
                  fillers={listeningMap.data?.fillers ?? []}
                  onQuoteCard={(seg) => {
                    const sp = detail.speakers.find((s) => s.id === seg.speaker_id);
                    // Thẻ trích dẫn: câu gốc + bản dịch ở ngôn ngữ giao diện (M6-04)
                    const translation = seg.translations[locale as Lang];
                    openShare({
                      kind: "card",
                      quote: {
                        text: seg.text,
                        speakerName: sp ? speakerLabel(sp, detail.speakers, tr) : "",
                        speakerColorIndex: sp?.color_index ?? 0,
                        startSec: seg.start_sec,
                        endSec: seg.end_sec,
                        originalText: seg.text,
                        originalLang: seg.lang,
                        translatedText: translation?.text,
                        translatedLang: translation ? (locale as Lang) : undefined,
                      },
                    });
                  }}
                />
              </TabsContent>
            ))}
            <TabsContent value="visual">
              <VisualTab detail={detail} canPlay={canPlay} onSeek={seek} />
            </TabsContent>
            <TabsContent value="ai">
              <AiTab
                detail={detail}
                template={template}
                canPlay={canPlay}
                onSeek={seek}
                autoQuestion={aiAsk}
                onAutoQuestionConsumed={() => setAiAsk(null)}
                pendingQuestions={detail.pending_ai_questions ?? []}
              />
            </TabsContent>
            <TabsContent value="outputs">
              <OutputsTab detail={detail} canPlay={canPlay} onSeek={seek} />
            </TabsContent>
          </div>
        </Tabs>
        </>
      )}

      {canPlay ? (
        <div className="fixed inset-x-3 bottom-[calc(76px+env(safe-area-inset-bottom))] z-20 lg:sticky lg:inset-x-auto lg:bottom-4 lg:mx-8 lg:mb-4">
          <FloatingPlayer
            player={player}
            peaks={detail.peaks}
            spans={detail.speaker_spans.map((s) => ({
              speaker: detail.speakers.find((sp) => sp.id === s.speaker_id)?.color_index ?? 0,
              start: s.start_sec,
              end: s.end_sec,
            }))}
            bookmarks={detail.bookmarks.map((b) => ({ time: b.timestamp_sec, tag: b.tag }))}
            heat={detail.topics.map((tp) => ({ start: tp.start_sec, end: tp.end_sec, tag: tp.tag }))}
            skips={skips}
            listening={{ map: listeningMap.data ?? null, prefs, cleanDuration, onPrefs: setPrefs }}
            gainDb={appliedGainDb}
            expanded={expanded}
            onExpandedChange={setExpanded}
          />
        </div>
      ) : null}

      {/* Ai là ai? (M3-02): đặt tên, nghe thử, gộp người nói */}
      {namingOnce ? (
        <SpeakerSheet detail={detail} player={player} canPlay={canPlay} open={naming} onOpenChange={setNaming} />
      ) : null}

      {/* Sửa / thêm việc (M3-04) */}
      {taskSheetOnce ? (
        <TaskSheet
          session={detail}
          contacts={contacts}
          members={members.data ?? []}
          item={editingTask}
          open={taskSheet}
          onOpenChange={setTaskSheet}
          onSaved={(saved) => markTaskAssigneeConfirmed(detail.id, saved.id)}
        />
      ) : null}

      {/* Gửi biên bản và giao việc, ba bước (M3-04) */}
      {sendingOnce ? (
        <SendMinutesSheet session={detail} contacts={contacts} plan={planFlag} defaultReportLang={me.data?.default_report_language ?? detail.original_report_language} canPlay={canPlay} onSeek={seek} open={sending} onOpenChange={setSending} />
      ) : null}

      {/* Bảng chia sẻ: link xem, thẻ trích dẫn, đoạn tinh túy, xuất file (M4-01) */}
      {sharingOnce ? (
        <ShareSheet detail={detail} template={template} open={sharing} onOpenChange={setSharing} intent={shareIntent} />
      ) : null}

      {/* Menu ⋯: đổi mẫu và tóm tắt lại, gửi biên bản, xuất file, dọn bản gốc, xóa */}
      <Sheet open={moreOpen} onOpenChange={setMoreOpen} title={t("moreTitle")} description={detail.title} size="half">
        <ul className="divide-y divide-line">
          <MenuRow icon={Pencil} label={t("moreReprocess")} onClick={() => (setMoreOpen(false), setReprocessOpen(true))} />
          {!isRemote ? (
            <MenuRow icon={Share2} label={t("sendMinutes")} onClick={() => (setMoreOpen(false), setSending(true))} />
          ) : null}
          <MenuRow icon={Archive} label={t("moreExport")} onClick={() => (setMoreOpen(false), openShare({ kind: "export" }))} />
          {detail.storage_status === "full" && detail.status === "ready" ? (
            <MenuRow icon={Archive} label={t("purge")} onClick={() => (setMoreOpen(false), setConfirmPurge(true))} />
          ) : null}
          <MenuRow icon={Trash2} label={t("delete")} danger={true} onClick={() => (setMoreOpen(false), setConfirmDelete(true))} />
        </ul>
      </Sheet>

      {/* Đổi mẫu và tóm tắt lại: chọn mẫu, xử lý lại như ghi mới */}
      <Sheet open={reprocessOpen} onOpenChange={setReprocessOpen} title={t("reprocessTitle")} description={t("reprocessHint")} size="half">
        <ul className="divide-y divide-line">
          {templates.map((tp) => (
            <li key={tp.id}>
              <button type="button" onClick={() => void reprocess(tp.id)} className="flex min-h-12 w-full items-center gap-3 py-2 text-left">
                <span className="min-w-0 flex-1">
                  <span className="block text-body text-ink">{localizedTemplateName(tp, locale)}</span>
                  {tp.id === detail.template_id ? <span className="block text-caption text-ink-3">{t("currentTemplate")}</span> : null}
                </span>
                {tp.id === detail.template_id ? <Check aria-hidden={true} className="size-5 shrink-0 text-sen" strokeWidth={2} /> : null}
              </button>
            </li>
          ))}
        </ul>
      </Sheet>

      {/* Biên nhận đồng ý ghi âm (góp ý vòng 1, #75): ai, lúc nào, cách nào,
          câu thông báo đã phát. Buổi cũ không có biên nhận thì không mở được. */}
      {receipt ? (
        <Sheet open={receiptOpen} onOpenChange={setReceiptOpen} title={t("receiptTitle")} description={detail.title} size="half">
          <dl className="flex flex-col gap-3 py-1">
            <div>
              <dt className="text-caption font-medium text-ink-3">{t("receiptWho")}</dt>
              <dd className="text-body text-ink">{receiptWho}</dd>
            </div>
            <div>
              <dt className="text-caption font-medium text-ink-3">{t("receiptWhen")}</dt>
              <dd className="text-body text-ink">{shortDate(receipt.at, locale)}, {receiptClock}</dd>
            </div>
            <div>
              <dt className="text-caption font-medium text-ink-3">{t("receiptHow")}</dt>
              <dd className="text-body text-ink">{receiptMethod}</dd>
            </div>
            <div>
              <dt className="text-caption font-medium text-ink-3">{t("receiptAnnounced")}</dt>
              <dd className="text-body text-ink">{receipt.announcement_text ?? t("receiptNoAnnounce")}</dd>
            </div>
          </dl>
          <p className="mt-3 text-caption text-ink-3">{t("receiptFootnote")}</p>
        </Sheet>
      ) : null}

      {/* Dọn bản gốc: nói rõ thứ gì mất và thứ gì giữ (docs mục 12) */}
      <ConfirmDialog
        open={confirmPurge}
        onOpenChange={setConfirmPurge}
        title={t("purgeTitle")}
        cancelLabel={t("cancel")}
        confirmLabel={t("purgeConfirm")}
        onConfirm={() => void purge()}
      >
        <span className="block">{t("purgeBodyRemove", { mb: Math.max(1, Math.round(detail.size_bytes / 1_000_000)) })}</span>
        <span className="block">{t("purgeBodyKeep")}</span>
        <span className="mt-2 block font-medium text-ink">{t("purgeBodyIrreversible")}</span>
      </ConfirmDialog>

      {/* Giữ lại bản gốc (M4-03): Pro bỏ ngày tự xóa; Free mở giải thích + gói Pro */}
      <ConfirmDialog
        open={keepOpen}
        onOpenChange={setKeepOpen}
        title={planFlag === "pro" ? t("keepProTitle") : t("keepFreeTitle")}
        cancelLabel={t("cancel")}
        confirmLabel={planFlag === "pro" ? t("keepProConfirm") : t("keepFreeConfirm")}
        confirmVariant={planFlag === "pro" ? "primary" : "secondary"}
        onConfirm={() => {
          setKeepOpen(false);
          if (planFlag === "pro") {
            void data.sessions
              .update(detail.id, { audio_expires_at: null })
              .then(() => toast.show({ tone: "success", message: t("keptPro") }))
              .catch(() => toast.show({ tone: "error", message: t("saveError") }));
          } else {
            router.push("/upgrade");
          }
        }}
      >
        {planFlag === "pro" ? t("keepProBody") : t("keepFreeBody")}
      </ConfirmDialog>

      {/* Xóa buổi ghi: hộp xác nhận, xong thì về thư viện, thông báo có Hoàn tác */}
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t("deleteTitle")}
        cancelLabel={t("cancel")}
        confirmLabel={t("deleteConfirm")}
        onConfirm={() => void deleteSession()}
      >
        {t("deleteBody", { title: detail.title })}
      </ConfirmDialog>

      {/* Tour làm quen: 3 chú thích nổi (M4-04) */}
      {tourParam && !tourDone && detail.status === "ready" ? (
        <SessionTour
          onDone={() => {
            setTourDone(true);
            void data.account.updateMe({ onboarded_at: dataNow().toISOString() }).catch(() => undefined);
            router.replace(`/s/${detail.id}`, { scroll: false });
          }}
        />
      ) : null}
    </div>
  );
}

function MenuRow({ icon: Icon, label, danger, onClick }: { icon: typeof Pencil; label: string; danger?: boolean; onClick: () => void }) {
  return (
    <li>
      <button type="button" onClick={onClick} className="flex min-h-12 w-full items-center gap-3 py-2 text-left text-body text-ink">
        <Icon aria-hidden={true} className={danger ? "size-5 shrink-0 text-tag-risk" : "size-5 shrink-0 text-ink-2"} strokeWidth={1.75} />
        <span className={danger ? "text-tag-risk" : undefined}>{label}</span>
      </button>
    </li>
  );
}

function TitleEditor({ id, title }: { id: string; title: string }) {
  const t = useTranslations("session");
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(title);
  const [saved, setSaved] = useState(title);

  async function save() {
    const next = value.trim();
    if (!next || next === saved) {
      setEditing(false);
      setValue(saved);
      return;
    }
    setSaved(next);
    setEditing(false);
    try {
      await data.sessions.update(id, { title: next });
      toast.show({ tone: "success", message: t("titleSaved") });
    } catch {
      setSaved(saved);
      setValue(saved);
      toast.show({ tone: "error", message: t("saveError") });
    }
  }

  if (editing) {
    return (
      <form
        className="flex items-center gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <input
          autoFocus
          aria-label={t("edit")}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && (setEditing(false), setValue(saved))}
          className="h-11 min-w-0 flex-1 rounded-control border border-dien bg-surface px-2 font-display text-h2 font-semibold text-ink focus-visible:outline-none"
        />
        <Button type="submit" variant="primary" icon={Check} iconOnly aria-label={t("save")} />
        <Button variant="ghost" icon={X} iconOnly aria-label={t("cancel")} onClick={() => (setEditing(false), setValue(saved))} />
      </form>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setEditing(true)}
      aria-label={`${t("edit")}: ${saved}`}
      className="group -mx-1 flex max-w-full items-start gap-2 rounded-control px-1 text-left"
    >
      <h1 className="min-w-0 font-display text-h1 font-semibold text-ink">{saved}</h1>
      <Pencil aria-hidden={true} className="mt-2 size-4 shrink-0 text-ink-3 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" strokeWidth={1.75} />
    </button>
  );
}

function StatusBlock({ detail }: { detail: SessionDetail }) {
  const t = useTranslations("session");
  const toast = useToast();
  const message =
    detail.status === "processing"
      ? t("processing", { step: detail.processing_step ?? 1 })
      : detail.status === "failed"
        ? t("failed")
        : t("unsynced");
  return (
    <div className="px-page lg:px-8">
      <EmptyState
        drawing={<span />}
        message={message}
        action={
          detail.status === "failed" ? (
            <div className="flex flex-col items-center gap-2">
              {/* Lỗi nói bằng tiếng Việt dễ hiểu theo mã — không lộ mã kỹ thuật (C1-06);
                  dữ liệu cũ chỉ có failure_reason thì dùng nó thay asr_error */}
              {detail.asr_error || detail.failure_reason ? (
                <p className="text-small text-ink-3">{t(asrErrorKey(detail.asr_error ?? detail.failure_reason))}</p>
              ) : null}
              <Button
                onClick={async () => {
                  await data.sessions.retryProcessing(detail.id);
                  data.sessions.subscribeProcessing(detail.id, () => {});
                  toast.show({ tone: "success", message: t("processing", { step: 1 }) });
                }}
              >
                {t("asrReprocess")}
              </Button>
            </div>
          ) : undefined
        }
      />
    </div>
  );
}

function SpeakerUncertaintyNotice({
  detail,
  onOpenSpeakerSheet,
  onOpenTranscript,
}: {
  detail: SessionDetail;
  onOpenSpeakerSheet: () => void;
  onOpenTranscript: () => void;
}) {
  const t = useTranslations("session");
  const tr = useTranslations();
  const transcript = useData(() => data.sessions.getTranscript(detail.id), [detail.id]);
  const report = useMemo(
    () => analyzeSpeakerConfidence(transcript.data ?? []),
    [transcript.data],
  );

  if (!report.uncertain) return null;

  const labelForId = (spkId: string) => {
    const sp = detail.speakers.find((s) => s.id === spkId);
    return sp ? speakerLabel(sp, detail.speakers, tr) : spkId;
  };

  const reasonTexts: string[] = [];
  if (report.reasons.includes("minor_speaker")) {
    reasonTexts.push(t("speakerUncertainMinor"));
  }
  if (report.reasons.includes("rapid_switches")) {
    reasonTexts.push(t("speakerUncertainRapid"));
  }
  if (report.reasons.includes("too_many_speakers")) {
    reasonTexts.push(t("speakerUncertainMany", { count: report.speakerCount }));
  }

  return (
    <div
      data-testid="speaker-uncertain-badge"
      data-reasons={report.reasons.join(",")}
      className="mt-2.5 rounded-control border border-line bg-surface-2 px-3 py-2 text-caption text-ink-2"
    >
      <div className="flex items-start gap-2">
        <AlertTriangle aria-hidden={true} className="mt-0.5 size-4 shrink-0 text-sen" strokeWidth={1.75} />
        <div className="min-w-0 space-y-1">
          <p className="font-medium text-ink">{t("speakerUncertainTitle")}</p>
          <p className="text-ink-2">{reasonTexts.join(" ")}</p>
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {report.mergeSuggestions.slice(0, 2).map((sug) => (
              <button
                key={`${sug.fromSpeakerId}-${sug.toSpeakerId}`}
                type="button"
                data-testid="speaker-merge-suggestion"
                onClick={onOpenSpeakerSheet}
                className="inline-flex min-h-8 items-center rounded-control border border-line bg-surface px-2.5 font-medium text-sen hover:bg-bg"
              >
                {t("speakerSuggestMerge", {
                  a: labelForId(sug.fromSpeakerId),
                  b: labelForId(sug.toSpeakerId),
                })}
              </button>
            ))}
            {report.rapidSwitchSegmentIds.length > 0 ? (
              <button
                type="button"
                data-testid="speaker-overlap-suggestion"
                onClick={onOpenTranscript}
                className="inline-flex min-h-8 items-center rounded-control border border-line bg-surface px-2.5 font-medium text-ink hover:bg-bg"
              >
                {t("speakerSuggestOverlap")}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

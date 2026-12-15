"use client";

import { CloudUpload, FileUp, LayoutDashboard, Library, ListChecks, Search, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Banner } from "@/components/ui/feedback";
import { RecordButton } from "@/components/ui/record-button";
import { RecordingBar } from "@/components/record/recording-bar";
import { WorkspaceSwitcher } from "./workspace-switcher";
import { ProcessingWatcher } from "./processing-watcher";
import { PwaManager } from "./pwa-manager";
import { TermsGate } from "./terms-gate";
import { FirstRunGuide } from "./first-run-guide";
import { countPendingUploads, PENDING_UPLOAD_EVENT } from "@/lib/audio/upload-manager";
import { useAudioUpload } from "@/lib/audio/upload-store";
import { cn } from "@/lib/cn";
import { isChunkLoadError } from "@/lib/app/chunk-reload";
import { reportAppError } from "@/lib/app/report-error";
import { debugFlagsAllowed, useDebugFlags } from "@/lib/debug/flags";
import dynamic from "next/dynamic";

// Bảng thử nghiệm chỉ dùng khi duyệt: nạp chậm (M5-04)
const DebugPanel = dynamic(() => import("./debug-panel").then((m) => m.DebugPanel), { ssr: false });

/*
 * Khung ứng dụng (docs/02-design-system.md, "Bố cục").
 * - Điện thoại: thanh điều hướng dưới năm mục: Thư viện, Tổng quan (M7-02),
 *   nút ghi âm ở giữa (nhô lên), Việc, Cài đặt. Tìm kiếm ở góc trên của từng
 *   trang (TopBar).
 * - Máy tính (từ 1024px): cột trái 88px gồm logo, chọn không gian làm việc
 *   (M7-01), Thư viện, Tổng quan (M7-02), Việc, Cài đặt, nút ghi âm.
 * - Dải báo mất mạng nằm trên cùng.
 * - /record không có khung ứng dụng; nút ghi âm ở mọi trang đi tới /record và
 *   bắt đầu ghi luôn (luồng start nằm ở màn hình ghi) — vẫn 2 lần chạm.
 */

function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

/** Mất mạng thật, hoặc bị ép bằng bảng thử nghiệm. */
export function useOffline() {
  const flags = useDebugFlags();
  const browserOffline = useSyncExternalStore(subscribeOnline, () => !navigator.onLine, () => false);
  return flags.offline || browserOffline;
}

/** Số bản ghi chưa gửi lên máy chủ (IndexedDB + hàng đợi chờ tải + cờ debug). */
function usePendingUploadsCount(): number {
  const flags = useDebugFlags();
  const upload = useAudioUpload();
  const [count, setCount] = useState(0);

  useEffect(() => {
    let alive = true;
    const refresh = () => {
      void countPendingUploads().then((n) => {
        if (alive) setCount(n);
      });
    };
    refresh();
    window.addEventListener(PENDING_UPLOAD_EVENT, refresh);
    window.addEventListener("storage", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    return () => {
      alive = false;
      window.removeEventListener(PENDING_UPLOAD_EVENT, refresh);
      window.removeEventListener("storage", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", refresh);
    };
  }, [upload]);

  return Math.max(count, flags.pendingUpload ? 1 : 0);
}

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/" || pathname.startsWith("/s/");
  return pathname.startsWith(href);
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const t = useTranslations("shell");
  const pathname = usePathname();
  const router = useRouter();
  const offline = useOffline();
  const unsentCount = usePendingUploadsCount();
  const debugFlags = useDebugFlags();

  // Việc 3 (14/12): gắn MỘT LẦN cho cả phiên — mọi lỗi JS chưa bắt và promise
  // từ chối không người nghe đều báo về /api/errors (sendBeacon), để /admin
  // thấy được lỗi trên máy người dùng. Lỗi tài nguyên (img/script) không có
  // thông tin thì bỏ qua. Code "chunk_load" nhóm riêng lỗi tải mảnh mã.
  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      const err = event.error instanceof Error ? event.error : null;
      const msg = typeof event.message === "string" ? event.message : "";
      if (!err && !msg) return;
      const code = (err && isChunkLoadError(err)) || (!err && isChunkLoadError({ name: "", message: msg })) ? "chunk_load" : "window_error";
      reportAppError({ code, error: err, message: err ? undefined : msg });
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      reportAppError({ code: "unhandled_rejection", error: event.reason });
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  // Việc 3: cờ thử nghiệm ép lỗi render — kiểm màn "Chưa mở được trang" và
  // đường gửi lỗi về máy chủ. CHỈ bản duyệt/e2e (NEXT_PUBLIC_ALLOW_DEBUG_FLAGS=1
  // hoặc dev) — bản production thật không bao giờ nổ trang theo cờ.
  if (debugFlags.renderError && debugFlagsAllowed()) {
    throw new Error("[debug] ép lỗi render (bảng thử nghiệm, việc 3)");
  }

  // Màn hình ghi âm và màn hình xử lý không có khung ứng dụng
  // (docs/03-screens.md mục 3, 4): tự lo nền, trạng thái và dải báo của riêng
  // chúng. Bảng thử nghiệm và trình theo dõi xử lý vẫn sẵn.
  if (pathname === "/record" || pathname.endsWith("/processing")) {
    // Màn này tự có <main> riêng (record-screen, processing-screen):
    // không bọc thêm để không có hai mốc main (M5-03)
    return (
      <div className="min-h-dvh">
        {children}
        <TermsGate />
      </div>
    );
  }

  // Cả hai thanh dùng cùng bốn mục: Thư viện, Tổng quan (M7-02), Việc, Cài đặt
  const items = [
    { href: "/", label: t("library"), icon: Library },
    { href: "/dashboard", label: t("dashboard"), icon: LayoutDashboard },
    { href: "/tasks", label: t("tasks"), icon: ListChecks },
  ];
  const navItems = [
    ...items,
    { href: "/settings", label: t("settings"), icon: Settings },
  ];

  return (
    <div className="min-h-dvh lg:pl-[88px]">
      {/* Đang ghi ở nơi khác: thanh sen trên cùng, chạm để về màn hình ghi (M2-02) */}
      <RecordingBar />

      {/* Cột trái trên máy tính */}
      <nav
        aria-label={t("nav")}
        className="fixed inset-y-0 left-0 z-30 hidden w-[88px] flex-col items-center border-r border-line bg-surface py-5 lg:flex"
      >
        <Link href="/" aria-label={t("brand")} className="flex size-11 items-center justify-center rounded-control">
          <span aria-hidden={true} className="size-7 rounded-pill" style={{ background: "var(--gradient-dawn)" }} />
        </Link>
        {/* Đổi không gian làm việc (M7-01): đầu thanh bên, dưới logo */}
        <WorkspaceSwitcher className="mt-4 w-[72px]" />
        <ul className="mt-4 flex flex-col gap-1">
          {navItems.map(({ href, label, icon: Icon }) => {
            const active = isActive(pathname, href);
            return (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex w-[72px] flex-col items-center gap-1 rounded-control py-2.5 text-caption font-medium transition-colors ease-noteim duration-(--t-quick)",
                    active ? "bg-surface-2 text-ink" : "text-ink-3 hover:text-ink",
                  )}
                >
                  <Icon aria-hidden={true} className="size-6" strokeWidth={1.75} />
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
        <div className="mt-auto flex flex-col items-center gap-1.5">
          <RecordButton label={t("record")} onClick={() => router.push("/record")} />
          <span className="text-caption font-medium text-ink-2">{t("record")}</span>
        </div>
      </nav>

      {offline ? (
        <div className="sticky top-0 z-20" data-testid="offline-banner">
          <Banner kind="offline">{t("offline")}</Banner>
        </div>
      ) : null}

      {unsentCount > 0 ? (
        <div
          data-testid="unsent-badge"
          role="status"
          className="mx-page mt-2 flex items-center gap-2 rounded-control border border-line bg-surface-2 px-3 py-2 text-caption font-medium text-ink"
        >
          <CloudUpload aria-hidden={true} className="size-4 shrink-0 text-sen" strokeWidth={2} />
          <span>{t("unsentBadge", { count: unsentCount })}</span>
        </div>
      ) : null}

      <PwaManager />

      {/* main: mốc nội dung chính cho trình đọc màn hình (M5-03) */}
      <main className="pb-[calc(88px+env(safe-area-inset-bottom))] lg:pb-0">{children}</main>

      <ProcessingWatcher />
      <TermsGate />
      <FirstRunGuide />

      {/* Thanh điều hướng dưới trên điện thoại: Thư viện, Tổng quan,
          Ghi âm (giữa), Việc, Cài đặt (M7-02) */}
      <nav
        aria-label={t("nav")}
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        <ul className="mx-auto grid h-16 max-w-md grid-cols-5 items-center">
          {navItems.map(({ href, label, icon: Icon }, i) => {
            const active = isActive(pathname, href);
            const link = (
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-16 flex-col items-center justify-center gap-0.5 text-caption font-medium",
                  active ? "text-ink" : "text-ink-3",
                )}
              >
                <Icon aria-hidden={true} className="size-6" strokeWidth={active ? 2 : 1.75} />
                {label}
              </Link>
            );
            // Nút ghi âm đứng giữa (vị trí 3 trên 5): sau Tổng quan (M7-02)
            return (
              <li key={href} className="contents">
                {link}
                {i === 1 ? (
                  <span className="flex justify-center">
                    <RecordButton label={t("record")} className="-mt-9" onClick={() => router.push("/record")} />
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      </nav>

      <DebugPanel />
    </div>
  );
}

/** Thanh tiêu đề trên điện thoại: tiêu đề trang bên trái, Tìm kiếm và Cài đặt bên phải. */
export function TopBar({ title, leading, actions, importHref }: { title?: string; leading?: React.ReactNode; actions?: React.ReactNode; importHref?: boolean }) {
  const t = useTranslations("shell");
  return (
    <header className="flex min-h-14 items-center gap-1 px-page pt-2 lg:pt-4">
      {leading}
      {title ? <p className="min-w-0 flex-1 truncate text-body-strong font-semibold text-ink">{title}</p> : <span className="flex-1" />}
      {actions ?? (
        <>
          {importHref ? (
            <Link
              href={importHref === true ? "/import" : importHref}
              aria-label={t("import")}
              className="flex size-11 items-center justify-center rounded-control text-ink-2 hover:bg-surface-2 hover:text-ink"
            >
              <FileUp aria-hidden={true} className="size-5" strokeWidth={1.75} />
            </Link>
          ) : null}
          <Link
            href="/search"
            aria-label={t("search")}
            className="flex size-11 items-center justify-center rounded-control text-ink-2 hover:bg-surface-2 hover:text-ink"
          >
            <Search aria-hidden={true} className="size-5" strokeWidth={1.75} />
          </Link>
          <Link
            href="/settings"
            aria-label={t("settings")}
            className="flex size-11 items-center justify-center rounded-control text-ink-2 hover:bg-surface-2 hover:text-ink lg:hidden"
          >
            <Settings aria-hidden={true} className="size-5" strokeWidth={1.75} />
          </Link>
        </>
      )}
    </header>
  );
}

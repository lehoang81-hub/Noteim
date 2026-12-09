"use client";

import { CloudUpload, RefreshCw, WifiOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { countPendingUploads, PENDING_UPLOAD_EVENT } from "@/lib/audio/upload-manager";

/*
 * Vỏ app ngoại tuyến (P1 Phase 1.0 #5):
 * - Được Service Worker (/sw.js) pre-cache trong bộ đệm theo mã build (noteim-shell-<BUILD_VERSION>).
 * - Không gọi /api/*, không yêu cầu phiên đăng nhập, hiển thị đúng số bản ghi chưa gửi trong IndexedDB.
 * - Khi có mạng trở lại, người dùng bấm "Thử lại" hoặc app tự nhận sự kiện online.
 */
export function OfflineShellScreen() {
  const t = useTranslations("offline");
  const router = useRouter();
  const [pendingCount, setPendingCount] = useState(0);
  const [online, setOnline] = useState(false);

  useEffect(() => {
    let alive = true;
    const refreshPending = () => {
      void countPendingUploads()
        .then((n) => {
          if (alive) setPendingCount(n);
        })
        .catch(() => {
          if (alive) setPendingCount(0);
        });
    };
    const refreshOnline = () => {
      if (alive) setOnline(typeof navigator !== "undefined" ? navigator.onLine : false);
    };
    refreshPending();
    refreshOnline();
    window.addEventListener(PENDING_UPLOAD_EVENT, refreshPending);
    window.addEventListener("online", refreshOnline);
    window.addEventListener("offline", refreshOnline);
    return () => {
      alive = false;
      window.removeEventListener(PENDING_UPLOAD_EVENT, refreshPending);
      window.removeEventListener("online", refreshOnline);
      window.removeEventListener("offline", refreshOnline);
    };
  }, []);

  function retry() {
    if (window.location.pathname === "/offline") {
      router.push("/");
    } else {
      window.location.reload();
    }
  }

  return (
    <main
      data-testid="offline-shell"
      className="flex min-h-dvh flex-col items-center justify-center bg-bg px-page py-12"
    >
      <div className="w-full max-w-sm rounded-sheet border border-line bg-surface p-6 text-center shadow-card">
        <div className="mx-auto flex size-12 items-center justify-center rounded-pill bg-surface-2 text-sen">
          <WifiOff aria-hidden={true} className="size-6" strokeWidth={1.75} />
        </div>
        <h1 className="mt-4 font-display text-h2 font-semibold text-ink">
          {online ? t("backOnlineTitle") : t("title")}
        </h1>
        <p className="mt-2 text-small leading-relaxed text-ink-2">
          {online ? t("backOnlineBody") : t("body")}
        </p>

        {pendingCount > 0 && (
          <div
            data-testid="offline-shell-pending"
            className="mt-4 flex items-center justify-center gap-2 rounded-control border border-line bg-surface-2 px-3 py-2 text-caption font-medium text-ink"
          >
            <CloudUpload aria-hidden={true} className="size-4 shrink-0 text-sen" strokeWidth={1.75} />
            <span>{t("pendingUploads", { count: pendingCount })}</span>
          </div>
        )}

        <div className="mt-6 flex flex-col gap-2">
          <Button variant="primary" icon={RefreshCw} onClick={retry} className="w-full">
            {t("retry")}
          </Button>
        </div>
      </div>
    </main>
  );
}

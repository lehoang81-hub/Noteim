"use client";

import { Download, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

/*
 * Đăng ký Service Worker (/sw.js) và banner gợi ý cài app lên màn hình chính (P0 Phase 0.3b).
 * - Không hiện banner nếu đang chạy ở chế độ standalone (đã cài) hoặc người dùng đã đóng.
 */

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const DISMISS_KEY = "noteim-pwa-install-dismissed";

export function PwaManager() {
  const t = useTranslations("shell");
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [dismissed, setDismissed] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    try {
      if (window.matchMedia("(display-mode: standalone)").matches) return true;
      return localStorage.getItem(DISMISS_KEY) === "1";
    } catch {
      return false;
    }
  });

  // Đăng ký service worker /sw.js
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .then((reg) => reg.update().catch(() => undefined))
      .catch(() => undefined);
  }, []);

  // Bắt sự kiện beforeinstallprompt để hiện banner gợi ý cài app
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstallPrompt(null);
      setDismissed(true);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (!installPrompt || dismissed) return null;

  async function install() {
    if (!installPrompt) return;
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setInstallPrompt(null);
        setDismissed(true);
      }
    } catch {
      // Người dùng hủy hoặc trình duyệt từ chối
    }
  }

  function dismiss() {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Bỏ qua nếu bộ nhớ bị chặn
    }
  }

  return (
    <div
      data-testid="pwa-install-banner"
      role="region"
      aria-label={t("installTitle")}
      className="mx-page mt-3 flex items-center gap-3 rounded-block border border-line bg-surface px-4 py-3 shadow-card"
    >
      <div className="min-w-0 flex-1">
        <p className="text-small font-semibold text-ink">{t("installTitle")}</p>
        <p className="mt-0.5 text-caption text-ink-2">{t("installHint")}</p>
      </div>
      <Button variant="primary" icon={Download} onClick={() => void install()}>
        {t("installAction")}
      </Button>
      <button
        type="button"
        onClick={dismiss}
        aria-label={t("installDismiss")}
        className="-mr-2 flex size-11 shrink-0 items-center justify-center rounded-control text-ink-3 hover:bg-surface-2 hover:text-ink"
      >
        <X aria-hidden={true} className="size-5" strokeWidth={1.75} />
      </button>
    </div>
  );
}

"use client";

import { Bell, Smartphone, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import {
  forgetPushEndpoint,
  isPushSupportedInBrowser,
  rememberPushEndpoint,
  urlBase64ToUint8Array,
} from "@/lib/push/client";

/*
 * P1 Phase 1.9 (M5) — Cài đặt thông báo Web Push khi buổi xử lý xong hoặc lỗi.
 * - Mặc định tắt; chỉ xin quyền trình duyệt khi người dùng chủ động bật.
 * - Thiếu khóa VAPID (API trả 503) -> ẩn hoàn toàn tính năng.
 * - Ghi chú rõ: iPhone chỉ nhận thông báo khi đã cài ra Màn hình chính (iOS 16.4+).
 */

type PushSubItem = {
  id: string;
  endpoint: string;
  user_agent: string | null;
  created_at: string;
  last_success_at: string | null;
  failure_count: number;
};

type PushListResponse = {
  vapid_public_key: string;
  max_devices: number;
  subscriptions: PushSubItem[];
};

function arrayBufferToBase64Url(buf: ArrayBuffer | null): string {
  if (!buf) return "";
  const bytes = new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return window.btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function NotificationsSection() {
  const t = useTranslations("settings.notifications");
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);

  const [vapidPublicKey, setVapidPublicKey] = useState<string | null>(null);
  const [maxDevices, setMaxDevices] = useState(5);
  const [subscriptions, setSubscriptions] = useState<PushSubItem[]>([]);
  const [currentEndpoint, setCurrentEndpoint] = useState<string | null>(null);
  const [browserSupported, setBrowserSupported] = useState(true);
  const [permissionDenied, setPermissionDenied] = useState(false);

  const applyLoaded = useCallback(async (res: Response) => {
    const supported = isPushSupportedInBrowser();
    setBrowserSupported(supported);
    setPermissionDenied(supported && Notification.permission === "denied");

    if (res.status === 503) {
      setUnavailable(true);
      return;
    }
    if (!res.ok) {
      setLoadError(true);
      return;
    }
    const payload = (await res.json()) as PushListResponse;
    setVapidPublicKey(payload.vapid_public_key);
    setMaxDevices(payload.max_devices);
    setSubscriptions(payload.subscriptions);

    if (supported) {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager?.getSubscription();
      const ep = sub?.endpoint ?? null;
      const matched = ep && payload.subscriptions.some((s) => s.endpoint === ep);
      setCurrentEndpoint(matched ? ep : null);
    } else {
      setCurrentEndpoint(null);
    }
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    setUnavailable(false);
    try {
      const res = await fetch("/api/data/push-subscriptions", {
        credentials: "same-origin",
        cache: "no-store",
      });
      await applyLoaded(res);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [applyLoaded]);

  useEffect(() => {
    let alive = true;
    void fetch("/api/data/push-subscriptions", {
      credentials: "same-origin",
      cache: "no-store",
    })
      .then(async (res) => {
        if (!alive) return;
        await applyLoaded(res);
      })
      .catch(() => {
        if (alive) setLoadError(true);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [applyLoaded]);

  async function handleToggle(next: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      if (next) {
        if (!isPushSupportedInBrowser()) {
          toast.show({ tone: "error", message: t("unsupported") });
          return;
        }
        if (!vapidPublicKey) {
          toast.show({ tone: "error", message: t("unavailable") });
          return;
        }

        // Chỉ xin quyền thông báo khi người dùng chủ động bật công tắc
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
          setPermissionDenied(permission === "denied");
          toast.show({ tone: "error", message: t("permissionDenied") });
          return;
        }
        setPermissionDenied(false);

        const reg = await navigator.serviceWorker.ready;
        let sub = await reg.pushManager.getSubscription();
        if (!sub) {
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
          });
        }

        const p256dh = arrayBufferToBase64Url(sub.getKey("p256dh"));
        const auth = arrayBufferToBase64Url(sub.getKey("auth"));
        if (!p256dh || !auth) {
          toast.show({ tone: "error", message: t("saveError") });
          return;
        }

        const res = await fetch("/api/data/push-subscriptions", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            endpoint: sub.endpoint,
            keys: { p256dh, auth },
            user_agent: navigator.userAgent.slice(0, 200),
          }),
        });

        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          if (body.error === "push_limit_reached") {
            toast.show({ tone: "error", message: t("limitReached", { max: maxDevices }) });
          } else if (body.error === "endpoint_not_allowed" || body.error === "invalid_endpoint") {
            toast.show({ tone: "error", message: t("endpointBlocked") });
          } else {
            toast.show({ tone: "error", message: t("saveError") });
          }
          return;
        }

        rememberPushEndpoint(sub.endpoint);
        setCurrentEndpoint(sub.endpoint);
        toast.show({ tone: "success", message: t("enabledToast") });
        await refresh();
      } else {
        let ep = currentEndpoint;
        if (isPushSupportedInBrowser()) {
          const reg = await navigator.serviceWorker.getRegistration();
          const sub = await reg?.pushManager?.getSubscription();
          if (sub) {
            ep = sub.endpoint;
            await sub.unsubscribe().catch(() => undefined);
          }
        }
        forgetPushEndpoint();
        if (ep) {
          await fetch("/api/data/push-subscriptions", {
            method: "DELETE",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ endpoint: ep }),
          });
        }
        setCurrentEndpoint(null);
        toast.show({ tone: "success", message: t("disabledToast") });
        await refresh();
      }
    } catch {
      toast.show({ tone: "error", message: t("saveError") });
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveDevice(id: string, endpoint: string) {
    setBusy(true);
    try {
      const res = await fetch(`/api/data/push-subscriptions/${id}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!res.ok) {
        toast.show({ tone: "error", message: t("saveError") });
        return;
      }
      if (endpoint === currentEndpoint) {
        forgetPushEndpoint();
        setCurrentEndpoint(null);
      }
      toast.show({ tone: "success", message: t("removedDeviceToast") });
      await refresh();
    } catch {
      toast.show({ tone: "error", message: t("saveError") });
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="flex flex-col gap-3" data-testid="push-settings-loading">
        <div className="h-12 animate-pulse rounded-card bg-surface-2" />
        <div className="h-20 animate-pulse rounded-card bg-surface-2" />
      </div>
    );
  }

  if (unavailable) {
    return (
      <div
        className="rounded-card border border-line bg-surface p-4 text-small text-ink-2"
        data-testid="push-settings-unavailable"
      >
        {t("unavailable")}
      </div>
    );
  }

  if (loadError) {
    return (
      <div
        className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4"
        data-testid="push-settings-error"
      >
        <p className="text-small text-ink-2">{t("loadError")}</p>
        <Button variant="secondary" className="self-start" onClick={() => void refresh()}>
          {t("retry")}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5" data-testid="push-settings">
      <div className="rounded-card border border-line bg-surface p-4">
        <Switch
          checked={Boolean(currentEndpoint)}
          onCheckedChange={(v) => {
            if (busy || !browserSupported) return;
            void handleToggle(v);
          }}
          label={t("toggleLabel")}
          description={t("toggleHint")}
        />

        {!browserSupported ? (
          <p className="mt-3 text-caption text-ink-3" data-testid="push-unsupported-hint">
            {t("unsupported")}
          </p>
        ) : null}

        {permissionDenied ? (
          <p className="mt-3 text-caption text-tag-risk" data-testid="push-denied-hint">
            {t("permissionDenied")}
          </p>
        ) : null}
      </div>

      <div className="rounded-card border border-line bg-surface-2/60 p-4 text-small text-ink-2">
        <div className="flex items-start gap-2.5">
          <Bell aria-hidden={true} className="mt-0.5 size-4 shrink-0 text-sen" />
          <div className="flex flex-col gap-1.5">
            <p className="font-medium text-ink">{t("privacyTitle")}</p>
            <p className="text-caption text-ink-2">{t("privacyBody")}</p>
            <p className="text-caption text-ink-2" data-testid="push-ios-note">
              {t("iosNote")}
            </p>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h2 className="text-small font-medium text-ink">{t("devicesTitle")}</h2>
          <span className="text-caption text-ink-3">
            {t("devicesCount", { count: subscriptions.length, max: maxDevices })}
          </span>
        </div>

        {subscriptions.length === 0 ? (
          <p className="rounded-card border border-line bg-surface p-4 text-small text-ink-3" data-testid="push-devices-empty">
            {t("devicesEmpty")}
          </p>
        ) : (
          <ul className="flex flex-col gap-2" data-testid="push-devices-list">
            {subscriptions.map((sub) => (
              <li
                key={sub.id}
                className="flex items-center justify-between gap-3 rounded-card border border-line bg-surface px-3.5 py-3"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <Smartphone aria-hidden={true} className="size-4 shrink-0 text-ink-3" />
                  <div className="min-w-0">
                    <p className="truncate text-small font-medium text-ink">
                      {sub.endpoint === currentEndpoint ? t("thisDevice") : t("otherDevice")}
                    </p>
                    <p className="truncate text-caption text-ink-3">
                      {sub.user_agent || sub.endpoint}
                    </p>
                  </div>
                </div>
                <Button
                  variant="ghost"
                  icon={Trash2}
                  disabled={busy}
                  aria-label={t("removeDevice")}
                  onClick={() => void handleRemoveDevice(sub.id, sub.endpoint)}
                >
                  {t("removeDevice")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

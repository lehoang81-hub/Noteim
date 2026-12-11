"use client";

/**
 * Trợ giúp Web Push phía trình duyệt (P1 Phase 1.9 — M5).
 * - Chuyển khóa VAPID base64url -> Uint8Array cho PushManager.subscribe.
 * - Lưu endpoint gần nhất trong localStorage để dọn sạch trên máy chủ khi đăng xuất
 *   (ngay cả khi trình duyệt không trả về subscription hoặc SW chưa sẵn sàng).
 */

const LAST_PUSH_ENDPOINT_KEY = "noteim-push-endpoint";

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function rememberPushEndpoint(endpoint: string): void {
  try {
    window.localStorage.setItem(LAST_PUSH_ENDPOINT_KEY, endpoint);
  } catch {
    // Bỏ qua khi trình duyệt chặn bộ nhớ cục bộ
  }
}

export function forgetPushEndpoint(): void {
  try {
    window.localStorage.removeItem(LAST_PUSH_ENDPOINT_KEY);
  } catch {
    // Bỏ qua
  }
}

export function getRememberedPushEndpoint(): string | null {
  try {
    return window.localStorage.getItem(LAST_PUSH_ENDPOINT_KEY);
  } catch {
    return null;
  }
}

export function isPushSupportedInBrowser(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

/**
 * Gọi trước khi đăng xuất: hủy đăng ký PushManager trên thiết bị hiện tại
 * VÀ xóa dòng tương ứng trên máy chủ (nếu có). Không ném lỗi để không chặn đăng xuất.
 */
export async function cleanupPushOnSignOut(): Promise<void> {
  let endpoint: string | null = getRememberedPushEndpoint();
  try {
    if (typeof window !== "undefined" && "serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager?.getSubscription();
      if (sub) {
        endpoint = sub.endpoint;
        await sub.unsubscribe().catch(() => undefined);
      }
    }
  } catch {
    // Bỏ qua lỗi trình duyệt
  }

  forgetPushEndpoint();

  if (!endpoint) return;
  try {
    await fetch("/api/data/push-subscriptions", {
      method: "DELETE",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint }),
    });
  } catch {
    // Bỏ qua khi ngoại tuyến hoặc thiếu cấu hình VAPID
  }
}

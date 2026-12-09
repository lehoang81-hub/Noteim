"use client";

/*
 * P1 Phase 1.1 — Geo-Voice Note:
 * - Lấy vị trí MỘT LẦN duy nhất lúc bắt đầu ghi âm (không theo dõi liên tục).
 * - Timeout ngắn (~8 giây), KHÔNG chặn việc ghi, KHÔNG báo lỗi dọa người dùng nếu từ chối/hết giờ/không có GPS.
 * - Lưu tạm dấu vị trí theo sessionId trong localStorage để đồng bộ cùng hàng chờ "Chưa gửi" khi mất mạng.
 * - Tạo liên kết mở bản đồ bên ngoài (không nhúng bản đồ bên thứ ba, không tải thư viện bản đồ).
 */

export type GeoStamp = {
  geo_lat: number;
  geo_lng: number;
  geo_accuracy_m: number | null;
  geo_captured_at: string;
  geo_label?: string | null;
};

const PENDING_GEO_KEY = "noteim-geo-pending";

/** Lấy vị trí 1 lần lúc bắt đầu ghi; trả null âm thầm nếu bị từ chối, hết giờ hoặc không hỗ trợ. */
export function captureGeoOnce(timeoutMs = 8000): Promise<GeoStamp | null> {
  if (typeof navigator === "undefined" || !navigator.geolocation || typeof navigator.geolocation.getCurrentPosition !== "function") {
    return Promise.resolve(null);
  }
  return new Promise<GeoStamp | null>((resolve) => {
    let settled = false;
    const finish = (value: GeoStamp | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(guard);
      resolve(value);
    };
    const guard = window.setTimeout(() => finish(null), timeoutMs + 500);
    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = pos.coords?.latitude;
          const lng = pos.coords?.longitude;
          if (
            typeof lat !== "number" ||
            typeof lng !== "number" ||
            !Number.isFinite(lat) ||
            !Number.isFinite(lng) ||
            lat < -90 ||
            lat > 90 ||
            lng < -180 ||
            lng > 180
          ) {
            finish(null);
            return;
          }
          const rawAcc = pos.coords?.accuracy;
          const accuracy = typeof rawAcc === "number" && Number.isFinite(rawAcc) && rawAcc >= 0 ? rawAcc : null;
          finish({
            geo_lat: lat,
            geo_lng: lng,
            geo_accuracy_m: accuracy,
            geo_captured_at: new Date(pos.timestamp || Date.now()).toISOString(),
          });
        },
        () => finish(null),
        {
          enableHighAccuracy: false,
          timeout: timeoutMs,
          maximumAge: 60_000,
        },
      );
    } catch {
      finish(null);
    }
  });
}

/** Làm tròn tọa độ 5 chữ số thập phân (~1.1m) để hiển thị gọn gàng. */
export function formatGeoCoords(lat: number, lng: number): string {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

/** Liên kết mở bản đồ bên ngoài (không nhúng iframe/SDK bên thứ ba). */
export function externalMapUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat.toFixed(6)},${lng.toFixed(6)}`)}`;
}

function readPendingMap(): Record<string, GeoStamp> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(PENDING_GEO_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, GeoStamp>) : {};
  } catch {
    return {};
  }
}

function writePendingMap(map: Record<string, GeoStamp>): void {
  if (typeof window === "undefined") return;
  try {
    const keys = Object.keys(map);
    if (keys.length === 0) localStorage.removeItem(PENDING_GEO_KEY);
    else localStorage.setItem(PENDING_GEO_KEY, JSON.stringify(map));
  } catch {
    // Bỏ qua nếu bộ nhớ trình duyệt bị chặn
  }
}

/** Lưu dấu vị trí gắn với bản ghi chờ gửi (tương thích hàng chờ offline). */
export function savePendingGeo(sessionId: string, stamp: GeoStamp): void {
  const map = readPendingMap();
  map[sessionId] = stamp;
  writePendingMap(map);
}

export function clearPendingGeo(sessionId: string): void {
  const map = readPendingMap();
  if (!(sessionId in map)) return;
  delete map[sessionId];
  writePendingMap(map);
}

/** Xóa sạch mọi dấu vị trí chờ gửi còn lại trong localStorage (gọi khi đăng xuất — A2). */
export function clearAllPendingGeo(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(PENDING_GEO_KEY);
  } catch {
    // Bỏ qua nếu bộ nhớ trình duyệt bị chặn
  }
}

/** Khi bản ghi chờ tải lên hoàn tất (có mạng lại), đồng bộ dấu vị trí nếu còn lưu tạm. */
export async function flushPendingGeo(sessionId: string): Promise<void> {
  const map = readPendingMap();
  const stamp = map[sessionId];
  if (!stamp) return;
  const res = await fetch(`/api/data/sessions/${encodeURIComponent(sessionId)}/geo`, {
    method: "PATCH",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(stamp),
  });
  if (res.ok || (res.status >= 400 && res.status < 500)) {
    clearPendingGeo(sessionId);
  }
}

import { OfflineShellScreen } from "@/components/shell/offline-shell-screen";

/*
 * Trang vỏ ứng dụng ngoại tuyến (/offline) — P1 Phase 1.0 #5.
 * Được /sw.js pre-cache khi cài Service Worker (credentials: "omit", không mang cookie).
 */
export default function OfflinePage() {
  return <OfflineShellScreen />;
}

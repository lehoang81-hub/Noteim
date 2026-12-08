import { NextResponse } from "next/server";

/*
 * Service Worker viết tay phục vụ qua route /sw.js với số phiên bản build (P0 Phase 0.3b).
 *
 * Luật bảo mật cứng:
 * - TUYỆT ĐỐI không cache /api/data/*, /api/public/*, /api/* (mọi đường API).
 * - TUYỆT ĐỐI không cache phản hồi có Set-Cookie, Authorization, Cache-Control: private/no-store.
 * - TUYỆT ĐỐI không cache HTML trang có phiên đăng nhập (chỉ cache tài nguyên tĩnh /_next/static/, /icons/, /fonts/).
 * - Có số phiên bản build (VERCEL_GIT_COMMIT_SHA / NEXT_PUBLIC_BUILD_ID) trong tên cache để dọn cache cũ khi cập nhật.
 */

const BUILD_VERSION = (
  process.env.VERCEL_GIT_COMMIT_SHA ||
  process.env.NEXT_PUBLIC_BUILD_ID ||
  "noteim-v1"
).slice(0, 16);

const SW_SOURCE = `/* Noteim Service Worker — build ${BUILD_VERSION} */
const BUILD_VERSION = ${JSON.stringify(BUILD_VERSION)};
const CACHE_NAME = "noteim-static-" + BUILD_VERSION;

const STATIC_PREFIXES = ["/_next/static/", "/icons/", "/fonts/"];
const STATIC_EXACT = new Set(["/manifest.webmanifest", "/icon.svg"]);

function isNeverCachePath(pathname) {
  return (
    pathname.startsWith("/api/") ||
    pathname.startsWith("/api/data/") ||
    pathname.startsWith("/api/public/") ||
    pathname.startsWith("/p/") ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/join/")
  );
}

function isStaticAsset(pathname) {
  if (STATIC_EXACT.has(pathname)) return true;
  return STATIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

function hasSensitiveHeaders(request, response) {
  if (request.headers.has("authorization")) return true;
  if (response.headers.has("set-cookie")) return true;
  const cc = (response.headers.get("cache-control") || "").toLowerCase();
  if (cc.includes("no-store") || cc.includes("private")) return true;
  return false;
}

const OFFLINE_HTML = \`<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Noteim</title>
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #FAF9F7; color: #1A1817; display: flex; min-height: 100dvh; align-items: center; justify-content: center; padding: 24px; }
    .card { max-width: 360px; width: 100%; background: #FFFFFF; border: 1px solid #E8E3DC; border-radius: 16px; padding: 24px; text-align: center; }
    h1 { margin: 0 0 8px; font-size: 20px; }
    p { margin: 0 0 18px; font-size: 14px; line-height: 1.5; color: #5E5852; }
    button { height: 44px; padding: 0 18px; border-radius: 10px; border: 0; background: #E6336E; color: #FFFFFF; font-weight: 600; font-size: 14px; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Đang ngoại tuyến</h1>
    <p>Không có kết nối mạng. Khi có mạng trở lại, bấm thử lại để mở Noteim và đồng bộ bản ghi đang chờ.</p>
    <button type="button" onclick="window.location.reload()">Thử lại</button>
  </div>
</body>
</html>\`;

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("noteim-") && k !== CACHE_NAME)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Không bao giờ can thiệp hoặc cache API, trang công khai, trang đăng nhập
  if (isNeverCachePath(url.pathname)) return;

  // Tài nguyên tĩnh: cache-first, bỏ qua nếu phản hồi mang cookie / private / no-store
  if (isStaticAsset(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok && response.type === "basic" && !hasSensitiveHeaders(request, response)) {
          cache.put(request, response.clone()).catch(() => undefined);
        }
        return response;
      }),
    );
    return;
  }

  // Điều hướng trang: luôn ưu tiên mạng, không lưu HTML đăng nhập vào cache;
  // chỉ trả trang ngoại tuyến gọn khi mất mạng hoàn toàn.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(
        () =>
          new Response(OFFLINE_HTML, {
            status: 503,
            headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
          }),
      ),
    );
  }
});
`;

export function GET() {
  return new NextResponse(SW_SOURCE, {
    status: 200,
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "no-cache, no-store, must-revalidate",
      "Service-Worker-Allowed": "/",
    },
  });
}

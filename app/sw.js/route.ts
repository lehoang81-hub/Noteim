import { NextResponse } from "next/server";

/*
 * Service Worker viết tay phục vụ qua route /sw.js với số phiên bản build (P0 Phase 0.3b + P1 Phase 1.0 #5).
 *
 * Luật bảo mật cứng:
 * - TUYỆT ĐỐI không cache /api/data/*, /api/public/*, /api/* (mọi đường API).
 * - TUYỆT ĐỐI không cache /p/*, /login, /join/* (liên kết công khai, trang đăng nhập, lời mời).
 * - TUYỆT ĐỐI không cache phản hồi có Set-Cookie, Authorization, Cache-Control: private/no-store.
 * - Pre-cache trang vỏ ứng dụng /offline (credentials: "omit") vào bộ đệm noteim-shell-<BUILD_VERSION>
 *   để mở app mượt khi mất mạng; dọn toàn bộ cache cũ khi đổi phiên bản build.
 */

const BUILD_VERSION = (
  process.env.VERCEL_GIT_COMMIT_SHA ||
  process.env.NEXT_PUBLIC_BUILD_ID ||
  "noteim-v1"
).slice(0, 16);

const SW_SOURCE = `/* Noteim Service Worker — build ${BUILD_VERSION} */
const BUILD_VERSION = ${JSON.stringify(BUILD_VERSION)};
const CACHE_NAME = "noteim-static-" + BUILD_VERSION;
const SHELL_CACHE = "noteim-shell-" + BUILD_VERSION;
const ACTIVE_CACHES = new Set([CACHE_NAME, SHELL_CACHE]);

const SHELL_URLS = ["/offline", "/manifest.webmanifest", "/icon.svg", "/icons/icon-192.png"];
const STATIC_PREFIXES = ["/_next/static/", "/icons/", "/fonts/"];
const STATIC_EXACT = new Set(["/manifest.webmanifest", "/icon.svg"]);

function isNeverCachePath(pathname) {
  return (
    pathname.startsWith("/api/") ||
    pathname.startsWith("/api/data/") ||
    pathname.startsWith("/api/public/") ||
    pathname.startsWith("/p/") ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/join/") ||
    pathname.startsWith("/authorize") ||
    pathname.startsWith("/.well-known/") ||
    pathname === "/share-target"
  );
}

const SHARE_INBOX_DB = "noteim-share-inbox";
const SHARE_INBOX_STORE = "inbox";
const SHARE_INBOX_KEY = "latest";
const SHARE_MAX_FILES = 3;
const SHARE_MAX_FILE_BYTES = 180 * 60 * 40000;
const SHARE_EXT_RE = /\\.(m4a|aac|ogg|opus|mp3|wav|mp4|webm|oga)$/i;

function isAllowedSharedFile(file) {
  const mime = String(file.type || "").split(";")[0].trim().toLowerCase();
  if (mime.startsWith("audio/") || mime === "video/mp4") return true;
  return SHARE_EXT_RE.test(String(file.name || ""));
}

function saveSharedInboxInSw(payload) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SHARE_INBOX_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SHARE_INBOX_STORE)) {
        db.createObjectStore(SHARE_INBOX_STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(SHARE_INBOX_STORE, "readwrite");
      tx.objectStore(SHARE_INBOX_STORE).put(payload, SHARE_INBOX_KEY);
      tx.oncomplete = () => { db.close(); resolve(true); };
      tx.onerror = () => { db.close(); reject(tx.error || new Error("idb_write")); };
      tx.onabort = () => { db.close(); reject(tx.error || new Error("idb_abort")); };
    };
    req.onerror = () => reject(req.error || new Error("idb_open"));
  });
}

async function handleShareTarget(request) {
  try {
    const form = await request.formData();
    const rawFiles = [...form.getAll("files"), ...form.getAll("audio")].filter(
      (v) => v && typeof v === "object" && typeof v.arrayBuffer === "function",
    );
    const textVal = typeof form.get("text") === "string" ? String(form.get("text")).slice(0, 1000) : "";

    if (rawFiles.length === 0) {
      return Response.redirect("/import?shared=1&share_error=invalid_format", 303);
    }
    if (rawFiles.length > SHARE_MAX_FILES) {
      return Response.redirect("/import?shared=1&share_error=too_many_files", 303);
    }

    const items = [];
    for (const f of rawFiles) {
      if (!isAllowedSharedFile(f)) {
        return Response.redirect("/import?shared=1&share_error=invalid_format", 303);
      }
      if (f.size <= 0 || f.size > SHARE_MAX_FILE_BYTES) {
        return Response.redirect("/import?shared=1&share_error=file_too_large", 303);
      }
      items.push({
        name: String(f.name || "voice.m4a").slice(0, 180),
        type: String(f.type || "audio/mp4"),
        size: Number(f.size),
        blob: f,
      });
    }

    await saveSharedInboxInSw({ items, text: textVal, receivedAt: Date.now() });
    return Response.redirect("/import?shared=1", 303);
  } catch {
    return Response.redirect("/import?shared=1&share_error=storage_failed", 303);
  }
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

async function precacheShell() {
  const cache = await caches.open(SHELL_CACHE);
  await Promise.all(
    SHELL_URLS.map(async (url) => {
      try {
        const req = new Request(url, { credentials: "omit", cache: "reload" });
        const res = await fetch(req);
        if (res.ok && res.type === "basic" && !hasSensitiveHeaders(req, res)) {
          await cache.put(url, res.clone());
        }
      } catch {
        // Không chặn cài SW nếu một tài nguyên vỏ tạm thời lỗi
      }
    }),
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(precacheShell().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("noteim-") && !ACTIVE_CACHES.has(k))
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Web Share Target (P1 Phase 1.8 M9): chỉ cất vào IndexedDB trên máy, chuyển hướng sang /import?shared=1
  if (request.method === "POST" && url.pathname === "/share-target") {
    event.respondWith(handleShareTarget(request));
    return;
  }

  if (request.method !== "GET") return;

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
  // khi mất mạng trả trang vỏ /offline đã pre-cache theo mã build (fallback OFFLINE_HTML).
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => {
        const shellCache = await caches.open(SHELL_CACHE);
        const shellResponse = await shellCache.match("/offline");
        if (shellResponse) return shellResponse;
        return new Response(OFFLINE_HTML, {
          status: 503,
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
        });
      }),
    );
  }
});

// Web Push (P1 Phase 1.9 — M5): hiển thị thông báo trung tính và chỉ mở đường dẫn nội bộ cùng origin
self.addEventListener("push", (event) => {
  let payload = {
    title: "Noteim",
    body: "Buổi ghi âm đã xử lý xong",
    url: "/",
  };
  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === "object") {
        if (typeof parsed.title === "string" && parsed.title.trim()) payload.title = parsed.title.slice(0, 80);
        if (typeof parsed.body === "string" && parsed.body.trim()) payload.body = parsed.body.slice(0, 200);
        if (typeof parsed.url === "string" && parsed.url.startsWith("/") && !parsed.url.startsWith("//")) {
          payload.url = parsed.url;
        }
      }
    } catch {
      // Bỏ qua payload không phải JSON, giữ nội dung mặc định trung tính
    }
  }
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url: payload.url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const rawUrl = event.notification && event.notification.data ? event.notification.data.url : "/";
  const safePath =
    typeof rawUrl === "string" && rawUrl.startsWith("/") && !rawUrl.startsWith("//")
      ? rawUrl
      : "/";
  const target = new URL(safePath, self.location.origin);
  if (target.origin !== self.location.origin) return;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ("focus" in client) {
          if (client.url === target.href) return client.focus();
          if ("navigate" in client) {
            return client.navigate(target.href).then((c) => (c ? c.focus() : undefined));
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(target.href);
      }
      return undefined;
    }),
  );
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

/**
 * P1 Phase 1.9 (M5) — Kiểm tra chống SSRF cho endpoint Web Push.
 *
 * Chỉ chấp nhận https (cổng 443, không user:pass) và hostname thuộc danh sách
 * dịch vụ push chính thức:
 * - fcm.googleapis.com
 * - *.push.apple.com
 * - updates.push.services.mozilla.com
 * - *.notify.windows.com
 *
 * Kiểm tra LÚC LƯU và LẦN NỮA LÚC GỬI.
 * Khóa kép cho test e2e cục bộ: CHỈ nới cho 127.0.0.1 / localhost khi
 * PUSH_ALLOW_LOCAL_FOR_TESTS=1 VÀ AUTH_FAKE=1 VÀ VERCEL_ENV !== "production".
 */

const MAX_ENDPOINT_LEN = 2048;

const EXACT_ALLOWED_HOSTS = new Set([
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
]);

const SUFFIX_ALLOWED_HOSTS = [".push.apple.com", ".notify.windows.com"] as const;

const SAFE_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export type PushEndpointCheckResult =
  | { ok: true; url: string; hostname: string }
  | { ok: false; code: "invalid_endpoint" | "endpoint_not_allowed" };

export function isLocalPushAllowedForTests(env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    env.PUSH_ALLOW_LOCAL_FOR_TESTS === "1" &&
    env.AUTH_FAKE === "1" &&
    env.VERCEL_ENV !== "production"
  );
}

function isAllowedOfficialHost(hostname: string): boolean {
  if (!hostname || hostname.length > 253) return false;
  if (EXACT_ALLOWED_HOSTS.has(hostname)) return true;

  for (const suffix of SUFFIX_ALLOWED_HOSTS) {
    if (hostname.endsWith(suffix) && hostname.length > suffix.length) {
      const sub = hostname.slice(0, hostname.length - suffix.length);
      const labels = sub.split(".");
      if (labels.length > 0 && labels.every((l) => SAFE_LABEL_RE.test(l))) {
        return true;
      }
    }
  }
  return false;
}

export function validatePushEndpoint(
  rawUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): PushEndpointCheckResult {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_ENDPOINT_LEN) {
    return { ok: false, code: "invalid_endpoint" };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, code: "invalid_endpoint" };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, code: "endpoint_not_allowed" };
  }

  const hostLower = parsed.hostname.toLowerCase();

  // Khóa kép test cục bộ: CHỈ cho phép 127.0.0.1 / localhost khi đủ cả 2 cờ và ngoài production
  if (isLocalPushAllowedForTests(env)) {
    if (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (hostLower === "127.0.0.1" || hostLower === "localhost")
    ) {
      return { ok: true, url: parsed.toString(), hostname: hostLower };
    }
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, code: "endpoint_not_allowed" };
  }

  if (parsed.port && parsed.port !== "443") {
    return { ok: false, code: "endpoint_not_allowed" };
  }

  // Từ chối trailing dot để tránh lách so khớp chuỗi
  if (hostLower.endsWith(".")) {
    return { ok: false, code: "endpoint_not_allowed" };
  }

  if (!isAllowedOfficialHost(hostLower)) {
    return { ok: false, code: "endpoint_not_allowed" };
  }

  return { ok: true, url: parsed.toString(), hostname: hostLower };
}

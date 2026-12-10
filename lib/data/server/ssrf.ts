/**
 * Chống SSRF cho webhook (P1 Phase 1.4 — B4).
 *
 * Luật cứng:
 * - Chỉ `https:`, cổng `443` (hoặc mặc định), không `user:pass` trong URL, không IP literal,
 *   hostname tối đa 253 ký tự.
 * - Phân giải DNS và từ chối mọi địa chỉ nội bộ / dành riêng:
 *   127/8, 10/8, 172.16/12, 192.168/16, 169.254/16, 100.64/10, 0/8, 224/4 (224..255),
 *   ::, ::1, fc00::/7, fe80::/10, ff00::/8, và IPv4-mapped IPv6 của các dải trên.
 * - Gọi cả LÚC LƯU lẫn LẦN NỮA LÚC GỬI (chống DNS rebinding).
 * - Chỉ nới chặn localhost khi ĐỒNG THỜI `WEBHOOK_ALLOW_LOCAL_FOR_TESTS=1` VÀ `AUTH_FAKE=1`
 *   (và không phải `VERCEL_ENV=production`) để chạy máy nhận giả trong kiểm thử E2E.
 */
import dns from "node:dns/promises";
import net from "node:net";

export type SsrfValidationResult =
  | { ok: true; url: URL; isLocalTestTarget: boolean }
  | { ok: false; code: string };

export function isLocalWebhookTestAllowed(): boolean {
  return (
    process.env.WEBHOOK_ALLOW_LOCAL_FOR_TESTS === "1" &&
    process.env.AUTH_FAKE === "1" &&
    process.env.VERCEL_ENV !== "production"
  );
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : -1));
  if (nums.some((n) => n < 0 || n > 255)) return null;
  return [nums[0], nums[1], nums[2], nums[3]];
}

export function isBlockedIpv4(ip: string): boolean {
  const oct = parseIpv4Octets(ip);
  if (!oct) return true;
  const [a, b] = oct;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240/4 reserved
  return false;
}

/** Giải mã địa chỉ IPv4 nằm trong IPv4-mapped IPv6 (`::ffff:127.0.0.1` hoặc `::ffff:7f00:1`). */
function extractMappedIpv4(lowerIpv6: string): string | null {
  if (!lowerIpv6.startsWith("::ffff:")) return null;
  const rest = lowerIpv6.slice(7);
  if (rest.includes(".")) return rest;
  const hexParts = rest.split(":");
  if (hexParts.length === 2 && /^[0-9a-f]{1,4}$/.test(hexParts[0]) && /^[0-9a-f]{1,4}$/.test(hexParts[1])) {
    const hi = Number.parseInt(hexParts[0], 16);
    const lo = Number.parseInt(hexParts[1], 16);
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }
  return null;
}

export function isBlockedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  const version = net.isIP(ip);
  if (version === 4) return isBlockedIpv4(ip);
  if (version !== 6) return true;

  if (ip === "::" || ip === "::1" || ip === "0:0:0:0:0:0:0:0" || ip === "0:0:0:0:0:0:0:1") {
    return true;
  }

  const mapped = extractMappedIpv4(ip);
  if (mapped) return isBlockedIpv4(mapped);

  // IPv6 công khai không bao giờ bắt đầu bằng "::" (dạng IPv4-compatible cũ như ::7f00:1 → chặn).
  if (ip.startsWith("::")) return true;
  // NAT64 (64:ff9b::/96 và 64:ff9b:1::/48) có thể dịch sang IPv4 nội bộ → chặn.
  if (ip.startsWith("64:ff9b:")) return true;

  // Mở rộng nhóm đầu tiên của IPv6 để kiểm fc00::/7, fe80::/10, ff00::/8
  const firstGroup = ip.split(":")[0] || "0";
  const firstWord = Number.parseInt(firstGroup, 16);
  if (!Number.isFinite(firstWord)) return true;
  if ((firstWord & 0xfe00) === 0xfc00) return true; // fc00::/7 (unique local)
  if ((firstWord & 0xffc0) === 0xfe80) return true; // fe80::/10 (link-local)
  if ((firstWord & 0xff00) === 0xff00) return true; // ff00::/8 (multicast)
  return false;
}

export async function validateWebhookUrl(
  rawUrl: string,
  opts?: {
    lookup?: (hostname: string) => Promise<Array<{ address: string }>>;
  },
): Promise<SsrfValidationResult> {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    return { ok: false, code: "webhook_url_invalid" };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, code: "webhook_url_invalid" };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, code: "webhook_url_credentials_forbidden" };
  }

  const hostname = parsed.hostname.toLowerCase();
  const bareHost = hostname.replace(/^\[|\]$/g, "");
  if (!bareHost || bareHost.length > 253) {
    return { ok: false, code: "webhook_url_invalid" };
  }

  // Nới chặn localhost CHỈ KHI đặt cả WEBHOOK_ALLOW_LOCAL_FOR_TESTS=1 VÀ AUTH_FAKE=1 (ngoài production)
  if (
    isLocalWebhookTestAllowed() &&
    (bareHost === "127.0.0.1" || bareHost === "localhost") &&
    (parsed.protocol === "http:" || parsed.protocol === "https:")
  ) {
    return { ok: true, url: parsed, isLocalTestTarget: true };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, code: "webhook_url_https_required" };
  }

  if (parsed.port !== "" && parsed.port !== "443") {
    return { ok: false, code: "webhook_url_port_forbidden" };
  }

  // Từ chối IP literal (IPv4 lẫn IPv6)
  if (net.isIP(bareHost) !== 0) {
    return { ok: false, code: "webhook_url_ip_literal_forbidden" };
  }

  if (bareHost === "localhost" || bareHost.endsWith(".localhost") || bareHost.endsWith(".local")) {
    return { ok: false, code: "webhook_url_private_ip_blocked" };
  }

  // Phân giải DNS và chặn mọi địa chỉ nội bộ / dành riêng
  const lookupFn =
    opts?.lookup ??
    (async (h: string) => {
      const addrs = await dns.lookup(h, { all: true });
      return addrs;
    });

  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookupFn(bareHost);
  } catch {
    return { ok: false, code: "webhook_url_dns_failed" };
  }

  if (!addresses || addresses.length === 0) {
    return { ok: false, code: "webhook_url_dns_failed" };
  }

  for (const entry of addresses) {
    if (isBlockedIp(entry.address)) {
      return { ok: false, code: "webhook_url_private_ip_blocked" };
    }
  }

  return { ok: true, url: parsed, isLocalTestTarget: false };
}

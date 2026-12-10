/**
 * POST HTTPS có GHIM IP (chống DNS rebinding cho webhook — P1.4 B4).
 *
 * `fetch` tự phân giải DNS lần nữa sau khi ta đã kiểm IP, nên kẻ tấn công điều khiển DNS có thể
 * trả IP công khai lúc kiểm rồi IP nội bộ (169.254.169.254, 10.x…) lúc kết nối.
 * Ở đây `lookup` của chính socket kiểm TỪNG địa chỉ trước khi kết nối: IP bị chặn thì kết nối
 * thất bại. Không theo chuyển hướng; đọc tối đa `maxBytes` phản hồi; có timeout.
 */
import dns from "node:dns";
import https from "node:https";
import type { LookupFunction } from "node:net";

import { isBlockedIp } from "./ssrf";

export class PinnedRequestError extends Error {
  constructor(public readonly kind: "ssrf_blocked" | "timeout" | "network") {
    super(kind);
    this.name = "PinnedRequestError";
  }
}

/** lookup an toàn: mọi địa chỉ phân giải ra đều phải là IP công khai. */
export const safeLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { all: true, family: options.family ?? 0 }, (err, addresses) => {
    if (err) return callback(err, "", 4);
    const list = Array.isArray(addresses) ? addresses : [];
    if (list.length === 0 || list.some((a) => isBlockedIp(a.address))) {
      const blocked = new PinnedRequestError("ssrf_blocked") as NodeJS.ErrnoException;
      blocked.code = "ESSRFBLOCKED";
      return callback(blocked, "", 4);
    }
    if ((options as { all?: boolean }).all) {
      return (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, list);
    }
    return callback(null, list[0].address, list[0].family);
  });
};

export function pinnedHttpsPost(opts: {
  url: URL;
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
  maxBytes: number;
}): Promise<{ status: number }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      fn();
    };
    const req = https.request(
      {
        protocol: "https:",
        hostname: opts.url.hostname,
        port: 443,
        path: `${opts.url.pathname}${opts.url.search}`,
        method: "POST",
        headers: { ...opts.headers, "Content-Length": Buffer.byteLength(opts.body).toString() },
        lookup: safeLookup,
        agent: false,
        timeout: opts.timeoutMs,
      },
      (res) => {
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total >= opts.maxBytes) res.destroy();
        });
        const done = () => finish(() => resolve({ status: res.statusCode ?? 0 }));
        res.on("end", done);
        res.on("close", done);
        res.on("error", done);
      },
    );
    const timer = setTimeout(() => {
      req.destroy(new PinnedRequestError("timeout"));
    }, opts.timeoutMs);
    req.on("timeout", () => req.destroy(new PinnedRequestError("timeout")));
    req.on("error", (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      const kind =
        err instanceof PinnedRequestError
          ? err.kind
          : err.code === "ESSRFBLOCKED"
            ? "ssrf_blocked"
            : "network";
      finish(() => reject(new PinnedRequestError(kind)));
    });
    req.on("close", () => clearTimeout(timer));
    req.end(opts.body);
  });
}

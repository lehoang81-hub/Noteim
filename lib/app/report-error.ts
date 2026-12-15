/*
 * Báo lỗi phía trình duyệt về máy chủ (việc 3, 14/12).
 *
 * Trước đây lỗi trên máy người dùng (vd. tab Tổng quan "couldn't load" ngày
 * 14/12) không ai thấy được: route POST /api/errors đã có từ P0 nhưng không có
 * code client nào gọi tới. Module này gửi lỗi về máy chủ bằng
 * navigator.sendBeacon (hoặc fetch keepalive khi beacon không dùng được) —
 * fire-and-forget, không chặn vẽ trang, không bao giờ ném lỗi thêm.
 *
 * Giới hạn an toàn (khớp khuôn /api/errors và P0.4):
 * - Mỗi phiên (mỗi lần tải app) tối đa 10 lỗi; lỗi trùng code+message chỉ gửi
 *   một lần. Máy chủ còn chặn riêng 30 lỗi/giờ mỗi người/IP.
 * - KHÔNG gửi nội dung buổi ghi, lời chép, tên người, email hay URL có chữ ký:
 *   route chỉ là pathname (không query string; mã mời /join và mã chia sẻ /p
 *   được che bằng safeRoute); message cắt còn
 *   300 ký tự; stack chỉ giữ tên tệp:dòng:cột của máy chủ gốc (bỏ origin và
 *   query string của tệp).
 */

const MAX_ERRORS_PER_SESSION = 10;
const MAX_MESSAGE_CHARS = 300;
const MAX_ROUTE_CHARS = 200;
/** Trần meta máy chủ chấp nhận (JSON.stringify ≤ 2000 ký tự) — để dư một phần cho code/message/route. */
const MAX_META_JSON_CHARS = 1800;
const ENDPOINT = "/api/errors";

const sentKeys = new Set<string>();
let sentCount = 0;

/**
 * Đường dẫn gửi về máy chủ: che phần BÍ MẬT nằm ngay trong đường dẫn — mã mời
 * `/join/<mã>` và mã chia sẻ công khai `/p/<mã>` là chìa khóa mở quyền, không
 * được lưu vào bảng lỗi (admin/nhật ký đọc được). Phần còn lại giữ nguyên để
 * nhóm lỗi theo màn hình.
 */
export function safeRoute(pathname: string): string {
  return pathname
    .replace(/^\/join\/[^/]+/, "/join/:token")
    .replace(/^\/p\/[^/]+/, "/p/:id")
    .slice(0, MAX_ROUTE_CHARS);
}

/** Rút gọn thông báo lỗi: lấy message nếu có, cắt còn 300 ký tự. */
function briefMessage(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const m = (error as { message?: unknown }).message;
    if (typeof m === "string" && m.trim()) return m;
  }
  return "";
}

/** Gom "tên tệp:dòng:cột" từ stack, bỏ origin và query string — không gửi URL có chữ ký. */
export function briefStack(error: unknown, maxChars = 400): string {
  if (!error || typeof error !== "object") return "";
  const stack = (error as { stack?: unknown }).stack;
  if (typeof stack !== "string" || !stack) return "";
  const files: string[] = [];
  for (const line of stack.split("\n")) {
    const m = line.match(/https?:\/\/[^?\s)\]]+/);
    if (!m) continue;
    // Bỏ origin (tên miền có thể lộ môi trường nội bộ) — giữ path + dòng:cột
    const loc = m[0].replace(/^https?:\/\/[^/]+/, "").split("?")[0];
    if (loc && !files.includes(loc)) files.push(loc);
  }
  return files.join("; ").slice(0, maxChars);
}

export interface ReportAppErrorInput {
  /** Mã ngắn để /admin nhóm lỗi: "chunk_load", "render", "window_error", "unhandled_rejection". */
  code: string;
  /** Lỗi gốc (Error, string, reason của promise…). */
  error?: unknown;
  /** Thông báo thay thế khi không có error object. */
  message?: string;
  /** Dữ liệu bổ sung nhỏ, an toàn (không có nội dung buổi, không PII). */
  meta?: Record<string, unknown>;
}

/**
 * Gửi một lỗi về /api/errors. Không đồng bộ, không chặn, không ném lỗi:
 * mọi trục trặc (beacon không dùng được, fetch hỏng) đều bị nuốt sạch.
 */
export function reportAppError(input: ReportAppErrorInput): void {
  if (typeof window === "undefined") return;
  if (sentCount >= MAX_ERRORS_PER_SESSION) return;
  try {
    const message = (input.message ?? briefMessage(input.error)).slice(0, MAX_MESSAGE_CHARS).trim();
    if (!message) return;
    const key = `${input.code}|${message}`;
    if (sentKeys.has(key)) return;

    const meta: Record<string, unknown> = { ...input.meta };
    const stack = briefStack(input.error);
    if (stack && JSON.stringify({ ...meta, stack }).length <= MAX_META_JSON_CHARS) {
      meta.stack = stack;
    }
    const payload = JSON.stringify({
      code: input.code.slice(0, 80),
      message,
      route: safeRoute(window.location.pathname),
      meta,
    });

    sentKeys.add(key);
    sentCount += 1;
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function" && navigator.sendBeacon(ENDPOINT, payload)) {
      return;
    }
    void fetch(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: payload,
      keepalive: true,
    }).catch(() => {
      // Không gửi được thì bỏ qua — không được làm hỏng trang của người dùng
    });
  } catch {
    // Báo lỗi tuyệt đối không được ném lỗi thêm
  }
}

/**
 * Lỗi tải mảnh mã sau khi triển khai bản mới (fix 14/12): app mở từ trước lần
 * triển khai, chuyển sang tab chưa tải (vd. Tổng quan) thì xin mảnh JS của bản
 * cũ — Vercel gói Hobby không giữ tệp của bản cũ nên tải hỏng, trang hiện
 * "This page couldn't load". Gặp lỗi này thì tải lại trang MỘT lần để lấy bản mới.
 */

const GUARD_KEY = "noteim.chunkReloadAt";
/** Không tự tải lại quá một lần trong khoảng này — tránh vòng lặp tải lại. */
const GUARD_MS = 60_000;

export function isChunkLoadError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { name?: unknown; message?: unknown };
  if (e.name === "ChunkLoadError") return true;
  const msg = typeof e.message === "string" ? e.message : "";
  return /Loading (CSS )?chunk [\w-]+ failed|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Failed to load chunk/i.test(
    msg,
  );
}

/** Còn được tự tải lại không (chưa tự tải lại trong GUARD_MS). Chỉ đọc, không ghi mốc. */
export function canAutoReload(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return Date.now() - Number(window.sessionStorage.getItem(GUARD_KEY) ?? "0") >= GUARD_MS;
  } catch {
    return true;
  }
}

/** Tải lại trang nếu chưa tự tải lại trong GUARD_MS; trả true khi đã tải lại. */
export function reloadOnceForChunkError(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const last = Number(window.sessionStorage.getItem(GUARD_KEY) ?? "0");
    if (Date.now() - last < GUARD_MS) return false;
    window.sessionStorage.setItem(GUARD_KEY, String(Date.now()));
  } catch {
    // sessionStorage bị chặn: vẫn tải lại (không lưu được mốc thì chịu rủi ro lặp nhỏ)
  }
  window.location.reload();
  return true;
}

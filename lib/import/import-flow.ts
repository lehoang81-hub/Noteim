/**
 * P-IMP — dấu vết và kiểm định dạng cho luồng NHẬP FILE THẬT.
 *
 * - `markImportFlow`/`isImportFlow`: ghi nhớ buổi nào được tạo từ màn Nhập
 *   file (localStorage, giữ tối đa 20 id gần nhất) để màn processing hiện
 *   bộ nhãn bước của luồng nhập ("Đã nhận file → Đã tải lên → Đang chép lời")
 *   thay vì nhãn của luồng ghi âm, kể cả khi tải lại trang.
 * - `importMimeFor`: quyết định mime gửi lên máy chủ cho file nhập — dùng
 *   ĐÚNG bảng chuẩn hóa của máy chủ (lib/data/server/audio-mimes.ts, thuần
 *   không đụng server) để file được máy chủ chấp nhận ngay từ đầu; trả null
 *   khi định dạng không nằm trong danh sách (máy chủ sẽ trả 400 như nhau).
 */

import { normalizeAudioMime } from "@/lib/data/server/audio-mimes";

const KEY = "noteim-import-flow";
const MAX_IDS = 20;

function readIds(): string[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function writeIds(ids: string[]): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(ids.slice(-MAX_IDS)));
  } catch {
    // localStorage đầy/bị chặn: màn processing chỉ mất nhãn bước, không hỏng luồng
  }
}

/** Ghi nhận buổi tạo từ màn Nhập file (gọi ngay trước khi chuyển sang màn processing). */
export function markImportFlow(sessionId: string): void {
  const ids = readIds().filter((id) => id !== sessionId);
  ids.push(sessionId);
  writeIds(ids);
}

/** Buổi này có phải từ màn Nhập file không (màn processing dùng chọn bộ nhãn bước). */
export function isImportFlow(sessionId: string): boolean {
  return readIds().includes(sessionId);
}

/** Đuôi file → mime chuẩn của máy chủ cho file nhập; file không khai báo
 * type (một số trình duyệt/Android) suy từ đuôi. Trả null nếu không thuộc
 * danh sách cho phép — chặn sớm ngay tại màn nhập, đúng kết luận của máy chủ. */
const EXT_MIME: Record<string, string> = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  aac: "audio/aac",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/opus",
  flac: "audio/flac",
  webm: "audio/webm",
  mp4: "video/mp4",
  mov: "video/quicktime",
  m4v: "video/mp4",
};

export function importMimeFor(file: { name: string; type: string }): string | null {
  const declared = file.type?.split(";")[0]?.trim().toLowerCase() ?? "";
  const mime = declared || EXT_MIME[file.name.split(".").pop()?.toLowerCase() ?? ""];
  if (!mime) return null;
  return normalizeAudioMime(mime);
}

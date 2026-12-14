/**
 * Danh sách loại file băng ghi/nhập cho phép — thuần, không đụng DB/AWS để
 * unit test chạy trực tiếp bằng node --test (P-IMP).
 *
 * Nguồn quy định:
 * - C1-04 yêu cầu 4: băng máy ghi chỉ nhận audio/mp4, audio/webm.
 * - P-IMP: file nhập từ máy nhận m4a/mp3/wav/aac/ogg/opus/flac/webm/mp4/mov —
 *   mp4/mov là hộp video nhưng Soniox vẫn chép được phần tiếng; tài liệu và
 *   định dạng lạ (3gp…) vẫn bị chặn với thông báo rõ.
 */

export const AUDIO_MIME_TYPES = [
  "audio/mp4",
  "audio/webm",
  "audio/ogg",
  "audio/mpeg",
  "audio/wav",
  "audio/aac",
  "audio/opus",
  "audio/flac",
  "video/mp4",
  "video/webm",
  "video/quicktime",
] as const;
export type AudioMime = (typeof AUDIO_MIME_TYPES)[number];

const MIME_TO_EXT: Record<AudioMime, string> = {
  "audio/mp4": "mp4",
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/aac": "aac",
  "audio/opus": "opus",
  "audio/flac": "flac",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

/** Tên loại file hay gặp của file nhập mà trình duyệt đặt khác danh sách
 * trên: quy về một loại chuẩn để khóa đúng đuôi và PUT đúng Content-Type. */
const MIME_ALIASES: Record<string, AudioMime> = {
  "audio/x-m4a": "audio/mp4",
  "audio/mp3": "audio/mpeg",
  "audio/x-wav": "audio/wav",
  "audio/wave": "audio/wav",
  "audio/x-aac": "audio/aac",
  "audio/x-flac": "audio/flac",
  "video/x-m4v": "video/mp4",
};

/** MediaRecorder in ra "audio/mp4;codecs=..." hay "audio/webm;codecs=opus":
 * chỉ nhận phần trước dấu chấm phẩy. */
export function normalizeAudioMime(mime: string): AudioMime | null {
  const base = mime.split(";")[0]?.trim().toLowerCase() ?? "";
  if ((AUDIO_MIME_TYPES as readonly string[]).includes(base)) return base as AudioMime;
  return MIME_ALIASES[base] ?? null;
}

export function extOfAudioMime(mime: AudioMime): string {
  return MIME_TO_EXT[mime];
}

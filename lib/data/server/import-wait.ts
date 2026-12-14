/**
 * P-IMP — trạng thái "chờ âm thanh" của buổi nhập file (kind: "import").
 *
 * Buổi nhập file tạo ra ở trạng thái chờ: người dùng chưa tải file lên máy
 * chủ. Máy chủ KHÔNG được sinh nội dung mẫu cho buổi này (xóa luồng mockup
 * finalizeProcessing) — chỉ khi /api/audio/complete nhận băng thành công thì
 * luồng ASR thật mới chạy (giống buổi ghi thật).
 *
 * Phân biệt với buổi ghi thử (kind: "recording", upload lỗi → giữ luồng
 * mockup cũ): buổi nhập có `trial_recording = false` và không có khóa băng
 * `u/…` trên kho. Hàm thuần (không đụng DB) để unit test trực tiếp.
 *
 * Hạn chờ: quá hạn chờ mà vẫn chưa có băng thì buổi chuyển "failed" với mã
 * `import_audio_missing` — giao diện dịch thành "chưa nhận được file, hãy tải
 * lại từ máy hoặc nhập lại". Băng nếu vẫn còn trên máy người dùng (IndexedDB
 * + danh sách chờ) thì mở lại app sẽ tự tải lên: complete đặt băng rồi đẩy
 * luồng ASR, buổi tự hồi phục khỏi trạng thái failed (initPipeline chạy được
 * vì asr_stage vẫn giữ null).
 */

/** Mã lỗi khi buổi nhập file hết hạn chờ mà chưa có băng tải lên. */
export const IMPORT_AUDIO_MISSING_CODE = "import_audio_missing";

/** Hạn chờ tối đa kể từ lúc tạo buổi nhập file: 24 giờ (đủ cho trường hợp
 * nhập tối hôm đó, mở app hôm sau tải tiếp — upload-manager tự thử lại khi
 * mở app và khi mạng quay lại). */
export const IMPORT_AUDIO_WAIT_MS = 24 * 60 * 60_000;

/** Khóa băng thật trên kho máy chủ — trùng quy ước isAudioObjectKey của
 * lib/data/server/r2.ts (u/{userId}/{sessionId}/original.{ext}). Giữ bản sao
 * thuần để module này không kéo theo aws-sdk/db vào unit test. */
export function hasRealAudioKey(audioPath: string | null | undefined): boolean {
  return typeof audioPath === "string" && audioPath.startsWith("u/");
}

export type ImportWaitRow = {
  status: string;
  audioPath: string | null;
  trialRecording: boolean;
  createdAt: Date;
};

/** Buổi nhập file đang chờ băng tải lên: đang xử lý, chưa có băng thật trên
 * kho, và không phải bản ghi thử (bản ghi thử giữ luồng mockup cũ). */
export function isAwaitingImportAudio(
  row: ImportWaitRow,
  opts: { hasDraft?: boolean } = {},
): boolean {
  // Buổi đã dùng hết bản nháp (draft null — vd bản sao mẫu "Đổi mẫu"/xử lý lại)
  // không phải buổi nhập đang chờ file: không được treo 24h rồi báo failed.
  if (opts.hasDraft === false) return false;
  return row.status === "processing" && !hasRealAudioKey(row.audioPath) && !row.trialRecording;
}

/** Buổi nhập file đã hết hạn chờ mà vẫn chưa có băng — nên chuyển failed. */
export function importAudioWaitExpired(
  row: ImportWaitRow,
  nowMs: number = Date.now(),
  opts: { hasDraft?: boolean } = {},
): boolean {
  return isAwaitingImportAudio(row, opts) && nowMs - row.createdAt.getTime() > IMPORT_AUDIO_WAIT_MS;
}

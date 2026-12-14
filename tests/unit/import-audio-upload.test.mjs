import { describe, it } from "node:test";
import assert from "node:assert/strict";

// P-IMP — nhập file thật: bảng định dạng máy chủ + máy trạng thái chờ âm
// thanh của buổi nhập (hai module thuần, chạy trực tiếp không cần DB).
import {
  AUDIO_MIME_TYPES,
  extOfAudioMime,
  normalizeAudioMime,
} from "../../lib/data/server/audio-mimes.ts";
import {
  IMPORT_AUDIO_MISSING_CODE,
  IMPORT_AUDIO_WAIT_MS,
  importAudioWaitExpired,
  isAwaitingImportAudio,
} from "../../lib/data/server/import-wait.ts";

function row(overrides = {}) {
  return {
    status: "processing",
    audioPath: null,
    trialRecording: false,
    createdAt: new Date(Date.now() - 60_000),
    ...overrides,
  };
}

describe("audio-mimes — bảng định dạng máy chủ cho băng ghi + file nhập (P-IMP)", () => {
  it("nhận băng máy ghi như cũ (audio/mp4, audio/webm) kèm codecs param", () => {
    assert.equal(normalizeAudioMime("audio/mp4;codecs=mp4a.40.2"), "audio/mp4");
    assert.equal(normalizeAudioMime("audio/webm;codecs=opus"), "audio/webm");
  });

  it("nhận file nhập m4a/mp3/wav/mp4 cho file dài ≥ 100 MB (yêu cầu P-IMP)", () => {
    assert.equal(normalizeAudioMime("audio/mp4"), "audio/mp4"); // .m4a
    assert.equal(normalizeAudioMime("audio/mpeg"), "audio/mpeg"); // .mp3
    assert.equal(normalizeAudioMime("audio/wav"), "audio/wav"); // .wav
    assert.equal(normalizeAudioMime("video/mp4"), "video/mp4"); // .mp4
    assert.equal(normalizeAudioMime("video/quicktime"), "video/quicktime"); // .mov
  });

  it("quy bí danh trình duyệt về một loại chuẩn (x-m4a, mp3, x-wav, m4v)", () => {
    assert.equal(normalizeAudioMime("audio/x-m4a"), "audio/mp4");
    assert.equal(normalizeAudioMime("audio/mp3"), "audio/mpeg");
    assert.equal(normalizeAudioMime("audio/x-wav"), "audio/wav");
    assert.equal(normalizeAudioMime("audio/wave"), "audio/wav");
    assert.equal(normalizeAudioMime("video/x-m4v"), "video/mp4");
  });

  it("nhận aac/ogg/opus/flac/webm và từ chối định dạng lạ (3gp, tài liệu, rỗng)", () => {
    assert.equal(normalizeAudioMime("audio/aac"), "audio/aac");
    assert.equal(normalizeAudioMime("audio/opus"), "audio/opus");
    assert.equal(normalizeAudioMime("audio/flac"), "audio/flac");
    assert.equal(normalizeAudioMime("video/webm"), "video/webm");
    assert.equal(normalizeAudioMime("video/3gpp"), null);
    assert.equal(normalizeAudioMime("text/plain"), null);
    assert.equal(normalizeAudioMime(""), null);
    assert.equal(normalizeAudioMime("audio/"), null);
  });

  it("đuôi đối tượng khớp loại chuẩn (khóa u/…/original.{ext})", () => {
    assert.equal(extOfAudioMime("audio/mp4"), "mp4");
    assert.equal(extOfAudioMime("audio/mpeg"), "mp3");
    assert.equal(extOfAudioMime("video/quicktime"), "mov");
    assert.equal(extOfAudioMime("audio/aac"), "aac");
    // Bí danh đã quy về loại chuẩn trước khi tính đuôi nên bảng không có lỗ
    for (const mime of AUDIO_MIME_TYPES) {
      assert.match(extOfAudioMime(mime), /^[a-z0-9]+$/);
    }
  });
});

describe("import-wait — buổi nhập file chờ âm thanh, không sinh nội dung mẫu (P-IMP)", () => {
  it("buổi nhập (kind:\"import\") đang xử lý, chưa có băng → đang chờ", () => {
    assert.equal(isAwaitingImportAudio(row()), true);
  });

  it("bản ghi thử (kind:\"recording\", upload lỗi) giữ luồng mockup cũ → KHÔNG chờ", () => {
    assert.equal(isAwaitingImportAudio(row({ trialRecording: true })), false);
  });

  it("buổi có băng thật trên kho (khóa u/…) → KHÔNG chờ", () => {
    assert.equal(isAwaitingImportAudio(row({ audioPath: "u/user-1/s-new-1/original.mp4" })), false);
  });

  it("buổi đường dẫn tĩnh (buổi mẫu /audio/…) vẫn tính chờ khi CÒN draft", () => {
    assert.equal(isAwaitingImportAudio(row({ audioPath: "/audio/sample.m4a" })), true);
  });

  it("buổi đã kết thúc một luồng (draft null, ví dụ bản sao mẫu được Đổi mẫu) → KHÔNG chờ", () => {
    assert.equal(isAwaitingImportAudio(row(), { hasDraft: false }), false);
    assert.equal(
      importAudioWaitExpired(row({ createdAt: new Date(Date.now() - IMPORT_AUDIO_WAIT_MS - 1) }), Date.now(), {
        hasDraft: false,
      }),
      false,
    );
  });

  it("buổi đã xong/hỏng → KHÔNG chờ", () => {
    assert.equal(isAwaitingImportAudio(row({ status: "ready" })), false);
    assert.equal(isAwaitingImportAudio(row({ status: "failed" })), false);
  });

  it("trong hạn chờ 24h → chưa hết hạn; quá hạn 1ms → hết hạn", () => {
    const fresh = row({ createdAt: new Date(Date.now() - IMPORT_AUDIO_WAIT_MS + 60_000) });
    assert.equal(importAudioWaitExpired(fresh), false);
    const just = row({ createdAt: new Date(Date.now() - IMPORT_AUDIO_WAIT_MS) });
    assert.equal(importAudioWaitExpired(just), false);
    const overdue = row({ createdAt: new Date(Date.now() - IMPORT_AUDIO_WAIT_MS - 1) });
    assert.equal(importAudioWaitExpired(overdue), true);
  });

  it("buổi hết hạn nhưng đã có băng (tải lên muộn) → KHÔNG báo thiếu file", () => {
    const late = row({
      audioPath: "u/user-1/s-new-1/original.mp4",
      createdAt: new Date(Date.now() - IMPORT_AUDIO_WAIT_MS - 86_400_000),
    });
    assert.equal(importAudioWaitExpired(late), false);
  });

  it("mã lỗi dễ đọc cho giao diện dịch", () => {
    assert.equal(IMPORT_AUDIO_MISSING_CODE, "import_audio_missing");
  });
});

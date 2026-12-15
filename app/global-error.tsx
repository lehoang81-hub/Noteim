"use client";

/*
 * Lỗi ở bố cục gốc (fix 14/12): không có nhà cung cấp ngôn ngữ ở tầng này nên
 * chữ đặt sẵn ba thứ tiếng, chọn theo ngôn ngữ trình duyệt. Lỗi tải mảnh mã
 * sau khi triển khai bản mới thì tự tải lại trang một lần.
 */
import { useEffect } from "react";

import { isChunkLoadError, reloadOnceForChunkError } from "@/lib/app/chunk-reload";
import { reportAppError } from "@/lib/app/report-error";

const TEXT = {
  vi: { title: "Chưa mở được trang", body: "Tải lại để thử lần nữa. Bản ghi âm của bạn vẫn an toàn.", reload: "Tải lại" },
  en: { title: "This page couldn't open", body: "Reload to try again. Your recordings are safe.", reload: "Reload" },
  ko: { title: "페이지를 열지 못했습니다", body: "다시 불러와 주세요. 녹음은 안전합니다.", reload: "다시 불러오기" },
} as const;

function pick(): (typeof TEXT)[keyof typeof TEXT] {
  if (typeof navigator === "undefined") return TEXT.vi;
  const lang = (navigator.language || "vi").slice(0, 2);
  return lang === "en" ? TEXT.en : lang === "ko" ? TEXT.ko : TEXT.vi;
}

export default function GlobalError({ error }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    // Việc 3 (14/12): báo lỗi về /api/errors — gửi TRƯỚC khi tải lại (beacon
    // cần gửi kịp trong lần unload này); code "chunk_load" để /admin nhóm riêng
    if (isChunkLoadError(error)) {
      reportAppError({ code: "chunk_load", error });
      reloadOnceForChunkError();
      return;
    }
    reportAppError({ code: "render", error });
  }, [error]);
  const tx = pick();
  return (
    <html lang="vi">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: 0, padding: "48px 24px", color: "#1f2333" }}>
        <h1 style={{ fontSize: 22, margin: "0 0 8px" }}>{tx.title}</h1>
        <p style={{ fontSize: 16, margin: "0 0 20px" }}>{tx.body}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          style={{ fontSize: 16, padding: "10px 18px", borderRadius: 10, border: 0, background: "#e8336b", color: "#fff" }}
        >
          {tx.reload}
        </button>
      </body>
    </html>
  );
}

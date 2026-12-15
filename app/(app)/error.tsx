"use client";

/*
 * Ranh giới lỗi của các trang trong app (fix 14/12). Trước đây không có, lỗi
 * hiện trang mặc định tiếng Anh của Next ("This page couldn't load").
 * - Lỗi tải mảnh mã sau khi triển khai bản mới: tự tải lại trang một lần.
 * - Lỗi khác: báo bằng ngôn ngữ của app, nút Thử lại và Về Thư viện.
 */
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { canAutoReload, isChunkLoadError, reloadOnceForChunkError } from "@/lib/app/chunk-reload";
import { reportAppError } from "@/lib/app/report-error";

export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  const t = useTranslations("appError");
  // Quyết một lần lúc dựng: lỗi mảnh mã và còn được tự tải lại → hiện "Đang cập nhật"
  const [reloading] = useState(() => isChunkLoadError(error) && canAutoReload());

  useEffect(() => {
    if (reloading) {
      // Việc 3 (14/12): gửi lỗi về máy chủ TRƯỚC khi tải lại (beacon cần gửi
      // kịp trong lần unload này) — code "chunk_load" để /admin nhóm riêng
      reportAppError({ code: "chunk_load", error });
      reloadOnceForChunkError();
      return;
    }
    // Việc 3: báo lỗi render về /api/errors để /admin thấy lỗi trên máy người dùng
    reportAppError({ code: "render", error });
    console.error("[app-error]", error instanceof Error ? `${error.name}: ${error.message}` : error);
  }, [error, reloading]);

  if (reloading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center px-6 text-body text-ink-2" data-testid="app-error-reloading">
        {t("updating")}
      </div>
    );
  }

  return (
    <div className="flex min-h-[50vh] flex-col items-start justify-center gap-3 px-6" data-testid="app-error">
      <h1 className="text-h2 text-ink">{t("title")}</h1>
      <p className="text-body text-ink-2">{t("body")}</p>
      <div className="mt-2 flex gap-3">
        <Button variant="primary" onClick={() => window.location.reload()}>
          {t("reload")}
        </Button>
        <Button onClick={() => retry()}>{t("retry")}</Button>
      </div>
    </div>
  );
}

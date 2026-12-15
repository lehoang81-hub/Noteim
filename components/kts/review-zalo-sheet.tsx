"use client";

/**
 * P3-02 — Sheet xem trước và gửi thư tóm tắt khách hàng qua Zalo (văn bản thuần).
 * Dùng `formatNeedsZaloLetter` (KHÔNG chứa audio, bản chép, câu trích evidence,
 * khối mâu thuẫn hay vai trò quyết/góp ý của từng thành viên).
 */
import { Copy, Send } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { recordNeedsZaloShare } from "@/lib/kts/review-client";
import { formatNeedsZaloLetter } from "@/lib/outputs/needs-share";
import type { NeedsProfileOutputData } from "@/lib/outputs/types";

export function ReviewZaloSheet({
  open,
  onOpenChange,
  sessionId,
  outputId,
  data,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionId: string;
  outputId: string;
  data: NeedsProfileOutputData;
}) {
  const t = useTranslations("kts");
  const toast = useToast();
  const letterText = formatNeedsZaloLetter(data);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(letterText);
      recordNeedsZaloShare(sessionId, outputId, "clipboard");
      toast.show({ tone: "success", message: t("zaloCopiedToast") });
    } catch {
      toast.show({ tone: "error", message: t("zaloCopyFailed") });
    }
  }

  async function handleShare() {
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: t("zaloSheetTitle"),
          text: letterText,
        });
        recordNeedsZaloShare(sessionId, outputId, "web_share");
        toast.show({ tone: "success", message: t("zaloSharedToast") });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
      }
    }
    await handleCopy();
  }

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={t("zaloSheetTitle")}
      description={t("zaloSheetDesc")}
      size="auto"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" data-testid="kts-zalo-copy-btn" onClick={() => void handleCopy()}>
            <Copy aria-hidden={true} className="size-4" strokeWidth={1.75} />
            {t("zaloCopyBtn")}
          </Button>
          <Button variant="primary" data-testid="kts-zalo-share-btn" onClick={() => void handleShare()}>
            <Send aria-hidden={true} className="size-4" strokeWidth={1.75} />
            {t("zaloShareBtn")}
          </Button>
        </div>
      }
    >
      <pre
        data-testid="kts-zalo-preview"
        className="whitespace-pre-wrap break-words rounded-block border border-line bg-surface-2 p-3 font-sans text-small text-ink"
      >
        {letterText}
      </pre>
    </Sheet>
  );
}

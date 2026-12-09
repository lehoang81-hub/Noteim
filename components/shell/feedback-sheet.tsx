"use client";

import { Send } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/cn";

/*
 * Bảng gửi góp ý trong ứng dụng (P0 Phase 0.4).
 * Gọi POST /api/feedback và lưu vào bảng noteim.feedback.
 */

type Category = "bug" | "feature" | "general";

export function FeedbackSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("feedback");
  const locale = useLocale();
  const pathname = usePathname();
  const toast = useToast();
  const [category, setCategory] = useState<Category>("general");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function submit() {
    const trimmed = message.trim();
    if (trimmed.length < 3) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category,
          message: trimmed,
          page_path: pathname,
          locale: locale === "en" || locale === "ko" ? locale : "vi",
        }),
      });
      if (!res.ok) throw new Error("feedback_failed");
      setMessage("");
      setCategory("general");
      onOpenChange(false);
      toast.show({ tone: "success", message: t("sent") });
    } catch {
      toast.show({ tone: "error", message: t("error") });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={t("title")} description={t("subtitle")} size="auto">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        className="flex flex-col gap-4"
      >
        <div role="radiogroup" aria-label={t("categoryLabel")} className="flex flex-wrap gap-2">
          {(["bug", "feature", "general"] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              role="radio"
              aria-checked={category === cat}
              onClick={() => setCategory(cat)}
              className={cn(
                "h-11 rounded-control border px-3 text-small font-medium transition-colors ease-noteim duration-(--t-quick)",
                category === cat ? "border-sen bg-sen/10 text-ink" : "border-line bg-surface text-ink-2 hover:bg-surface-2",
              )}
            >
              {t(`cat.${cat}`)}
            </button>
          ))}
        </div>

        <label className="block">
          <span className="block text-small font-medium text-ink">{t("messageLabel")}</span>
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={4}
            maxLength={2000}
            required
            placeholder={t("placeholder")}
            className="mt-1.5 w-full rounded-control border border-line bg-surface px-3 py-2.5 text-body text-ink placeholder:text-ink-3 focus:border-dien focus:outline-none"
          />
        </label>

        <Button
          type="submit"
          variant="primary"
          icon={Send}
          loading={submitting}
          disabled={submitting || message.trim().length < 3}
          block
        >
          {t("send")}
        </Button>
      </form>
    </Sheet>
  );
}

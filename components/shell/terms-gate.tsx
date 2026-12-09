"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { ShieldCheck } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { data, useData, type Lang } from "@/lib/data";

/*
 * Cổng đồng ý Điều khoản & Chính sách quyền riêng tư (P0-02).
 *
 * Hiện ở lần đăng nhập đầu hoặc khi phiên bản điều khoản/riêng tư đổi.
 * Chặn vào app cho đến khi người dùng tick xác nhận và bấm "Tôi đồng ý":
 * không thể đóng bằng bấm ra ngoài hay phím Escape.
 */
export function TermsGate() {
  const t = useTranslations("termsGate");
  const locale = useLocale();
  const status = useData(() => data.account.termsStatus(), []);
  const [checked, setChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(false);

  const open = Boolean(status.data && !status.data.accepted);
  if (!open || !status.data) return null;

  async function handleAccept() {
    if (!checked || submitting) return;
    setSubmitting(true);
    setError(false);
    try {
      await data.account.acceptTerms((locale === "en" || locale === "ko" ? locale : "vi") as Lang);
      status.reload();
    } catch {
      setError(true);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog.Root open={open}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[70] bg-ink/50 backdrop-blur-[2px]" />
        <Dialog.Content
          onEscapeKeyDown={(e) => e.preventDefault()}
          onPointerDownOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          className="fixed left-1/2 top-1/2 z-[71] w-[calc(100%-32px)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-block border border-line bg-surface p-6 text-ink shadow-float focus-visible:outline-none"
        >
          <div className="flex items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-pill bg-dien-tint text-dien">
              <ShieldCheck aria-hidden={true} className="size-5" strokeWidth={1.75} />
            </span>
            <Dialog.Title className="font-display text-h2 font-semibold text-ink">
              {t("title")}
            </Dialog.Title>
          </div>

          <Dialog.Description className="mt-3 text-body text-ink-2">
            {t("lead")}
          </Dialog.Description>

          <ul className="mt-4 flex flex-col gap-2 rounded-control bg-surface-2 p-3.5 text-small text-ink-2">
            <li>{t("point1")}</li>
            <li>{t("point2")}</li>
            <li>{t("point3")}</li>
          </ul>

          <p className="mt-3 text-caption text-ink-3">
            {t("versionNote", {
              terms: status.data.terms_version,
              privacy: status.data.privacy_version,
            })}
          </p>
          <p className="mt-1.5 flex flex-wrap gap-3 text-caption">
            <a href="/terms" target="_blank" rel="noreferrer" className="text-dien underline underline-offset-2">
              {t("readTerms")}
            </a>
            <a href="/privacy" target="_blank" rel="noreferrer" className="text-dien underline underline-offset-2">
              {t("readPrivacy")}
            </a>
          </p>

          <label className="mt-4 flex cursor-pointer items-start gap-3 text-small text-ink">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
              className="mt-0.5 size-5 shrink-0 accent-sen"
            />
            <span>{t("checkbox")}</span>
          </label>

          {error ? (
            <p role="alert" className="mt-3 text-small text-tag-risk">
              {t("saveError")}
            </p>
          ) : null}

          <div className="mt-5">
            <Button
              variant="primary"
              block
              disabled={!checked}
              loading={submitting}
              onClick={() => void handleAccept()}
            >
              {t("acceptButton")}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

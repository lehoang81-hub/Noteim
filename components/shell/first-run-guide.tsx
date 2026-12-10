"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { ArrowRight, Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { data, useData, useIsRemoteSession } from "@/lib/data";

/*
 * Hướng dẫn lần đầu 3 bước (P1 Phase 1.8 — M10):
 * - Chỉ tự hiện sau khi người dùng ĐÃ đồng ý điều khoản, chưa từng xem (`intro_completed_at === null`)
 *   và chưa có buổi nào (`session_count === 0`). Người dùng cũ (>= 1 buổi) không bị làm phiền.
 * - Có nút "Bỏ qua" ở mọi bước; lưu trạng thái trên máy chủ qua POST /api/data/me/intro.
 * - Mở lại được bất cứ lúc nào từ Cài đặt thông qua sự kiện `noteim:open-first-run-guide`.
 * - Hình minh họa hoàn toàn bằng SVG/CSS nội bộ, không tải ảnh ngoài.
 */

export const OPEN_FIRST_RUN_GUIDE_EVENT = "noteim:open-first-run-guide";

export function dispatchOpenFirstRunGuide() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OPEN_FIRST_RUN_GUIDE_EVENT));
  }
}

function StepIllustration({ step }: { step: 0 | 1 | 2 }) {
  if (step === 0) {
    return (
      <svg
        viewBox="0 0 180 96"
        aria-hidden="true"
        className="mx-auto h-24 w-44 text-sen"
      >
        <rect x="16" y="14" width="60" height="68" rx="14" fill="currentColor" fillOpacity="0.12" />
        <rect x="38" y="28" width="16" height="28" rx="8" fill="currentColor" />
        <path d="M32 48a14 14 0 0 0 28 0" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        <line x1="46" y1="62" x2="46" y2="70" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        <rect x="98" y="20" width="66" height="56" rx="12" fill="currentColor" fillOpacity="0.08" stroke="currentColor" strokeWidth="2" strokeDasharray="4 4" />
        <path d="M131 58V38m0 0-8 8m8-8 8 8" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (step === 1) {
    return (
      <svg
        viewBox="0 0 180 96"
        aria-hidden="true"
        className="mx-auto h-24 w-44 text-sen"
      >
        <rect x="26" y="12" width="128" height="72" rx="14" fill="currentColor" fillOpacity="0.1" />
        <rect x="42" y="26" width="52" height="8" rx="4" fill="currentColor" />
        <rect x="42" y="42" width="96" height="6" rx="3" fill="currentColor" fillOpacity="0.45" />
        <rect x="42" y="54" width="80" height="6" rx="3" fill="currentColor" fillOpacity="0.45" />
        <rect x="42" y="66" width="64" height="6" rx="3" fill="currentColor" fillOpacity="0.3" />
        <circle cx="132" cy="30" r="8" fill="currentColor" fillOpacity="0.25" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 180 96"
      aria-hidden="true"
      className="mx-auto h-24 w-44 text-sen"
    >
      <rect x="22" y="16" width="76" height="64" rx="12" fill="currentColor" fillOpacity="0.1" />
      <path d="M36 36l4 4 8-8" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="54" y="34" width="32" height="5" rx="2.5" fill="currentColor" fillOpacity="0.55" />
      <path d="M36 56l4 4 8-8" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="54" y="54" width="28" height="5" rx="2.5" fill="currentColor" fillOpacity="0.55" />
      <circle cx="136" cy="48" r="22" fill="currentColor" fillOpacity="0.14" />
      <path d="M127 48h18m0 0-7-7m7 7-7 7" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function FirstRunGuide() {
  const t = useTranslations("firstRunGuide");
  const isRemote = useIsRemoteSession();
  const terms = useData(() => data.account.termsStatus(), []);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const [saving, setSaving] = useState(false);

  const termsAccepted = Boolean(terms.data?.accepted);

  useEffect(() => {
    if (!isRemote || !termsAccepted) return;
    let alive = true;
    void fetch("/api/data/me/intro", { credentials: "same-origin", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { should_show?: boolean } | null) => {
        if (alive && json?.should_show) {
          setStep(0);
          setOpen(true);
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [isRemote, termsAccepted]);

  useEffect(() => {
    function handleOpen() {
      setStep(0);
      setOpen(true);
    }
    window.addEventListener(OPEN_FIRST_RUN_GUIDE_EVENT, handleOpen);
    return () => window.removeEventListener(OPEN_FIRST_RUN_GUIDE_EVENT, handleOpen);
  }, []);

  const markCompleted = useCallback(async () => {
    if (saving) return;
    setSaving(true);
    setOpen(false);
    if (isRemote) {
      try {
        await fetch("/api/data/me/intro", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ completed: true }),
        });
      } catch {
        // Không chặn người dùng nếu mạng chập chờn
      }
    }
    setSaving(false);
  }, [isRemote, saving]);

  if (!open) return null;

  const steps = [
    { title: t("step1Title"), body: t("step1Body") },
    { title: t("step2Title"), body: t("step2Body") },
    { title: t("step3Title"), body: t("step3Body") },
  ] as const;
  const current = steps[step];

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) void markCompleted();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[65] bg-ink/45 backdrop-blur-[2px]" />
        <Dialog.Content
          data-testid="first-run-guide"
          className="fixed left-1/2 top-1/2 z-[66] w-[calc(100%-32px)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-block border border-line bg-surface p-6 text-ink shadow-float focus-visible:outline-none"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-caption font-medium text-ink-3" data-testid="first-run-step-indicator">
              {t("stepCounter", { current: step + 1, total: 3 })}
            </span>
            <Button
              variant="ghost"
              data-testid="first-run-skip"
              onClick={() => void markCompleted()}
              className="h-9 px-2.5 text-caption"
            >
              {t("skip")}
            </Button>
          </div>

          <div className="my-4 rounded-block bg-surface-2 py-4">
            <StepIllustration step={step} />
          </div>

          <Dialog.Title className="font-display text-h2 font-semibold text-ink">
            {current.title}
          </Dialog.Title>
          <Dialog.Description className="mt-2 text-body text-ink-2">
            {current.body}
          </Dialog.Description>

          <div className="mt-5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-1.5" aria-hidden="true">
              {([0, 1, 2] as const).map((idx) => (
                <span
                  key={idx}
                  className={
                    idx === step
                      ? "h-2 w-6 rounded-pill bg-sen transition-all"
                      : "size-2 rounded-pill bg-line"
                  }
                />
              ))}
            </div>

            {step < 2 ? (
              <Button
                variant="primary"
                icon={ArrowRight}
                data-testid="first-run-next"
                onClick={() => setStep((s) => (s < 2 ? ((s + 1) as 0 | 1 | 2) : 2))}
              >
                {t("next")}
              </Button>
            ) : (
              <Button
                variant="primary"
                icon={Check}
                data-testid="first-run-done"
                onClick={() => void markCompleted()}
              >
                {t("done")}
              </Button>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

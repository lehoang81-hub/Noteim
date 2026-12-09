"use client";

import { ArrowLeft, Check, Copy } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Banner, SkeletonParagraph } from "@/components/ui/feedback";
import { useToast } from "@/components/ui/toast";
import type { SessionIntentRecord } from "@/lib/intents/types";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function DeepLinkIntentScreen() {
  const t = useTranslations("intents");
  const search = useSearchParams();
  const toast = useToast();

  // Chỉ đọc duy nhất tham số `intent` (UUID). KHÔNG dùng bất kỳ tham số URL nào để chuyển hướng (chống open redirect).
  const intentId = (search.get("intent") ?? "").trim();
  const validId = UUID_RE.test(intentId);

  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "error"; code: "invalid" | "unauth" | "forbidden" | "not_found" | "generic" }
    | { kind: "ready"; intent: SessionIntentRecord }
  >(() => (validId ? { kind: "loading" } : { kind: "error", code: "invalid" }));
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!validId) return;
    let alive = true;
    void fetch(`/api/data/intents/${encodeURIComponent(intentId)}`, {
      credentials: "same-origin",
      cache: "no-store",
    })
      .then(async (res) => {
        if (!alive) return;
        if (res.status === 401) {
          setState({ kind: "error", code: "unauth" });
          return;
        }
        if (res.status === 403) {
          setState({ kind: "error", code: "forbidden" });
          return;
        }
        if (res.status === 404) {
          setState({ kind: "error", code: "not_found" });
          return;
        }
        if (!res.ok) {
          setState({ kind: "error", code: "generic" });
          return;
        }
        const json = (await res.json()) as { intent: SessionIntentRecord };
        setState({ kind: "ready", intent: json.intent });
      })
      .catch(() => {
        if (alive) setState({ kind: "error", code: "generic" });
      });
    return () => {
      alive = false;
    };
  }, [intentId, validId]);

  async function handleCopyJson(intent: SessionIntentRecord) {
    const payload = JSON.stringify(
      {
        intent_id: intent.id,
        type: intent.type,
        status: intent.status,
        data: intent.data,
        created_at: intent.created_at,
      },
      null,
      2,
    );
    try {
      await navigator.clipboard.writeText(payload);
      setCopied(true);
      toast.show({ tone: "success", message: t("deepLinkCopied") });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.show({ tone: "error", message: t("updateFailed") });
    }
  }

  return (
    <main className="mx-auto w-full max-w-xl px-page pb-24 pt-6" data-testid="deep-link-screen">
      <div className="mb-4">
        <Link
          href="/"
          className="inline-flex min-h-11 items-center gap-2 rounded-control px-2 text-small font-medium text-ink-2 hover:bg-surface-2 hover:text-ink"
        >
          <ArrowLeft aria-hidden={true} className="size-4" strokeWidth={2} />
          {t("deepLinkBack")}
        </Link>
      </div>

      {state.kind === "loading" ? (
        <div aria-busy={true}>
          <SkeletonParagraph lines={4} />
        </div>
      ) : state.kind === "error" ? (
        <Banner
          kind="expiring"
          action={
            state.code === "unauth" ? (
              <Link
                href="/login"
                className="inline-flex h-10 items-center rounded-control border border-line bg-surface px-4 text-small font-semibold text-ink hover:bg-surface-2"
              >
                {t("deepLinkSignIn")}
              </Link>
            ) : undefined
          }
        >
          {state.code === "unauth"
            ? t("deepLinkUnauth")
            : state.code === "forbidden"
              ? t("deepLinkForbidden")
              : t("deepLinkNotFound")}
        </Banner>
      ) : (
        <article
          data-testid="deep-link-intent-card"
          className="space-y-4 rounded-card border border-line bg-surface p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
            <div>
              <h1 className="text-h2 font-semibold text-ink">
                {state.intent.type === "expense"
                  ? t("typeExpense")
                  : state.intent.type === "poi"
                    ? t("typePoi")
                    : t("typeIncident")}
              </h1>
              <p className="mt-0.5 text-caption text-ink-2">
                {state.intent.status === "confirmed"
                  ? t("statusConfirmed")
                  : state.intent.status === "discarded"
                    ? t("statusDiscarded")
                    : t("statusDraft")}
              </p>
            </div>
            <Button
              variant="primary"
              data-testid="deep-link-copy-json"
              onClick={() => void handleCopyJson(state.intent)}
            >
              {copied ? (
                <Check aria-hidden={true} className="size-4" strokeWidth={1.75} />
              ) : (
                <Copy aria-hidden={true} className="size-4" strokeWidth={1.75} />
              )}
              {copied ? t("deepLinkCopiedBtn") : t("deepLinkCopyJson")}
            </Button>
          </div>

          <pre
            data-testid="deep-link-json-pre"
            className="overflow-x-auto rounded-control bg-surface-2 p-3 text-caption text-ink"
          >
            {JSON.stringify(
              {
                intent_id: state.intent.id,
                type: state.intent.type,
                status: state.intent.status,
                data: state.intent.data,
                created_at: state.intent.created_at,
              },
              null,
              2,
            )}
          </pre>

          <div>
            <Link
              href={`/s/${state.intent.session_id}?tab=outputs`}
              className="text-small font-medium text-sen underline underline-offset-2"
            >
              {t("deepLinkOpenSession")}
            </Link>
          </div>
        </article>
      )}
    </main>
  );
}

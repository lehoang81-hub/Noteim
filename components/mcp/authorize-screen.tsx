"use client";

import { AlertTriangle, Check, ShieldCheck, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { getRedirectDestination } from "@/lib/mcp/security";

export type AuthorizeConsentProps = {
  clientId: string;
  clientName: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scope: string;
  resource: string | null;
  userEmail: string;
};

export function AuthorizeScreen(props: AuthorizeConsentProps) {
  const t = useTranslations("mcp");
  const [submitting, setSubmitting] = useState<"approve" | "deny" | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const dest = getRedirectDestination(props.redirectUri);
  const destinationLabel =
    dest.kind === "localhost" ? t("authorizeDestinationLocalhost") : dest.domain;

  async function submitDecision(decision: "approve" | "deny") {
    if (submitting) return;
    setSubmitting(decision);
    setErrorCode(null);
    try {
      const res = await fetch("/api/oauth/authorize", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision,
          response_type: "code",
          client_id: props.clientId,
          redirect_uri: props.redirectUri,
          state: props.state,
          code_challenge: props.codeChallenge,
          code_challenge_method: props.codeChallengeMethod,
          scope: props.scope,
          resource: props.resource,
        }),
      });
      const data = (await res.json().catch(() => null)) as { redirect_to?: string; error?: string } | null;
      if (!res.ok || !data?.redirect_to) {
        setErrorCode(data?.error || "server_error");
        setSubmitting(null);
        return;
      }
      window.location.assign(data.redirect_to);
    } catch {
      setErrorCode("server_error");
      setSubmitting(null);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-4 py-8">
      <div
        data-testid="mcp-authorize-card"
        className="rounded-card border border-line bg-surface p-6 shadow-sm"
      >
        <div className="flex items-center gap-2.5 text-sen">
          <ShieldCheck aria-hidden={true} className="size-6 shrink-0" strokeWidth={1.75} />
          <h1 className="text-h2 font-semibold text-ink">{t("authorizeTitle")}</h1>
        </div>

        <p className="mt-2 text-small text-ink-2">
          {t("authorizeSignedInAs", { email: props.userEmail })}
        </p>

        <div className="mt-4 space-y-2.5 rounded-control border border-line bg-surface-2 p-3.5">
          <div>
            <p className="text-caption text-ink-3">{t("authorizeClientLabel")}</p>
            <p className="mt-0.5 break-words text-body font-semibold text-ink" data-testid="mcp-authorize-client-name">
              {props.clientName}
            </p>
            <p className="mt-0.5 text-caption text-ink-3" data-testid="mcp-authorize-self-declared">
              {t("authorizeClientSelfDeclared")}
            </p>
          </div>
          <div className="border-t border-line pt-2.5">
            <p className="text-caption text-ink-3">{t("authorizeDestinationLabel")}</p>
            <p
              className="mt-0.5 break-words text-small font-medium text-ink"
              data-testid="mcp-authorize-destination"
            >
              {destinationLabel}
            </p>
          </div>
        </div>

        <div className="mt-4 space-y-2">
          <p className="text-small font-medium text-ink">{t("authorizeScopeHeading")}</p>
          <ul className="space-y-1.5 text-small text-ink-2">
            <li className="flex items-start gap-2">
              <Check aria-hidden={true} className="mt-0.5 size-4 shrink-0 text-sen" strokeWidth={2} />
              <span>{t("authorizeScopeReadNotes")}</span>
            </li>
            <li className="flex items-start gap-2">
              <Check aria-hidden={true} className="mt-0.5 size-4 shrink-0 text-sen" strokeWidth={2} />
              <span>{t("authorizeScopeNoWrite")}</span>
            </li>
          </ul>
        </div>

        <p className="mt-4 rounded-control border border-line bg-bg p-3 text-caption text-ink-2">
          {t("privacyWarning")}
        </p>

        <div
          data-testid="mcp-authorize-phishing-warning"
          className="mt-3 flex items-start gap-2 rounded-control border border-line bg-surface-2 p-3 text-caption text-tag-risk"
        >
          <AlertTriangle aria-hidden={true} className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
          <p>{t("authorizePhishingWarning")}</p>
        </div>

        {errorCode ? (
          <div
            role="alert"
            className="mt-4 flex items-center gap-2 rounded-control border border-line bg-surface-2 p-3 text-small text-tag-risk"
          >
            <AlertTriangle aria-hidden={true} className="size-4 shrink-0" strokeWidth={1.75} />
            <span>{t("authorizeFailed")}</span>
          </div>
        ) : null}

        <div className="mt-6 flex flex-col gap-2.5 sm:flex-row-reverse">
          <Button
            variant="primary"
            disabled={submitting !== null}
            aria-busy={submitting === "approve"}
            data-testid="mcp-authorize-approve"
            onClick={() => void submitDecision("approve")}
            className="w-full sm:flex-1"
          >
            <Check aria-hidden={true} className="size-4" strokeWidth={1.75} />
            {submitting === "approve" ? t("authorizeApproving") : t("authorizeApprove")}
          </Button>
          <Button
            variant="secondary"
            disabled={submitting !== null}
            aria-busy={submitting === "deny"}
            data-testid="mcp-authorize-deny"
            onClick={() => void submitDecision("deny")}
            className="w-full sm:flex-1"
          >
            <X aria-hidden={true} className="size-4" strokeWidth={1.75} />
            {t("authorizeDeny")}
          </Button>
        </div>
      </div>
    </main>
  );
}

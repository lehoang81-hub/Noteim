/**
 * GET /authorize — Trang đồng ý OAuth 2.1 cho Noteim MCP (P1 Phase 1.12).
 * - Chưa đăng nhập -> chuyển tới /login?callbackUrl=... rồi quay lại.
 * - Kiểm tra chặt client_id, redirect_uri allowlist, state và PKCE S256 trước khi hiện form.
 * - Headers chống clickjacking (`X-Frame-Options: DENY`) và `Cache-Control: no-store` được gắn trong proxy.ts.
 */
import { getServerSession } from "next-auth";
import { getTranslations } from "next-intl/server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { AuthorizeScreen } from "@/components/mcp/authorize-screen";
import { authOptions } from "@/lib/auth/nextauth-options";
import { ApiError } from "@/lib/data/server/context";
import { getOriginFromHeaders, validateAuthorizeRequest } from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function pickFirst(val: string | string[] | undefined): string | null {
  if (typeof val === "string") return val;
  if (Array.isArray(val) && typeof val[0] === "string") return val[0];
  return null;
}

export default async function AuthorizePage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const session = await getServerSession(authOptions);

  if (!session?.user?.id) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) {
      const first = pickFirst(v);
      if (first !== null) qs.set(k, first);
    }
    const callbackUrl = qs.toString() ? `/authorize?${qs.toString()}` : "/authorize";
    redirect(`/login?callbackUrl=${encodeURIComponent(callbackUrl)}`);
  }

  const t = await getTranslations("mcp");
  const serverOrigin = getOriginFromHeaders(await headers());

  let validated: Awaited<ReturnType<typeof validateAuthorizeRequest>> | null = null;
  let errorCode: string | null = null;

  try {
    validated = await validateAuthorizeRequest(
      {
        response_type: pickFirst(sp.response_type),
        client_id: pickFirst(sp.client_id),
        redirect_uri: pickFirst(sp.redirect_uri),
        state: pickFirst(sp.state),
        code_challenge: pickFirst(sp.code_challenge),
        code_challenge_method: pickFirst(sp.code_challenge_method),
        scope: pickFirst(sp.scope),
        resource: pickFirst(sp.resource),
      },
      serverOrigin,
    );
  } catch (err) {
    const maybeCode =
      err instanceof ApiError
        ? err.code
        : typeof (err as { code?: unknown })?.code === "string"
          ? String((err as { code: string }).code)
          : "invalid_request";
    errorCode = maybeCode;
  }

  if (!validated) {
    const code = errorCode ?? "invalid_request";
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-4 py-8">
        <div
          data-testid="mcp-authorize-error"
          data-error-code={code}
          className="rounded-card border border-line bg-surface p-6"
        >
          <h1 className="text-h2 font-semibold text-ink">{t("authorizeInvalidTitle")}</h1>
          <p className="mt-2 text-small text-ink-2">{t("authorizeInvalidBody")}</p>
          <p className="mt-3 text-caption text-tag-risk">{code}</p>
        </div>
      </main>
    );
  }

  return (
    <AuthorizeScreen
      clientId={validated.clientId}
      clientName={validated.clientName}
      redirectUri={validated.redirectUri}
      state={validated.state}
      codeChallenge={validated.codeChallenge}
      codeChallengeMethod="S256"
      scope={validated.scope}
      resource={validated.resource}
      userEmail={session.user.email ?? ""}
    />
  );
}

"use client";

import { Check, Copy, Link2, ShieldAlert, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import { Banner, SkeletonParagraph } from "@/components/ui/feedback";
import { useToast } from "@/components/ui/toast";
import { useData } from "@/lib/data";
import { shortDate } from "@/lib/format";
import type { McpConnectionItem } from "@/lib/mcp/oauth";

const SAMPLE_PROMPT_KEYS = ["prompt1", "prompt2", "prompt3", "prompt4"] as const;

const emptySubscribe = () => () => {};

async function fetchMcpConnections(): Promise<McpConnectionItem[]> {
  const res = await fetch("/api/data/mcp/connections", {
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!res.ok) throw new Error("mcp_connections_load_failed");
  const data = (await res.json()) as { connections?: McpConnectionItem[] };
  return Array.isArray(data.connections) ? data.connections : [];
}

export function McpSection() {
  const t = useTranslations("mcp");
  const locale = useLocale();
  const toast = useToast();

  const serverUrl = useSyncExternalStore(
    emptySubscribe,
    () => `${window.location.origin}/api/mcp`,
    () => "/api/mcp",
  );
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const list = useData(() => fetchMcpConnections(), []);
  const connections = list.data ?? null;
  const loading = list.initialLoading;
  const loadError = Boolean(list.error && !list.data);

  async function handleCopyUrl() {
    try {
      await navigator.clipboard.writeText(serverUrl);
      setCopiedUrl(true);
      toast.show({ tone: "success", message: t("copiedUrl") });
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      toast.show({ tone: "error", message: t("copyFailed") });
    }
  }

  async function handleCopyPrompt(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedPrompt(key);
      toast.show({ tone: "success", message: t("promptCopied") });
      setTimeout(() => setCopiedPrompt((cur) => (cur === key ? null : cur)), 2000);
    } catch {
      toast.show({ tone: "error", message: t("copyFailed") });
    }
  }

  async function handleRevoke(familyId: string) {
    if (revokingId) return;
    setRevokingId(familyId);
    try {
      const res = await fetch(`/api/data/mcp/connections/${encodeURIComponent(familyId)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!res.ok) {
        toast.show({ tone: "error", message: t("revokeFailed") });
        return;
      }
      toast.show({ tone: "success", message: t("revokedToast") });
      list.reload();
    } catch {
      toast.show({ tone: "error", message: t("revokeFailed") });
    } finally {
      setRevokingId(null);
    }
  }

  return (
    <div className="space-y-5" data-testid="mcp-settings-section">
      {/* 1. Địa chỉ máy chủ MCP */}
      <section className="rounded-card border border-line bg-surface p-4">
        <div className="flex items-start gap-2.5">
          <Link2 aria-hidden={true} className="mt-0.5 size-5 shrink-0 text-sen" strokeWidth={1.75} />
          <div className="min-w-0 flex-1">
            <h2 className="text-body font-semibold text-ink">{t("sectionTitle")}</h2>
            <p className="mt-1 text-small text-ink-2">{t("sectionDesc")}</p>
          </div>
        </div>

        <div className="mt-4 space-y-2">
          <p className="text-caption font-medium text-ink-3">{t("serverUrlLabel")}</p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <code
              data-testid="mcp-server-url"
              dir="ltr"
              className="block min-w-0 flex-1 break-all rounded-control border border-line bg-surface-2 px-3 py-2.5 font-mono text-small text-ink"
            >
              {serverUrl}
            </code>
            <Button
              variant="primary"
              data-testid="mcp-copy-url-btn"
              onClick={() => void handleCopyUrl()}
              className="shrink-0"
            >
              {copiedUrl ? (
                <Check aria-hidden={true} className="size-4" strokeWidth={1.75} />
              ) : (
                <Copy aria-hidden={true} className="size-4" strokeWidth={1.75} />
              )}
              {copiedUrl ? t("copiedUrl") : t("copyUrl")}
            </Button>
          </div>
        </div>

        <div className="mt-4 rounded-control border border-line bg-bg p-3.5 text-small text-ink-2">
          <p className="font-semibold text-ink">{t("claudeStepsTitle")}</p>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5">
            <li>{t("claudeStep1")}</li>
            <li>{t("claudeStep2")}</li>
            <li>{t("claudeStep3")}</li>
          </ol>
          <p className="mt-3 text-caption text-ink-3">{t("chatgptNote")}</p>
        </div>

        <div className="mt-3 flex items-start gap-2 rounded-control border border-line bg-surface-2 p-3 text-caption text-ink-2">
          <ShieldAlert aria-hidden={true} className="mt-0.5 size-4 shrink-0 text-tag-risk" strokeWidth={1.75} />
          <p>{t("privacyWarning")}</p>
        </div>
      </section>

      {/* 2. Kết nối đang hoạt động */}
      <section className="rounded-card border border-line bg-surface p-4" data-testid="mcp-connections-section">
        <h3 className="text-body font-semibold text-ink">{t("connectionsTitle")}</h3>

        {loading && !connections ? (
          <div aria-busy={true} className="mt-3">
            <SkeletonParagraph lines={2} />
          </div>
        ) : loadError ? (
          <div className="mt-3">
            <Banner
              kind="expiring"
              action={
                <Button variant="secondary" onClick={list.reload}>
                  {t("retry")}
                </Button>
              }
            >
              {t("connectionsLoadError")}
            </Banner>
          </div>
        ) : !connections || connections.length === 0 ? (
          <p className="mt-3 text-small text-ink-2" data-testid="mcp-connections-empty">
            {t("connectionsEmpty")}
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-line">
            {connections.map((conn) => (
              <li
                key={conn.family_id}
                data-testid="mcp-connection-row"
                data-family-id={conn.family_id}
                className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="break-words text-body font-medium text-ink">{conn.client_name}</p>
                  <p className="mt-0.5 text-caption text-ink-3">
                    {t("connectedAt", { date: shortDate(conn.created_at, locale) })}
                  </p>
                  <p className="text-caption text-ink-3">
                    {conn.last_used_at
                      ? t("lastUsedAt", { date: shortDate(conn.last_used_at, locale) })
                      : t("neverUsed")}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  disabled={revokingId === conn.family_id}
                  data-testid="mcp-revoke-btn"
                  onClick={() => void handleRevoke(conn.family_id)}
                  className="shrink-0 text-tag-risk"
                >
                  <Trash2 aria-hidden={true} className="size-4" strokeWidth={1.75} />
                  {revokingId === conn.family_id ? t("revoking") : t("revoke")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 3. Câu hỏi mẫu bấm để sao chép */}
      <section className="rounded-card border border-line bg-surface p-4" data-testid="mcp-prompts-section">
        <h3 className="text-body font-semibold text-ink">{t("promptsTitle")}</h3>
        <div className="mt-3 grid gap-2">
          {SAMPLE_PROMPT_KEYS.map((key) => {
            const text = t(key);
            const isCopied = copiedPrompt === key;
            return (
              <button
                key={key}
                type="button"
                data-testid={`mcp-sample-prompt-${key}`}
                onClick={() => void handleCopyPrompt(key, text)}
                className="flex min-h-11 items-start justify-between gap-3 rounded-control border border-line bg-bg px-3.5 py-2.5 text-left text-small text-ink transition-colors hover:bg-surface-2"
              >
                <span className="min-w-0 flex-1 break-words">{text}</span>
                {isCopied ? (
                  <Check aria-hidden={true} className="mt-0.5 size-4 shrink-0 text-sen" strokeWidth={1.75} />
                ) : (
                  <Copy aria-hidden={true} className="mt-0.5 size-4 shrink-0 text-ink-3" strokeWidth={1.75} />
                )}
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}

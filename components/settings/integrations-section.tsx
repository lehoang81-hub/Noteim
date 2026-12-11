"use client";

import { Check, Copy, Pencil, Plus, Power, Send, Trash2, Webhook, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Banner, SkeletonParagraph } from "@/components/ui/feedback";
import { useToast } from "@/components/ui/toast";
import { shortDate } from "@/lib/format";
import type { IntegrationRecord, WebhookDeliveryRecord } from "@/lib/integrations/types";

const MAX_INTEGRATIONS = 5;

export function IntegrationsSection() {
  const t = useTranslations("integrations");
  const locale = useLocale();
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [notConfigured, setNotConfigured] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [items, setItems] = useState<IntegrationRecord[]>([]);
  const [deliveries, setDeliveries] = useState<WebhookDeliveryRecord[]>([]);

  const [name, setName] = useState("");
  const [targetUrl, setTargetUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [newSecret, setNewSecret] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editUrl, setEditUrl] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<IntegrationRecord | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/data/integrations", { credentials: "same-origin", cache: "no-store" });
      if (res.status === 503) {
        setNotConfigured(true);
        setLoadError(false);
        setLoading(false);
        return;
      }
      if (!res.ok) {
        setLoadError(true);
        setLoading(false);
        return;
      }
      const json = (await res.json()) as {
        integrations: IntegrationRecord[];
        deliveries: WebhookDeliveryRecord[];
      };
      setNotConfigured(false);
      setLoadError(false);
      setItems(json.integrations);
      setDeliveries(json.deliveries);
      setLoading(false);
    } catch {
      setLoadError(true);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    void fetch("/api/data/integrations", { credentials: "same-origin", cache: "no-store" })
      .then(async (res) => {
        if (!alive) return;
        if (res.status === 503) {
          setNotConfigured(true);
          setLoadError(false);
          setLoading(false);
          return;
        }
        if (!res.ok) {
          setLoadError(true);
          setLoading(false);
          return;
        }
        const json = (await res.json()) as {
          integrations: IntegrationRecord[];
          deliveries: WebhookDeliveryRecord[];
        };
        if (!alive) return;
        setNotConfigured(false);
        setLoadError(false);
        setItems(json.integrations);
        setDeliveries(json.deliveries);
        setLoading(false);
      })
      .catch(() => {
        if (!alive) return;
        setLoadError(true);
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (submitting || !name.trim() || !targetUrl.trim()) return;
    setSubmitting(true);
    setFormError(null);
    try {
      const res = await fetch("/api/data/integrations", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), target_url: targetUrl.trim() }),
      });
      const json = (await res.json().catch(() => null)) as
        | { integration?: IntegrationRecord; secret?: string; error?: string }
        | null;
      if (!res.ok || !json?.integration) {
        setFormError(json?.error ? mapErrorCode(json.error, t) : t("createFailed"));
        return;
      }
      setName("");
      setTargetUrl("");
      setNewSecret(json.secret ?? null);
      setCopiedSecret(false);
      toast.show({ tone: "success", message: t("createdToast") });
      await load();
    } catch {
      setFormError(t("createFailed"));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggle(item: IntegrationRecord) {
    if (busyId) return;
    setBusyId(item.id);
    try {
      const res = await fetch(`/api/data/integrations/${encodeURIComponent(item.id)}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !item.enabled }),
      });
      if (!res.ok) throw new Error();
      toast.show({ tone: "success", message: !item.enabled ? t("enabledToast") : t("disabledToast") });
      await load();
    } catch {
      toast.show({ tone: "error", message: t("updateFailed") });
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveEdit(id: string) {
    if (busyId || !editName.trim() || !editUrl.trim()) return;
    setBusyId(id);
    try {
      const res = await fetch(`/api/data/integrations/${encodeURIComponent(id)}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: editName.trim(), target_url: editUrl.trim() }),
      });
      const json = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        toast.show({ tone: "error", message: json?.error ? mapErrorCode(json.error, t) : t("updateFailed") });
        return;
      }
      setEditingId(null);
      toast.show({ tone: "success", message: t("updatedToast") });
      await load();
    } catch {
      toast.show({ tone: "error", message: t("updateFailed") });
    } finally {
      setBusyId(null);
    }
  }

  async function handleTest(item: IntegrationRecord) {
    if (busyId) return;
    setBusyId(item.id);
    try {
      const res = await fetch(`/api/data/integrations/${encodeURIComponent(item.id)}/test`, {
        method: "POST",
        credentials: "same-origin",
      });
      const json = (await res.json().catch(() => null)) as
        | { delivered?: boolean; status_code?: number | null; error_code?: string | null }
        | null;
      if (res.ok && json?.delivered) {
        toast.show({ tone: "success", message: t("testSuccessToast") });
      } else {
        toast.show({
          tone: "error",
          message: t("testFailedToast", { code: json?.error_code ?? "webhook_http_error" }),
        });
      }
      await load();
    } catch {
      toast.show({ tone: "error", message: t("testFailedToast", { code: "webhook_network_error" }) });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(item: IntegrationRecord) {
    if (busyId) return;
    setBusyId(item.id);
    try {
      const res = await fetch(`/api/data/integrations/${encodeURIComponent(item.id)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!res.ok) throw new Error();
      setConfirmDelete(null);
      toast.show({ tone: "success", message: t("deletedToast") });
      await load();
    } catch {
      setConfirmDelete(null);
      toast.show({ tone: "error", message: t("deleteFailed") });
    } finally {
      setBusyId(null);
    }
  }

  async function handleCopySecret() {
    if (!newSecret) return;
    try {
      await navigator.clipboard.writeText(newSecret);
      setCopiedSecret(true);
      toast.show({ tone: "success", message: t("secretCopiedToast") });
    } catch {
      toast.show({ tone: "error", message: t("copyFailed") });
    }
  }

  if (loading) {
    return (
      <div aria-busy={true} className="space-y-4">
        <SkeletonParagraph lines={4} />
      </div>
    );
  }

  if (notConfigured) {
    return (
      <div
        className="rounded-card border border-line bg-surface p-5 text-small text-ink-2"
        data-testid="integrations-disabled"
      >
        {t("notConfigured")}
      </div>
    );
  }

  if (loadError) {
    return (
      <Banner
        kind="expiring"
        action={
          <Button variant="secondary" onClick={() => void load()}>
            {t("retry")}
          </Button>
        }
      >
        {t("loadError")}
      </Banner>
    );
  }

  const inputCls =
    "w-full rounded-control border border-line bg-bg px-3 py-2 text-small text-ink placeholder:text-ink-3 focus:border-sen focus:outline-none";

  return (
    <div className="space-y-5" data-testid="integrations-section">
      <div className="rounded-card border border-line bg-surface p-4">
        <div className="flex items-start gap-2.5">
          <Webhook aria-hidden={true} className="mt-0.5 size-5 shrink-0 text-sen" strokeWidth={1.75} />
          <div className="space-y-1">
            <h2 className="text-body font-semibold text-ink">{t("heading")}</h2>
            <p className="text-small text-ink-2">{t("description")}</p>
            <p className="text-caption text-ink-3">{t("retryDelayNote")}</p>
          </div>
        </div>
      </div>

      {newSecret ? (
        <div
          className="space-y-2 rounded-card border border-sen bg-surface-2 p-4"
          data-testid="integration-secret-once"
        >
          <p className="text-small font-semibold text-ink">{t("secretOnceTitle")}</p>
          <p className="text-caption text-ink-2">{t("secretOnceHint")}</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded-control bg-bg px-2.5 py-1.5 text-caption text-ink">
              {newSecret}
            </code>
            <Button variant="primary" data-testid="integration-copy-secret" onClick={() => void handleCopySecret()}>
              {copiedSecret ? (
                <Check aria-hidden={true} className="size-4" strokeWidth={1.75} />
              ) : (
                <Copy aria-hidden={true} className="size-4" strokeWidth={1.75} />
              )}
              {copiedSecret ? t("copied") : t("copySecret")}
            </Button>
            <Button variant="ghost" onClick={() => setNewSecret(null)} aria-label={t("dismiss")}>
              <X aria-hidden={true} className="size-4" strokeWidth={1.75} />
            </Button>
          </div>
        </div>
      ) : null}

      <form
        onSubmit={(e) => void handleCreate(e)}
        className="space-y-3 rounded-card border border-line bg-surface p-4"
        data-testid="integration-create-form"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-small font-semibold text-ink">{t("addHeading")}</h3>
          <span className="text-caption text-ink-3">
            {t("countLimit", { count: items.length, max: MAX_INTEGRATIONS })}
          </span>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-caption text-ink-2">{t("nameLabel")}</span>
            <input
              type="text"
              value={name}
              maxLength={80}
              required
              disabled={submitting || items.length >= MAX_INTEGRATIONS}
              data-testid="integration-name-input"
              placeholder={t("namePlaceholder")}
              onChange={(e) => setName(e.target.value)}
              className={inputCls}
            />
          </label>
          <label className="space-y-1">
            <span className="text-caption text-ink-2">{t("urlLabel")}</span>
            <input
              type="url"
              value={targetUrl}
              maxLength={2048}
              required
              disabled={submitting || items.length >= MAX_INTEGRATIONS}
              data-testid="integration-url-input"
              placeholder="https://example.com/webhook"
              onChange={(e) => setTargetUrl(e.target.value)}
              className={inputCls}
            />
          </label>
        </div>
        {formError ? (
          <p className="text-caption text-tag-risk" data-testid="integration-form-error">
            {formError}
          </p>
        ) : null}
        <Button
          type="submit"
          variant="primary"
          disabled={submitting || items.length >= MAX_INTEGRATIONS || !name.trim() || !targetUrl.trim()}
          data-testid="integration-create-btn"
        >
          <Plus aria-hidden={true} className="size-4" strokeWidth={1.75} />
          {submitting ? t("creating") : t("addButton")}
        </Button>
      </form>

      {items.length === 0 ? (
        <div
          className="rounded-card border border-line bg-surface p-5 text-center text-small text-ink-2"
          data-testid="integrations-empty"
        >
          {t("empty")}
        </div>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => (
            <li
              key={item.id}
              data-testid="integration-card"
              data-integration-id={item.id}
              className="rounded-card border border-line bg-surface p-4"
            >
              {editingId === item.id ? (
                <div className="space-y-3">
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className={inputCls}
                  />
                  <input
                    type="url"
                    value={editUrl}
                    onChange={(e) => setEditUrl(e.target.value)}
                    className={inputCls}
                  />
                  <div className="flex items-center gap-2">
                    <Button variant="primary" disabled={busyId === item.id} onClick={() => void handleSaveEdit(item.id)}>
                      {t("save")}
                    </Button>
                    <Button variant="ghost" onClick={() => setEditingId(null)}>
                      {t("cancel")}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-body font-semibold text-ink">{item.name}</p>
                        <span className="rounded-control bg-surface-2 px-2 py-0.5 text-caption text-ink-2">
                          {item.enabled ? t("statusEnabled") : t("statusDisabled")}
                        </span>
                      </div>
                      <p className="break-all text-caption text-ink-2">{item.target_url}</p>
                      <p className="text-caption text-ink-3">
                        {t("secretHintLabel", { hint: item.secret_hint })}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="secondary"
                      disabled={busyId === item.id}
                      data-testid="integration-test-btn"
                      onClick={() => void handleTest(item)}
                    >
                      <Send aria-hidden={true} className="size-4" strokeWidth={1.75} />
                      {t("testButton")}
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={busyId === item.id}
                      data-testid="integration-toggle-btn"
                      onClick={() => void handleToggle(item)}
                    >
                      <Power aria-hidden={true} className="size-4" strokeWidth={1.75} />
                      {item.enabled ? t("disable") : t("enable")}
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={busyId === item.id}
                      onClick={() => {
                        setEditingId(item.id);
                        setEditName(item.name);
                        setEditUrl(item.target_url);
                      }}
                    >
                      <Pencil aria-hidden={true} className="size-4" strokeWidth={1.75} />
                      {t("edit")}
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={busyId === item.id}
                      data-testid="integration-delete-btn"
                      onClick={() => setConfirmDelete(item)}
                      className="text-tag-risk"
                    >
                      <Trash2 aria-hidden={true} className="size-4" strokeWidth={1.75} />
                      {t("delete")}
                    </Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="space-y-2 rounded-card border border-line bg-surface p-4">
        <h3 className="text-small font-semibold text-ink">{t("deliveriesHeading")}</h3>
        {deliveries.length === 0 ? (
          <p className="text-caption text-ink-3">{t("deliveriesEmpty")}</p>
        ) : (
          <ul className="divide-y divide-line">
            {deliveries.map((d) => (
              <li
                key={d.id}
                data-testid="delivery-row"
                data-delivery-status={d.status}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-caption"
              >
                <div className="min-w-0">
                  <p className="font-medium text-ink">{d.integration_name ?? d.integration_id}</p>
                  <p className="text-ink-3">
                    {shortDate(d.created_at, locale)} ({t("attemptsCount", { count: d.attempts })})
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {d.last_status_code ? (
                    <span className="rounded-control bg-surface-2 px-2 py-0.5 text-ink-2">
                      HTTP {d.last_status_code}
                    </span>
                  ) : null}
                  {d.last_error_code ? (
                    <span className="rounded-control bg-surface-2 px-2 py-0.5 text-tag-risk">
                      {d.last_error_code}
                    </span>
                  ) : null}
                  <span className="rounded-control bg-surface-2 px-2 py-0.5 font-medium text-ink">
                    {d.status === "delivered"
                      ? t("deliveryDelivered")
                      : d.status === "failed"
                        ? t("deliveryFailed")
                        : t("deliveryPending")}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <ConfirmDialog
        open={confirmDelete !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDelete(null);
        }}
        title={t("confirmDeleteTitle")}
        cancelLabel={t("cancel")}
        confirmLabel={t("confirmDeleteBtn")}
        confirmVariant="danger"
        confirmDisabled={busyId !== null}
        onConfirm={() => {
          if (confirmDelete) void handleDelete(confirmDelete);
        }}
      >
        <p>{t("confirmDeleteBody", { name: confirmDelete?.name ?? "" })}</p>
      </ConfirmDialog>
    </div>
  );
}

function mapErrorCode(code: string, t: ReturnType<typeof useTranslations>): string {
  switch (code) {
    case "webhook_url_https_required":
      return t("errHttpsRequired");
    case "webhook_url_port_forbidden":
      return t("errPortForbidden");
    case "webhook_url_ip_literal_forbidden":
    case "webhook_url_private_ip_blocked":
      return t("errPrivateIpBlocked");
    case "webhook_url_credentials_forbidden":
      return t("errCredentialsForbidden");
    case "integration_limit_reached":
      return t("errLimitReached");
    default:
      return t("createFailed");
  }
}

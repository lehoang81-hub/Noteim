"use client";

import { RotateCcw, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Banner, SkeletonParagraph } from "@/components/ui/feedback";
import { useToast } from "@/components/ui/toast";
import { data, useData } from "@/lib/data";
import { shortDate } from "@/lib/format";

export function TrashSection() {
  const t = useTranslations("trash");
  const locale = useLocale();
  const toast = useToast();

  const trash = useData(() => data.sessions.listTrash(), []);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmItem, setConfirmItem] = useState<{ id: string; title: string } | null>(null);

  async function handleRestore(id: string) {
    if (busyId) return;
    setBusyId(id);
    try {
      await data.sessions.restore(id);
      toast.show({ tone: "success", message: t("restoredToast") });
      trash.reload();
    } catch {
      toast.show({ tone: "error", message: t("restoreFailed") });
    } finally {
      setBusyId(null);
    }
  }

  async function handleHardDelete(id: string) {
    if (busyId) return;
    setBusyId(id);
    try {
      await data.sessions.hardDeleteTrash(id);
      setConfirmItem(null);
      toast.show({ tone: "success", message: t("deletedToast") });
      trash.reload();
    } catch {
      setConfirmItem(null);
      toast.show({ tone: "error", message: t("deleteFailed") });
    } finally {
      setBusyId(null);
    }
  }

  if (trash.initialLoading) {
    return (
      <div aria-busy={true} className="space-y-4">
        <SkeletonParagraph lines={4} />
      </div>
    );
  }

  if (trash.error && !trash.data) {
    return (
      <Banner
        kind="expiring"
        action={
          <Button variant="secondary" onClick={trash.reload}>
            {t("retry")}
          </Button>
        }
      >
        {t("loadError")}
      </Banner>
    );
  }

  const items = trash.data?.items ?? [];
  const retentionDays = trash.data?.retention_days ?? 30;

  return (
    <div className="space-y-4" data-testid="trash-section">
      <div className="rounded-card border border-line bg-surface p-4">
        <h2 className="text-body font-semibold text-ink">{t("heading")}</h2>
        <p className="mt-1 text-small text-ink-2">{t("description", { days: retentionDays })}</p>
      </div>

      {items.length === 0 ? (
        <div
          className="rounded-card border border-line bg-surface p-6 text-center text-small text-ink-2"
          data-testid="trash-empty"
        >
          {t("empty")}
        </div>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => (
            <li
              key={item.id}
              data-testid="trash-item"
              data-session-id={item.id}
              className="rounded-card border border-line bg-surface p-4"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <p className="truncate text-body font-medium text-ink">{item.title}</p>
                  <p className="text-caption text-ink-2" data-testid="trash-days-remaining">
                    {t("expiresInDays", { days: item.days_remaining })}
                  </p>
                  <p className="text-caption text-ink-3">
                    {t("deletedAt", { date: shortDate(item.deleted_at, locale) })}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Button
                    variant="secondary"
                    disabled={busyId === item.id}
                    data-testid="trash-restore-btn"
                    onClick={() => void handleRestore(item.id)}
                  >
                    <RotateCcw aria-hidden={true} className="size-4" strokeWidth={1.75} />
                    {t("restore")}
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={busyId === item.id}
                    data-testid="trash-hard-delete-btn"
                    onClick={() => setConfirmItem({ id: item.id, title: item.title })}
                    className="text-tag-risk"
                  >
                    <Trash2 aria-hidden={true} className="size-4" strokeWidth={1.75} />
                    {t("deleteNow")}
                  </Button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={confirmItem !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmItem(null);
        }}
        title={t("confirmTitle")}
        cancelLabel={t("cancel")}
        confirmLabel={t("confirmDelete")}
        confirmVariant="danger"
        confirmDisabled={busyId !== null}
        onConfirm={() => {
          if (confirmItem) void handleHardDelete(confirmItem.id);
        }}
      >
        <p>{t("confirmBody", { title: confirmItem?.title ?? "" })}</p>
      </ConfirmDialog>
    </div>
  );
}

"use client";

import { Check, Eye, History, ShieldAlert, ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";

import { sensitivityOf } from "@/lib/data/sensitivity";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Banner, SkeletonParagraph } from "@/components/ui/feedback";
import { useToast } from "@/components/ui/toast";
import { data, useData, type SessionDetail } from "@/lib/data";

type MaskEntry = { code: string; original: string };
type AccessEntry = { at: string; tool: string };

/**
 * P1 Phase 1.7b bước 5 — Công tắc "Cho phép Claude đọc buổi này" (chỉ buổi luật sư, mặc định TẮT).
 * Bật cần màn xác nhận rõ ràng (bên thứ ba, trách nhiệm đồng ý của khách); ghi mốc bật qua audit;
 * tắt lại được ngay. Khi bật: hiện "Lịch sử truy cập" và "Bảng mã" che tên (KH-01...).
 */
export function LegalMcpPanel({ detail }: { detail: SessionDetail }) {
  const t = useTranslations("legalMcp");
  const toast = useToast();
  const me = useData(() => data.account.me(), []);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [historyTick, setHistoryTick] = useState(0);

  const allowed = detail.mcp_allowed === true;
  // P3-01: luật qua MỘT module — chỉ buổi privileged có công tắc MCP; client (KTS) chưa có
  const visible = sensitivityOf(detail) === "privileged" && detail.is_sample !== true && me.data?.lawyer_beta_eligible === true;

  const history = useData(() => (allowed ? data.sessions.getMcpAccessLog(detail.id) : Promise.resolve({ entries: [] })), [
    detail.id,
    allowed,
    historyTick,
  ]);
  const mask = useData(() => (allowed ? data.sessions.getLegalMaskTable(detail.id) : Promise.resolve({ table: [] })), [
    detail.id,
    allowed,
  ]);

  if (!visible) return null;

  async function setAllowed(next: boolean) {
    setBusy(true);
    try {
      await data.sessions.update(detail.id, { mcp_allowed: next });
      toast.show({ tone: "success", message: next ? t("onToast") : t("offToast") });
      setConfirmOpen(false);
      setHistoryTick((n) => n + 1);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === "lawyer_mcp_flag_required") {
        toast.show({ tone: "error", message: t("flagRequired") });
      } else {
        toast.show({ tone: "error", message: t("changeFailed") });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="rounded-block border border-line bg-surface p-4"
      data-testid="legal-mcp-panel"
      aria-label={t("panelLabel")}
    >
      <div className="flex items-start gap-3">
        {allowed ? (
          <ShieldCheck aria-hidden={true} className="mt-0.5 size-5 shrink-0 text-tag-risk" strokeWidth={1.75} />
        ) : (
          <ShieldAlert aria-hidden={true} className="mt-0.5 size-5 shrink-0 text-ink-3" strokeWidth={1.75} />
        )}
        <div className="min-w-0 flex-1">
          <h3 className="text-body font-semibold text-ink">{t("title")}</h3>
          <p className="mt-0.5 text-small text-ink-2">{t("description")}</p>
          <p data-testid="legal-mcp-state" className="mt-1 text-caption font-medium text-ink">
            {allowed ? t("stateOn") : t("stateOff")}
          </p>
        </div>
      </div>

      {allowed ? (
        <>
          <div data-testid="legal-mcp-history" className="mt-3 rounded-control border border-line bg-surface-2 px-3 py-2">
            <p className="flex items-center gap-1.5 text-small font-medium text-ink">
              <History aria-hidden={true} className="size-3.5" strokeWidth={1.75} />
              {t("historyTitle")}
            </p>
            {history.initialLoading ? (
              <SkeletonParagraph lines={1} />
            ) : (history.data?.entries.length ?? 0) === 0 ? (
              <p className="mt-1 text-caption text-ink-3">{t("historyEmpty")}</p>
            ) : (
              <ul className="mt-1.5 space-y-1">
                {(history.data?.entries ?? []).slice(0, 10).map((e: AccessEntry, idx: number) => (
                  <li key={idx} className="text-caption text-ink-2">
                    {new Date(e.at).toLocaleString()} — {e.tool}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div data-testid="legal-mcp-mask" className="mt-2 rounded-control border border-line bg-surface-2 px-3 py-2">
            <p className="flex items-center gap-1.5 text-small font-medium text-ink">
              <Eye aria-hidden={true} className="size-3.5" strokeWidth={1.75} />
              {t("maskTitle")}
            </p>
            {mask.initialLoading ? (
              <SkeletonParagraph lines={1} />
            ) : (mask.data?.table.length ?? 0) === 0 ? (
              <p className="mt-1 text-caption text-ink-3">{t("maskEmpty")}</p>
            ) : (
              <ul className="mt-1.5 flex flex-wrap gap-1.5">
                {(mask.data?.table ?? []).map((e: MaskEntry) => (
                  <li key={e.code} className="inline-flex items-center rounded-pill border border-line bg-surface px-2 py-0.5 text-caption text-ink">
                    <span className="font-semibold">{e.code}</span>
                    <span className="ml-1.5 text-ink-2">{e.original}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {allowed ? (
          <Button
            variant="secondary"
            data-testid="legal-mcp-turn-off"
            disabled={busy}
            onClick={() => void setAllowed(false)}
          >
            {t("turnOff")}
          </Button>
        ) : (
          <Button variant="primary" data-testid="legal-mcp-turn-on" disabled={busy} onClick={() => setConfirmOpen(true)}>
            {t("turnOn")}
          </Button>
        )}
      </div>

      {confirmOpen ? (
        <div
          role="alertdialog"
          aria-modal="false"
          aria-label={t("confirmTitle")}
          data-testid="legal-mcp-confirm"
          className="mt-3 rounded-block border border-tag-risk/50 bg-tag-risk/10 p-3"
        >
          <p className="text-small font-semibold text-ink">{t("confirmTitle")}</p>
          <ul className="mt-1.5 space-y-1 text-small text-ink-2">
            <li>{t("confirmPoint1")}</li>
            <li>{t("confirmPoint2")}</li>
            <li>{t("confirmPoint3")}</li>
            <li>{t("confirmPoint4")}</li>
          </ul>
          <p className="mt-1.5 text-caption text-ink-3">{t("confirmDraftNotice")}</p>
          <div className="mt-2 flex gap-2">
            <Button variant="primary" data-testid="legal-mcp-confirm-enable" disabled={busy} onClick={() => void setAllowed(true)}>
              <Check aria-hidden={true} className="size-4" strokeWidth={2} />
              {t("confirmEnable")}
            </Button>
            <Button variant="secondary" data-testid="legal-mcp-confirm-cancel" disabled={busy} onClick={() => setConfirmOpen(false)}>
              {t("confirmCancel")}
            </Button>
          </div>
        </div>
      ) : null}

      <Banner kind="expiring" className="mt-3">
        {t("draftReminder")}
      </Banner>
    </section>
  );
}

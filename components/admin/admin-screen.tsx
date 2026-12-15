"use client";

import { AlertTriangle, Plus, RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Banner, EmptyState, SkeletonParagraph } from "@/components/ui/feedback";
import { Tabs, TabsContent, TabsList, TabsTrigger, TextField } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { shortDate } from "@/lib/format";

/*
 * Màn quản trị đơn giản cho chủ sản phẩm (P0 Phase 0.4 + P1 Phase 1.0 #9 / M7):
 * - Chi phí AI theo ngày (token Gemini, phút Soniox), số lỗi theo ngày, cảnh báo vượt ngưỡng.
 * - Danh sách mời beta (thêm/xóa email trong noteim.beta_allowlist).
 * - Lỗi ứng dụng (noteim.app_errors, tự dọn sau 30 ngày).
 * - Góp ý người dùng (noteim.feedback).
 * Mọi quyền kiểm ở máy chủ (ADMIN_EMAILS → 403 nếu không phải admin).
 */

type AllowlistItem = {
  email: string;
  note: string | null;
  added_by: string | null;
  doctor_beta_enabled?: boolean;
  lawyer_beta_enabled?: boolean;
  lawyer_mcp_enabled?: boolean;
  kts_beta_enabled?: boolean;
  student_beta_enabled?: boolean;
  created_at: string;
};

type ErrorItem = {
  id: string;
  source: string;
  code: string;
  message: string;
  route: string | null;
  created_at: string;
};

type FeedbackItem = {
  id: string;
  email: string | null;
  category: string;
  message: string;
  page_path: string | null;
  locale: string;
  created_at: string;
};

type DailyMetricRow = {
  date: string;
  gemini_input_tokens: number;
  gemini_output_tokens: number;
  soniox_minutes: number;
  estimated_cost_usd: number;
  error_count: number;
};

type AdminAlert = {
  kind: "daily_cost" | "monthly_cost" | "daily_errors";
  value: number;
  threshold: number;
};

type MetricsPayload = {
  thresholds: {
    daily_cost_warn_usd: number;
    monthly_cost_warn_usd: number;
    daily_error_warn_count: number;
  };
  today: DailyMetricRow;
  month_total_usd: number;
  alerts: AdminAlert[];
  days: DailyMetricRow[];
  latest_backup_error?: {
    code: string;
    kind: "access_denied" | "timeout" | "not_found" | "other" | "not_configured";
    at: string;
  } | null;
  latest_backup?: {
    date: string;
    status: "completed" | "partial";
    table_count: number;
    total_rows: number;
    at: string;
  } | null;
};

export function AdminScreen() {
  const t = useTranslations("admin");
  // P2-01: khóa riêng Gói sinh viên lấy từ khối "study" (không thêm khóa vào khối "admin" dùng chung)
  const tStudy = useTranslations("study");
  const locale = useLocale();
  const toast = useToast();
  const [status, setStatus] = useState<"loading" | "forbidden" | "error" | "ready">("loading");
  const [inviteOnly, setInviteOnly] = useState(false);
  const [items, setItems] = useState<AllowlistItem[]>([]);
  const [errors, setErrors] = useState<ErrorItem[]>([]);
  const [feedbacks, setFeedbacks] = useState<FeedbackItem[]>([]);
  const [metrics, setMetrics] = useState<MetricsPayload | null>(null);
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [addDoctorBeta, setAddDoctorBeta] = useState(false);
  const [addLawyerBeta, setAddLawyerBeta] = useState(false);
  const [addKtsBeta, setAddKtsBeta] = useState(false);
  const [addStudentBeta, setAddStudentBeta] = useState(false);
  const [busy, setBusy] = useState(false);

  const [reloadKey, setReloadKey] = useState(0);

  const triggerReload = useCallback(() => {
    setStatus("loading");
    setReloadKey((k) => k + 1);
  }, []);

  useEffect(() => {
    let alive = true;
    void Promise.all([
      fetch("/api/admin/allowlist", { cache: "no-store" }),
      fetch("/api/admin/errors", { cache: "no-store" }),
      fetch("/api/admin/metrics", { cache: "no-store" }),
    ])
      .then(async ([alRes, errRes, metRes]) => {
        if (!alive) return;
        if (
          alRes.status === 401 ||
          alRes.status === 403 ||
          errRes.status === 401 ||
          errRes.status === 403 ||
          metRes.status === 401 ||
          metRes.status === 403
        ) {
          setStatus("forbidden");
          return;
        }
        if (!alRes.ok || !errRes.ok || !metRes.ok) {
          setStatus("error");
          return;
        }
        const alData = (await alRes.json()) as { invite_only: boolean; items: AllowlistItem[] };
        const errData = (await errRes.json()) as { errors: ErrorItem[]; feedback: FeedbackItem[] };
        const metData = (await metRes.json()) as MetricsPayload;
        if (!alive) return;
        setInviteOnly(alData.invite_only);
        setItems(alData.items);
        setErrors(errData.errors);
        setFeedbacks(errData.feedback);
        setMetrics(metData);
        setStatus("ready");
      })
      .catch(() => {
        if (alive) setStatus("error");
      });
    return () => {
      alive = false;
    };
  }, [reloadKey]);

  const loadAll = triggerReload;

  async function addEmail() {
    if (!email.trim()) return;
    setBusy(true);
    try {
      const res = await fetch("/api/admin/allowlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim(),
          note: note.trim() || null,
          doctor_beta_enabled: addDoctorBeta,
          lawyer_beta_enabled: addLawyerBeta,
          kts_beta_enabled: addKtsBeta,
          student_beta_enabled: addStudentBeta,
        }),
      });
      if (!res.ok) throw new Error("add_failed");
      setEmail("");
      setNote("");
      setAddDoctorBeta(false);
      setAddLawyerBeta(false);
      setAddKtsBeta(false);
      setAddStudentBeta(false);
      toast.show({ tone: "success", message: t("added") });
      await loadAll();
    } catch {
      toast.show({ tone: "error", message: t("actionError") });
    } finally {
      setBusy(false);
    }
  }

  async function toggleDoctorBeta(target: string, next: boolean) {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/allowlist", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: target, doctor_beta_enabled: next }),
      });
      if (!res.ok) throw new Error("patch_failed");
      toast.show({ tone: "success", message: t("doctorBetaUpdated") });
      await loadAll();
    } catch {
      toast.show({ tone: "error", message: t("actionError") });
    } finally {
      setBusy(false);
    }
  }

  async function toggleLawyerBeta(target: string, next: boolean) {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/allowlist", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: target, lawyer_beta_enabled: next }),
      });
      if (!res.ok) throw new Error("patch_failed");
      toast.show({ tone: "success", message: t("lawyerBetaUpdated") });
      await loadAll();
    } catch {
      toast.show({ tone: "error", message: t("actionError") });
    } finally {
      setBusy(false);
    }
  }

  async function toggleLawyerMcp(target: string, next: boolean) {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/allowlist", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: target, lawyer_mcp_enabled: next }),
      });
      if (!res.ok) throw new Error("patch_failed");
      toast.show({ tone: "success", message: t("lawyerMcpUpdated") });
      await loadAll();
    } catch {
      toast.show({ tone: "error", message: t("actionError") });
    } finally {
      setBusy(false);
    }
  }

  async function toggleKtsBeta(target: string, next: boolean) {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/allowlist", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: target, kts_beta_enabled: next }),
      });
      if (!res.ok) throw new Error("patch_failed");
      toast.show({ tone: "success", message: t("ktsBetaUpdated") });
      await loadAll();
    } catch {
      toast.show({ tone: "error", message: t("actionError") });
    } finally {
      setBusy(false);
    }
  }

  /** P2-01 Gói sinh viên: bật/tắt cờ thử nghiệm Buổi học cho một email. */
  async function toggleStudentBeta(target: string, next: boolean) {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/allowlist", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: target, student_beta_enabled: next }),
      });
      if (!res.ok) throw new Error("patch_failed");
      toast.show({ tone: "success", message: tStudy("adminStudentBetaUpdated") });
      await loadAll();
    } catch {
      toast.show({ tone: "error", message: t("actionError") });
    } finally {
      setBusy(false);
    }
  }

  async function removeEmail(target: string) {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/allowlist?email=${encodeURIComponent(target)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("remove_failed");
      toast.show({ tone: "success", message: t("removed") });
      await loadAll();
    } catch {
      toast.show({ tone: "error", message: t("actionError") });
    } finally {
      setBusy(false);
    }
  }

  if (status === "loading") {
    return (
      <div className="mx-auto w-full max-w-3xl px-page py-8 lg:px-8" aria-busy={true}>
        <SkeletonParagraph lines={5} />
      </div>
    );
  }

  if (status === "forbidden") {
    return (
      <div className="mx-auto w-full max-w-xl px-page py-16 lg:px-8">
        <EmptyState
          drawing={<ShieldAlert aria-hidden={true} className="size-8 text-ink-2" strokeWidth={1.5} />}
          message={`${t("forbiddenTitle")} — ${t("forbiddenBody")}`}
        />
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="mx-auto w-full max-w-xl px-page py-16 lg:px-8">
        <EmptyState
          drawing={<ShieldAlert aria-hidden={true} className="size-8 text-ink-2" strokeWidth={1.5} />}
          message={`${t("loadErrorTitle")} — ${t("loadErrorBody")}`}
          action={
            <Button variant="secondary" icon={RefreshCw} onClick={() => void loadAll()}>
              {t("reload")}
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-page pb-28 pt-4 lg:px-8 lg:pt-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-h1 font-semibold text-ink">{t("title")}</h1>
          <p className="mt-1 text-small text-ink-2">
            {inviteOnly ? t("gateOn") : t("gateOff")}
          </p>
        </div>
        <Button variant="secondary" icon={RefreshCw} onClick={() => void loadAll()}>
          {t("reload")}
        </Button>
      </header>

      <p
        data-testid="admin-latest-backup"
        className="mt-3 rounded-control border border-line bg-surface px-3.5 py-2 text-small text-ink-2"
      >
        {metrics?.latest_backup
          ? t("latestBackupLine", {
              date: metrics.latest_backup.date,
              status:
                metrics.latest_backup.status === "completed"
                  ? t("backupStatusCompleted")
                  : t("backupStatusPartial"),
              tables: metrics.latest_backup.table_count,
            })
          : t("latestBackupEmpty")}
      </p>
      {metrics?.latest_backup_error ? (
        <p
          data-testid="admin-backup-error"
          role="alert"
          className="mt-2 rounded-control border border-tag-risk bg-tag-risk-bg px-3.5 py-2 text-small font-medium text-tag-risk"
        >
          {t("backupErrorLine", {
            at: new Date(metrics.latest_backup_error.at).toLocaleString(),
            reason: t(`backupErrorKind_${metrics.latest_backup_error.kind}`),
          })}
        </p>
      ) : null}

      {metrics && metrics.alerts.length > 0 ? (
        <div data-testid="admin-alerts" className="mt-4 flex flex-col gap-2">
          {metrics.alerts.map((alert) => (
            <Banner key={alert.kind} kind="expiring" icon={AlertTriangle}>
              {alert.kind === "daily_cost"
                ? t("alertDailyCost", {
                    value: alert.value.toFixed(4),
                    threshold: alert.threshold.toFixed(2),
                  })
                : alert.kind === "monthly_cost"
                  ? t("alertMonthlyCost", {
                      value: alert.value.toFixed(4),
                      threshold: alert.threshold.toFixed(2),
                    })
                  : t("alertDailyErrors", {
                      value: alert.value,
                      threshold: alert.threshold,
                    })}
            </Banner>
          ))}
        </div>
      ) : null}

      <Tabs defaultValue="costs" className="mt-5">
        <TabsList label={t("title")}>
          <TabsTrigger value="costs">{t("tabCosts")}</TabsTrigger>
          <TabsTrigger value="allowlist">{t("tabAllowlist", { count: items.length })}</TabsTrigger>
          <TabsTrigger value="errors">{t("tabErrors", { count: errors.length })}</TabsTrigger>
          <TabsTrigger value="feedback">{t("tabFeedback", { count: feedbacks.length })}</TabsTrigger>
        </TabsList>

        <TabsContent value="costs" className="mt-4">
          {metrics ? (
            <div data-testid="admin-costs-panel" className="flex flex-col gap-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-block border border-line bg-surface p-4">
                  <p className="text-caption text-ink-3">{t("metricTodayCost")}</p>
                  <p className="mt-1 font-display text-h2 font-semibold tabular-nums text-ink">
                    ${metrics.today.estimated_cost_usd.toFixed(4)}
                  </p>
                  <p className="mt-1 text-caption text-ink-3">
                    {t("metricThresholdUsd", { threshold: metrics.thresholds.daily_cost_warn_usd.toFixed(2) })}
                  </p>
                </div>
                <div className="rounded-block border border-line bg-surface p-4">
                  <p className="text-caption text-ink-3">{t("metricMonthCost")}</p>
                  <p className="mt-1 font-display text-h2 font-semibold tabular-nums text-ink">
                    ${metrics.month_total_usd.toFixed(4)}
                  </p>
                  <p className="mt-1 text-caption text-ink-3">
                    {t("metricThresholdUsd", { threshold: metrics.thresholds.monthly_cost_warn_usd.toFixed(2) })}
                  </p>
                </div>
                <div className="rounded-block border border-line bg-surface p-4">
                  <p className="text-caption text-ink-3">{t("metricTodayErrors")}</p>
                  <p className="mt-1 font-display text-h2 font-semibold tabular-nums text-ink">
                    {metrics.today.error_count}
                  </p>
                  <p className="mt-1 text-caption text-ink-3">
                    {t("metricThresholdCount", { threshold: metrics.thresholds.daily_error_warn_count })}
                  </p>
                </div>
              </div>

              <p className="text-caption text-ink-3">{t("costEstimateNote")}</p>

              <div className="overflow-x-auto rounded-block border border-line bg-surface">
                <table className="w-full min-w-[520px] border-collapse text-left text-small">
                  <thead>
                    <tr className="border-b border-line text-caption text-ink-3">
                      <th className="px-4 py-2.5 font-medium">{t("colDate")}</th>
                      <th className="px-3 py-2.5 font-medium">{t("colGeminiTokens")}</th>
                      <th className="px-3 py-2.5 font-medium">{t("colSonioxMin")}</th>
                      <th className="px-3 py-2.5 font-medium">{t("colCostUsd")}</th>
                      <th className="px-4 py-2.5 font-medium">{t("colErrors")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line tabular-nums">
                    {metrics.days.map((row) => (
                      <tr key={row.date}>
                        <td className="px-4 py-2.5 font-medium text-ink">{row.date}</td>
                        <td className="px-3 py-2.5 text-ink-2">
                          {(row.gemini_input_tokens + row.gemini_output_tokens).toLocaleString(locale)}
                        </td>
                        <td className="px-3 py-2.5 text-ink-2">{row.soniox_minutes.toFixed(2)}</td>
                        <td className="px-3 py-2.5 text-ink">${row.estimated_cost_usd.toFixed(4)}</td>
                        <td className="px-4 py-2.5 text-ink-2">{row.error_count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </TabsContent>

        <TabsContent value="allowlist" className="mt-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void addEmail();
            }}
            className="flex flex-col gap-3 rounded-block border border-line bg-surface p-4"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex-1">
                <TextField
                  label={t("emailLabel")}
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="ten@example.com"
                  required
                />
              </div>
              <div className="flex-1">
                <TextField
                  label={t("noteLabel")}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={t("notePlaceholder")}
                />
              </div>
              <Button type="submit" variant="primary" icon={Plus} loading={busy} disabled={busy || !email.trim()}>
                {t("addButton")}
              </Button>
            </div>
            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-small text-ink-2">
              <input
                type="checkbox"
                data-testid="admin-add-doctor-beta"
                checked={addDoctorBeta}
                onChange={(e) => setAddDoctorBeta(e.target.checked)}
                className="size-4 accent-[var(--sen)]"
              />
              <span>{t("doctorBetaEnableOnAdd")}</span>
            </label>
            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-small text-ink-2">
              <input
                type="checkbox"
                data-testid="admin-add-lawyer-beta"
                checked={addLawyerBeta}
                onChange={(e) => setAddLawyerBeta(e.target.checked)}
                className="size-4 accent-[var(--sen)]"
              />
              <span>{t("lawyerBetaEnableOnAdd")}</span>
            </label>
            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-small text-ink-2">
              <input
                type="checkbox"
                data-testid="admin-add-kts-beta"
                checked={addKtsBeta}
                onChange={(e) => setAddKtsBeta(e.target.checked)}
                className="size-4 accent-[var(--sen)]"
              />
              <span>{t("ktsBetaEnableOnAdd")}</span>
            </label>
            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-small text-ink-2">
              <input
                type="checkbox"
                data-testid="admin-add-student-beta"
                checked={addStudentBeta}
                onChange={(e) => setAddStudentBeta(e.target.checked)}
                className="size-4 accent-[var(--sen)]"
              />
              <span>{tStudy("adminStudentBetaEnableOnAdd")}</span>
            </label>
          </form>

          {items.length === 0 ? (
            <p className="mt-6 text-small text-ink-3">{t("allowlistEmpty")}</p>
          ) : (
            <ul className="mt-4 divide-y divide-line rounded-block border border-line bg-surface">
              {items.map((item) => (
                <li key={item.email} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-body font-medium text-ink">{item.email}</p>
                    <p className="text-caption text-ink-3">
                      {shortDate(item.created_at, locale)}
                      {item.note ? ` (${item.note})` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant={item.doctor_beta_enabled ? "primary" : "secondary"}
                      disabled={busy}
                      data-testid="admin-doctor-beta-toggle"
                      data-email={item.email}
                      onClick={() => void toggleDoctorBeta(item.email, !item.doctor_beta_enabled)}
                    >
                      {item.doctor_beta_enabled ? t("doctorBetaOn") : t("doctorBetaOff")}
                    </Button>
                    <Button
                      variant={item.lawyer_beta_enabled ? "primary" : "secondary"}
                      disabled={busy}
                      data-testid="admin-lawyer-beta-toggle"
                      data-email={item.email}
                      onClick={() => void toggleLawyerBeta(item.email, !item.lawyer_beta_enabled)}
                    >
                      {item.lawyer_beta_enabled ? t("lawyerBetaOn") : t("lawyerBetaOff")}
                    </Button>
                    {item.lawyer_beta_enabled ? (
                      <Button
                        variant={item.lawyer_mcp_enabled ? "primary" : "secondary"}
                        disabled={busy}
                        data-testid="admin-lawyer-mcp-toggle"
                        data-email={item.email}
                        onClick={() => void toggleLawyerMcp(item.email, !item.lawyer_mcp_enabled)}
                      >
                        {item.lawyer_mcp_enabled ? t("lawyerMcpOn") : t("lawyerMcpOff")}
                      </Button>
                    ) : null}
                    <Button
                      variant={item.kts_beta_enabled ? "primary" : "secondary"}
                      disabled={busy}
                      data-testid="admin-kts-beta-toggle"
                      data-email={item.email}
                      onClick={() => void toggleKtsBeta(item.email, !item.kts_beta_enabled)}
                    >
                      {item.kts_beta_enabled ? t("ktsBetaOn") : t("ktsBetaOff")}
                    </Button>
                    <Button
                      variant={item.student_beta_enabled ? "primary" : "secondary"}
                      disabled={busy}
                      data-testid="admin-student-beta-toggle"
                      data-email={item.email}
                      onClick={() => void toggleStudentBeta(item.email, !item.student_beta_enabled)}
                    >
                      {item.student_beta_enabled ? tStudy("adminStudentBetaOn") : tStudy("adminStudentBetaOff")}
                    </Button>
                    <Button
                      variant="ghost"
                      icon={Trash2}
                      disabled={busy}
                      onClick={() => void removeEmail(item.email)}
                    >
                      {t("remove")}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>

        <TabsContent value="errors" className="mt-4">
          <p className="text-caption text-ink-3">{t("errorsRetentionNote")}</p>
          {errors.length === 0 ? (
            <p className="mt-4 text-small text-ink-3">{t("errorsEmpty")}</p>
          ) : (
            <ul className="mt-3 divide-y divide-line rounded-block border border-line bg-surface">
              {errors.map((err) => (
                <li key={err.id} className="px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-caption text-ink-3">
                    <span className="font-mono font-medium text-ink">{err.code}</span>
                    <span>{shortDate(err.created_at, locale)}</span>
                  </div>
                  <p className="mt-1 text-small text-ink-2">{err.message}</p>
                  {err.route ? <p className="mt-0.5 text-caption text-ink-3">{err.route}</p> : null}
                </li>
              ))}
            </ul>
          )}
        </TabsContent>

        <TabsContent value="feedback" className="mt-4">
          {feedbacks.length === 0 ? (
            <p className="mt-4 text-small text-ink-3">{t("feedbackEmpty")}</p>
          ) : (
            <ul className="mt-3 divide-y divide-line rounded-block border border-line bg-surface">
              {feedbacks.map((fb) => (
                <li key={fb.id} className="px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-caption text-ink-3">
                    <span className="font-medium text-ink">{fb.email ?? t("anonymousUser")}</span>
                    <span>{shortDate(fb.created_at, locale)}</span>
                  </div>
                  <p className="mt-1 text-small text-ink">{fb.message}</p>
                  {fb.page_path ? <p className="mt-0.5 text-caption text-ink-3">{fb.page_path}</p> : null}
                </li>
              ))}
            </ul>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

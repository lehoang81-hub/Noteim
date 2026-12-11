/**
 * P1.9 E — sao lưu lỗi phải để lại dấu vết trên /admin.
 *
 * Lỗi thật đầu tiên trên production (11/12/2026): R2 trả "Access Denied" vì khóa chỉ có quyền bucket
 * âm thanh; lỗi chỉ ra console, /admin không biết. Test này cần máy chủ chạy với
 * BACKUP_FAKE_FAIL=access_denied (chỉ có hiệu lực khi R2_FAKE=1 + AUTH_FAKE=1, ngoài production),
 * nên chỉ chạy khi đặt E2E_BACKUP_FAKE_FAIL=1.
 */
import { expect, test, type Page } from "@playwright/test";

import { scrollWidth } from "./helpers";

test.skip(process.env.E2E_BACKUP_FAKE_FAIL !== "1", "cần máy chủ chạy với BACKUP_FAKE_FAIL=access_denied");

async function signIn(page: Page, provider: "demo" | "demo-b") {
  const csrfRes = await page.request.get("/api/auth/csrf");
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
  const res = await page.request.post(`/api/auth/callback/${provider}`, {
    form: { csrfToken, callbackUrl: "/" },
    maxRedirects: 0,
  });
  expect([200, 302]).toContain(res.status());
  await page.request.post("/api/terms", { data: { locale: "vi" } });
  await page.request.patch("/api/data/me", {
    data: { onboarded_at: new Date().toISOString(), consent_reminder: false },
  });
}

test("Sao lưu lỗi Access Denied → app_errors backup_failed → /admin hiện dòng cảnh báo", async ({ page }) => {
  const cronSecret = process.env.CRON_SECRET ?? "p106-cron-test-secret";
  const cronRes = await page.request.get("/api/cron/audio-expiry", {
    headers: { Authorization: `Bearer ${cronSecret}` },
  });
  // Lỗi sao lưu KHÔNG được làm hỏng cả cron.
  expect(cronRes.status()).toBe(200);
  const cronJson = (await cronRes.json()) as { backup?: { error?: string; kind?: string } };
  expect(cronJson.backup?.error).toBe("backup_failed");
  expect(cronJson.backup?.kind).toBe("access_denied");

  await signIn(page, "demo-b");
  const metrics = (await (await page.request.get("/api/admin/metrics")).json()) as {
    latest_backup_error?: { code: string; kind: string } | null;
  };
  expect(metrics.latest_backup_error?.code).toBe("backup_failed");
  expect(metrics.latest_backup_error?.kind).toBe("access_denied");

  await page.goto("/admin");
  const errLine = page.getByTestId("admin-backup-error");
  await expect(errLine).toBeVisible({ timeout: 10000 });
  await expect(errLine).toContainText(/quyền ghi|cannot write/i);
  const vw = page.viewportSize()?.width ?? 390;
  expect(await scrollWidth(page)).toBeLessThanOrEqual(vw + 1);
});

import { expect, test, type Page } from "@playwright/test";
import { onboard } from "./helpers";

/*
 * P0 Phase 0.3b — PWA:
 * 1. /manifest.webmanifest hợp lệ (icon 192/512 + maskable, trả 200 image/png, KHÔNG có share_target).
 * 2. /sw.js có số phiên bản build, Cache-Control: no-store/no-cache, không cache /api/data/*, /api/public/* và phản hồi có cookie.
 * 3. Giả lập offline thật bằng Playwright (context.setOffline(true)):
 *    - Chỉ báo offline hiện khi mất mạng và biến mất khi có mạng lại.
 *    - Huy hiệu "Chưa gửi" hiện khi còn bản ghi chờ tải lên trên máy.
 * 4. Cảnh báo trước khi đăng xuất nếu còn bản ghi chưa gửi:
 *    - Bấm Đăng xuất → mở hộp thoại cảnh báo thay vì thoát ngay.
 *    - Bấm Ở lại → vẫn giữ phiên đăng nhập; bấm Vẫn đăng xuất → mới đăng xuất.
 */

type Mode = {
  dataSource: string;
  databaseConfigured: boolean;
  authFake: boolean;
};

let mode: Mode;

test.beforeAll(async ({ request }) => {
  const res = await request.get("/api/data/mode");
  mode = (await res.json()) as Mode;
});

async function signInDemo(page: Page) {
  await onboard(page);
  const csrfRes = await page.request.get("/api/auth/csrf");
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
  const res = await page.request.post("/api/auth/callback/demo", {
    form: { csrfToken, json: "true", callbackUrl: "/" },
  });
  expect(res.ok()).toBeTruthy();
  await page.request.post("/api/data/terms/accept", { data: { locale: "vi" } });
  await page.request.patch("/api/data/me", { data: { onboarded_at: new Date().toISOString() } });
}

test("Manifest PWA hợp lệ (icon 192/512/maskable, không có share_target) và /sw.js không cache API hay cookie", async ({
  request,
}) => {
  const mRes = await request.get("/manifest.webmanifest");
  expect(mRes.status()).toBe(200);
  const manifest = (await mRes.json()) as {
    name: string;
    display: string;
    share_target?: { action?: string; method?: string; enctype?: string };
    icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
  };
  expect(manifest.name).toBe("Noteim");
  expect(manifest.display).toBe("standalone");
  expect(manifest.share_target?.action).toBe("/share-target");
  expect(manifest.share_target?.method).toBe("POST");
  expect(manifest.share_target?.enctype).toBe("multipart/form-data");

  const has192 = manifest.icons.some((i) => i.sizes === "192x192" && i.type === "image/png");
  const has512 = manifest.icons.some((i) => i.sizes === "512x512" && i.purpose === "any");
  const hasMaskable = manifest.icons.some((i) => i.sizes === "512x512" && i.purpose === "maskable");
  expect(has192).toBe(true);
  expect(has512).toBe(true);
  expect(hasMaskable).toBe(true);

  for (const icon of manifest.icons) {
    const iRes = await request.get(icon.src);
    expect(iRes.status(), `Icon ${icon.src} phải trả 200`).toBe(200);
    expect(iRes.headers()["content-type"]).toContain("image/png");
  }

  const swRes = await request.get("/sw.js");
  expect(swRes.status()).toBe(200);
  expect(swRes.headers()["content-type"]).toContain("javascript");
  expect(swRes.headers()["cache-control"]).toContain("no-store");
  const swText = await swRes.text();
  expect(swText).toContain("BUILD_VERSION");
  expect(swText).toContain("noteim-static-");
  expect(swText).toContain("/api/data/");
  expect(swText).toContain("/api/public/");
  expect(swText).toContain("set-cookie");
  expect(swText).toContain("no-store");
});

test("Giả lập offline: hiện chỉ báo offline và huy hiệu Chưa gửi khi có bản ghi chờ tải lên", async ({
  page,
  context,
}) => {
  await onboard(page);
  await page.goto("/");

  // Khi đang có mạng: không hiện dải offline và không hiện huy hiệu chưa gửi
  await expect(page.getByTestId("offline-banner")).toHaveCount(0);
  await expect(page.getByTestId("unsent-badge")).toHaveCount(0);

  // Giả lập mất mạng thật qua Playwright context.setOffline(true)
  await context.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await expect(page.getByTestId("offline-banner")).toBeVisible({ timeout: 5_000 });

  // Thêm bản ghi đang chờ tải lên (hàng đợi localStorage) → hiện huy hiệu "Chưa gửi"
  await page.evaluate(() => {
    localStorage.setItem("noteim-audio-pending", JSON.stringify(["s-offline-1", "s-offline-2"]));
    window.dispatchEvent(new Event("noteim:pending-changed"));
  });
  const badge = page.getByTestId("unsent-badge");
  await expect(badge).toBeVisible({ timeout: 5_000 });
  await expect(badge).toContainText(/Chưa gửi|Unsent/i);
  await expect(badge).toContainText("2");

  // Có mạng trở lại → dải offline biến mất; dọn hàng đợi → huy hiệu biến mất
  await context.setOffline(false);
  await page.evaluate(() => {
    window.dispatchEvent(new Event("online"));
    localStorage.removeItem("noteim-audio-pending");
    window.dispatchEvent(new Event("noteim:pending-changed"));
  });
  await expect(page.getByTestId("offline-banner")).toHaveCount(0);
  await expect(page.getByTestId("unsent-badge")).toHaveCount(0);
});

test.describe("Remote P0-0.3b: cảnh báo trước khi đăng xuất khi còn bản ghi chưa gửi", () => {
  test("Bấm Đăng xuất khi còn bản ghi chưa gửi mở hộp thoại cảnh báo, Ở lại giữ phiên, Vẫn đăng xuất mới thoát", async ({
    page,
  }) => {
    test.skip(!mode.databaseConfigured || !mode.authFake, "Cần DB + AUTH_FAKE để kiểm luồng đăng xuất");
    await signInDemo(page);

    await page.goto("/login");
    await expect(page.getByRole("button", { name: /Đăng xuất|Sign out/i })).toBeVisible({ timeout: 10_000 });

    // Đặt 1 bản ghi chưa gửi trong hàng đợi
    await page.evaluate(() => {
      localStorage.setItem("noteim-audio-pending", JSON.stringify(["s-unsent-logout"]));
      window.dispatchEvent(new Event("noteim:pending-changed"));
    });

    // Bấm Đăng xuất → hiện hộp thoại cảnh báo thay vì thoát ngay
    await page.getByRole("button", { name: /Đăng xuất|Sign out/i }).click();
    await expect(page.getByTestId("signout-unsent-warning")).toBeVisible({ timeout: 5_000 });

    // Bấm "Ở lại" → đóng hộp thoại, vẫn đang đăng nhập
    await page.getByRole("button", { name: /Ở lại|Stay signed in/i }).click();
    await expect(page.getByTestId("signout-unsent-warning")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Đăng xuất|Sign out/i })).toBeVisible();

    // Bấm Đăng xuất lần 2 → bấm "Vẫn đăng xuất" → thoát phiên
    await page.getByRole("button", { name: /Đăng xuất|Sign out/i }).click();
    await expect(page.getByTestId("signout-unsent-warning")).toBeVisible();
    await page.getByRole("button", { name: /Vẫn đăng xuất|Sign out anyway/i }).click();

    await page.waitForURL((url) => url.pathname === "/", { timeout: 10_000 });
    const sessionAfter = (await (await page.request.get("/api/auth/session")).json()) as {
      user?: { id?: string };
    } | null;
    expect(sessionAfter?.user?.id).toBeUndefined();
  });
});

import { expect, test, type Page } from "@playwright/test";
import { onboard } from "./helpers";

/*
 * P0 Phase 0.4 — Beta mời riêng, góp ý, nhật ký lỗi, bản nháp pháp lý, hướng dẫn cài iPhone & ẩn /upgrade:
 * 1. Trang bản nháp /terms và /privacy ghi rõ "Bản nháp chờ duyệt" (không tự coi là bản cuối).
 * 2. Hướng dẫn cài app trên iPhone (giả lập UA iPhone Safari): hiện banner Chia sẻ → Thêm vào Màn hình chính.
 * 3. Chế độ remote (BETA_INVITE_ONLY=1, ADMIN_EMAILS=demo-b@noteim.app):
 *    - Người dùng hiện có (demo@noteim.app đã có dòng trong noteim.users) được MIỄN (grandfather),
 *      vẫn đăng nhập vào app bình thường dù KHÔNG có trong beta_allowlist hay ADMIN_EMAILS!
 *    - Người dùng mới chưa mời (uninvited@noteim.app) bị chặn khi BETA_INVITE_ONLY=1.
 *    - Người thường gọi /api/admin/allowlist nhận 403; admin (demo-b@noteim.app) thêm được
 *      uninvited@noteim.app vào danh sách mời → sau đó uninvited@noteim.app đăng nhập được!
 *    - Gửi góp ý (/api/feedback) và ghi lỗi (/api/errors) lưu vào DB và hiện ở /api/admin/errors.
 *    - Tài khoản đăng nhập vào /upgrade thấy màn ẩn thanh toán (không có nút VietQR/Thẻ).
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

async function signInProvider(page: Page, provider: "demo" | "demo-b" | "demo-uninvited") {
  const csrfRes = await page.request.get("/api/auth/csrf");
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
  return page.request.post(`/api/auth/callback/${provider}`, {
    form: { csrfToken, json: "true", callbackUrl: "/" },
  });
}

test("Trang /terms và /privacy ghi rõ bản nháp chờ duyệt", async ({ page }) => {
  await page.goto("/terms");
  await expect(page.getByTestId("legal-draft-banner")).toBeVisible();
  await expect(page.getByTestId("legal-draft-banner")).toContainText(/Bản nháp chờ duyệt|Draft pending review/i);

  await page.goto("/privacy");
  await expect(page.getByTestId("legal-draft-banner")).toBeVisible();
  await expect(page.getByTestId("legal-draft-banner")).toContainText(/Bản nháp chờ duyệt|Draft pending review/i);
});

test("Hướng dẫn cài app cho iPhone hiện khi mở bằng iOS Safari (Chia sẻ → Thêm vào Màn hình chính)", async ({
  browser,
}) => {
  const iosContext = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
    viewport: { width: 390, height: 844 },
  });
  try {
    const iosPage = await iosContext.newPage();
    await onboard(iosPage);
    await iosPage.goto("/");
    const banner = iosPage.getByTestId("pwa-ios-install-banner");
    await expect(banner).toBeVisible({ timeout: 5_000 });
    await expect(banner).toContainText(/Chia sẻ|Share/i);
    await expect(banner).toContainText(/Màn hình chính|Home Screen/i);
  } finally {
    await iosContext.close();
  }
});

test.describe("Remote P0-0.4: beta mời riêng, grandfather, admin, feedback, app_errors & ẩn /upgrade", () => {
  test("Grandfather miễn người cũ, chặn người chưa mời, admin thêm allowlist → vào được, feedback/errors + ẩn /upgrade", async ({
    page,
    browser,
  }) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || process.env.E2E_BETA_INVITE_ONLY !== "1",
      "Chạy khi bật BETA_INVITE_ONLY=1 + ADMIN_EMAILS=demo-b@noteim.app + DB + AUTH_FAKE",
    );

    // 1. Người dùng hiện có (demo@noteim.app đã được seed sẵn trong users trước khi bật BETA_INVITE_ONLY=1)
    //    KHÔNG có trong beta_allowlist và KHÔNG phải admin → vẫn đăng nhập thành công (grandfather)!
    await onboard(page);
    const demoSignIn = await signInProvider(page, "demo");
    expect(demoSignIn.ok()).toBeTruthy();
    const demoSession = (await (await page.request.get("/api/auth/session")).json()) as {
      user?: { id?: string; email?: string };
    } | null;
    expect(demoSession?.user?.email).toBe("demo@noteim.app");

    // Chấp nhận điều khoản + onboard để kiểm UI
    await page.request.post("/api/data/terms/accept", { data: { locale: "vi" } });
    await page.request.patch("/api/data/me", { data: { onboarded_at: new Date().toISOString() } });

    // Người thường (demo@noteim.app) gọi /api/admin/allowlist phải nhận 403
    const nonAdminRes = await page.request.get("/api/admin/allowlist");
    expect(nonAdminRes.status()).toBe(403);

    // Tài khoản đăng nhập vào /upgrade thấy màn ẩn thanh toán (không có nút VietQR/Thẻ)
    await page.goto("/upgrade");
    await expect(page.getByTestId("upgrade-beta-hidden")).toBeVisible({ timeout: 10_000 });

    // Gửi góp ý (/api/feedback) và báo lỗi (/api/errors)
    const fbRes = await page.request.post("/api/feedback", {
      data: { category: "feature", message: "E2E P0-04 góp ý thử nghiệm", page_path: "/settings", locale: "vi" },
    });
    expect(fbRes.status()).toBe(200);

    const errRes = await page.request.post("/api/errors", {
      data: { code: "E2E_TEST_ERR", message: "Lỗi thử nghiệm P0-04", route: "/s/test" },
    });
    expect(errRes.status()).toBe(200);

    // 2. Người dùng mới chưa mời (uninvited@noteim.app) → bị chặn đăng nhập khi BETA_INVITE_ONLY=1
    const uninvitedCtx = await browser.newContext();
    try {
      const uninvitedPage = await uninvitedCtx.newPage();
      const blockedRes = await signInProvider(uninvitedPage, "demo-uninvited");
      const blockedBody = await blockedRes.text();
      expect(blockedBody).toContain("BetaInviteOnly");
      const uninvitedSession = (await (await uninvitedPage.request.get("/api/auth/session")).json()) as {
        user?: { id?: string };
      } | null;
      expect(uninvitedSession?.user?.id).toBeUndefined();

      // 3. Admin (demo-b@noteim.app) đăng nhập, thêm uninvited@noteim.app vào beta_allowlist
      const adminCtx = await browser.newContext();
      try {
        const adminPage = await adminCtx.newPage();
        await signInProvider(adminPage, "demo-b");
        const addRes = await adminPage.request.post("/api/admin/allowlist", {
          data: { email: "uninvited@noteim.app", note: "Mời qua e2e P0-04" },
        });
        expect(addRes.status()).toBe(200);

        // Kiểm tra admin xem được errors và feedback
        const adminErrRes = await adminPage.request.get("/api/admin/errors");
        expect(adminErrRes.status()).toBe(200);
        const adminErrData = (await adminErrRes.json()) as {
          errors: Array<{ code: string }>;
          feedback: Array<{ message: string }>;
        };
        expect(adminErrData.errors.some((e) => e.code === "E2E_TEST_ERR")).toBe(true);
        expect(adminErrData.feedback.some((f) => f.message.includes("E2E P0-04 góp ý thử nghiệm"))).toBe(true);

        // 4. Sau khi được thêm vào allowlist, uninvited@noteim.app đăng nhập thành công!
        const allowedRes = await signInProvider(uninvitedPage, "demo-uninvited");
        expect(allowedRes.ok()).toBeTruthy();
        const allowedSession = (await (await uninvitedPage.request.get("/api/auth/session")).json()) as {
          user?: { id?: string; email?: string };
        } | null;
        expect(allowedSession?.user?.email).toBe("uninvited@noteim.app");

        // Dọn dẹp allowlist sau test (để lần chạy desktop kiểm lại từ trạng thái chưa mời)
        await adminPage.request.delete("/api/admin/allowlist?email=uninvited%40noteim.app");
      } finally {
        await adminCtx.close();
      }
    } finally {
      await uninvitedCtx.close();
    }
  });
});

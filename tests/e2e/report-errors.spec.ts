/**
 * việc 3 (14/12) — gửi lỗi phía trình duyệt về máy chủ.
 *
 * Trước đây lỗi trên máy người dùng không ai thấy được: route POST /api/errors
 * có từ P0 nhưng không code client nào gọi tới. Bài kiểm trên nguồn mock:
 *
 * A. Cờ thử nghiệm renderError (chỉ bản cho phép cờ) nổ trang → thấy màn lỗi
 *    "Chưa mở được trang" (global-error, throw trong layout (app) bubble lên
 *    ranh giới gốc; lỗi nổ trong trang thì hiện màn "Chưa mở được trang này"
 *    của error.tsx cùng dùng một hàm báo lỗi) và app gửi MỘT lỗi code "render"
 *    về /api/errors (đón yêu cầu bằng page.route — nguồn mock không có DB nên
 *    kiểm mức "gửi đúng payload"; lưu app_errors do route P0 có sẵn xử lý).
 * B. Gắn window.onerror một lần: dispatch một lỗi JS chưa bắt → thêm một yêu
 *    cầu code "window_error" (payload không có nội dung buổi, message ≤ 300).
 *
 * Playwright page.route KHÔNG chặn navigator.sendBeacon (beacon đi ngoài đường
 * chặn) — tắt sendBeacon trong trang để module rơi về fetch keepalive, route
 * chặn được; sendBeacon thật đã được unit test nhánh nếu/không theo khuôn.
 *
 * Mục xem lỗi gần nhất trong /admin đã có từ P0 (tab "Lỗi", GET
 * /api/admin/errors chỉ quản trị viên) — không cần thêm màn.
 */
import { expect, test } from "@playwright/test";

import { onboard, setDebugFlags } from "./helpers";

test.use({
  launchOptions: {
    executablePath: process.env.PW_CHROMIUM_PATH || undefined,
    args: ["--disable-dev-shm-usage"],
  },
});

/** Tắt sendBeacon để báo lỗi đi qua fetch keepalive — page.route chặn được. */
async function withoutBeacon(page: Parameters<typeof onboard>[0]) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "sendBeacon", { value: undefined, configurable: true });
  });
}

test("ép lỗi render → màn 'Chưa mở được trang' + một yêu cầu POST /api/errors code=render", async ({ page }) => {
  test.setTimeout(90_000);
  await withoutBeacon(page);
  const bodies: string[] = [];
  await page.route("**/api/errors", async (route) => {
    bodies.push(route.request().postData() ?? "");
    await route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true,"stored":false}' });
  });

  await onboard(page);
  await setDebugFlags(page, { renderError: true, panel: false });

  // Thấy màn lỗi (global-error dùng chữ đặt sẵn vì không có nhà cung cấp ngôn ngữ)
  await expect(page.getByRole("heading", { name: "Chưa mở được trang" })).toBeVisible({ timeout: 15_000 });

  // App gửi lỗi về máy chủ: đúng code, đúng route, message ≤ 300
  await expect.poll(() => bodies.length).toBeGreaterThan(0);
  const payload = JSON.parse(bodies[0]) as { code: string; message: string; route: string };
  expect(payload.code).toBe("render");
  expect(payload.route).toBe("/");
  expect(payload.message.length).toBeGreaterThan(0);
  expect(payload.message.length).toBeLessThanOrEqual(300);
});

test("window.onerror gắn một lần: lỗi JS chưa bắt → thêm yêu cầu code=window_error", async ({ page }) => {
  test.setTimeout(90_000);
  await withoutBeacon(page);
  const bodies: string[] = [];
  await page.route("**/api/errors", async (route) => {
    bodies.push(route.request().postData() ?? "");
    await route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true,"stored":false}' });
  });

  await onboard(page);
  await page.evaluate(() => {
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("e2e loi chua bat rieng") }));
  });

  await expect.poll(() => bodies.length).toBeGreaterThan(0);
  const payload = JSON.parse(bodies[bodies.length - 1]) as { code: string; message: string };
  expect(payload.code).toBe("window_error");
  expect(payload.message).toContain("e2e loi chua bat rieng");
  expect(payload.message.length).toBeLessThanOrEqual(300);
});

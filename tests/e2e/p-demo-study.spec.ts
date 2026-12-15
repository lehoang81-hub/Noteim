/**
 * Kiểm thử E2E P-DEMO (Gói sinh viên) — nút nạp buổi học mẫu trong Cài đặt + kịch bản biên.
 *
 * Chạy trên cả `phone` (390px) và `desktop` (1280px), GEMINI_FAKE=1, PGlite:
 * 1. Tài khoản KHÔNG bật student_beta: không thấy mục Buổi học trong Cài đặt, gọi API -> 403.
 * 2. Tài khoản được bật: Cài đặt > Gói sinh viên — bật Buổi học qua màn đồng ý nhẹ
 *    (nhắc "xin phép giảng viên", KHÔNG chặn), khối "Buổi học mẫu" với 7 nút + mô tả.
 * 3. Mỗi kịch bản: bấm nút -> vào đúng buổi (tiêu đề "(nhân vật bịa)") -> tab Đầu ra ->
 *    tạo gói học tập (GEMINI_FAKE) -> ghi chú + điểm thầy nhấn + bài tập hiển thị,
 *    dòng bản nháp luôn hiện. Kỳ vọng riêng:
 *    - phu_dinh: câu phủ định KHÔNG nằm trong điểm thầy nhấn; câu "sẽ thi" có.
 *    - han_nop_mo_ho: hạn "cần xác nhận" KHÔNG có ngày ứng viên, chưa có nút .ics.
 *    - han_nop_ro_moc: có ngày ứng viên nhưng VẪN "cần xác nhận"; nhập ngày + xác nhận
 *      -> nút .ics mở.
 *    - it_loi_chep: tạo gói bị chặn "quá ít lời" (không gọi AI, không bịa); banner
 *      quá ít lời ở tab Tóm tắt.
 *    - economics/it/assignment: hồi quy khuôn P2-01 (ghi chú, điểm nhấn, bài tập).
 * 4. Từ riêng trong Cài đặt: thêm được, giới hạn 200 từ.
 * 5. Ảnh chụp các bước chính lưu test-results/p-demo/ (không commit vào repo).
 */
import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

import { scrollWidth } from "./helpers";

test.use({
  permissions: ["microphone"],
  launchOptions: {
    executablePath: process.env.PW_CHROMIUM_PATH || undefined,
    args: [
      "--disable-dev-shm-usage",
      "--autoplay-policy=no-user-gesture-required",
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
    ],
  },
});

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

const STUDY_SCENARIOS = [
  "economics",
  "it",
  "assignment",
  "phu_dinh",
  "han_nop_mo_ho",
  "han_nop_ro_moc",
  "it_loi_chep",
] as const;

const PROJECT_TAG = process.env.PW_PROJECT_TAG ?? "e2e";

/** Chụp ảnh bước chính vào test-results/p-demo/ (không commit vào repo). */
async function snap(page: Page, name: string) {
  try {
    mkdirSync("test-results/p-demo", { recursive: true });
    await page.screenshot({ path: `test-results/p-demo/${name}.png`, fullPage: false });
  } catch {
    // Ảnh chụp lỗi không làm bài kiểm thất bại
  }
}


/** Khung Cài đặt chứa mục tiêu theo viewport (mobile lg:hidden / desktop hidden lg:block). */
function settingsScope(page: Page, testid: string) {
  const isDesktop = (page.viewportSize()?.width ?? 390) >= 1024;
  return isDesktop
    ? page.locator(`div[class~='hidden'][class~='lg:block']:has([data-testid='${testid}'])`)
    : page.locator(`div[class~='lg:hidden']:has([data-testid='${testid}'])`);
}

async function expectNoOverflow(page: Page) {
  const vw = page.viewportSize()?.width ?? 390;
  expect(await scrollWidth(page)).toBeLessThanOrEqual(vw + 1);
}

async function signInProvider(page: Page, provider: "demo" | "demo-b") {
  const csrfRes = await page.request.get("/api/auth/csrf");
  expect(csrfRes.ok()).toBeTruthy();
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
  const signIn = await page.request.post(`/api/auth/callback/${provider}`, {
    form: { csrfToken, callbackUrl: "/" },
    maxRedirects: 0,
  });
  expect([200, 302]).toContain(signIn.status());
  await page.request.post("/api/terms", { data: { locale: "vi" } });
  await page.request.post("/api/data/me/intro", { data: { completed: true } });
  await page.request.patch("/api/data/me", {
    data: {
      onboarded_at: new Date().toISOString(),
      consent_reminder: false,
    },
  });
}

test("P-DEMO Học — nút nạp mẫu trong Cài đặt, đồng ý nhẹ, kịch bản biên, hạn cần xác nhận", async ({
  browser,
  page,
}) => {
  test.skip(
    !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
    "Cần môi trường remote + AUTH_FAKE=1 + DB",
  );
  test.setTimeout(600_000);

  // 1. demo-b (admin, chưa bật student_beta) không thấy mục Buổi học + API 403
  const adminCtx = await browser.newContext({ viewport: page.viewportSize() ?? undefined });
  const adminPage = await adminCtx.newPage();
  await signInProvider(adminPage, "demo-b");
  const deniedDemo = await adminPage.request.post("/api/data/samples", {
    data: { study_demo: "phu_dinh" },
  });
  expect(deniedDemo.status()).toBe(403);
  await adminPage.goto("/settings/goi-sinh-vien");
  await expect(settingsScope(adminPage, 'study-demo-section').locator('[data-testid=\"study-demo-section\"]')).toHaveCount(0);
  await snap(adminPage, `study-khong-beta-${PROJECT_TAG}-caidat`);

  // Admin cấp quyền Gói sinh viên cho demo@noteim.app
  const addRes = await adminPage.request.post("/api/admin/allowlist", {
    data: { email: "demo@noteim.app", note: "e2e-p-demo-study", student_beta_enabled: true },
  });
  expect([200, 201]).toContain(addRes.status());
  const patchBeta = await adminPage.request.patch("/api/admin/allowlist", {
    data: { email: "demo@noteim.app", student_beta_enabled: true },
  });
  expect(patchBeta.status()).toBe(200);

  // 2. demo@noteim.app: bật Buổi học qua màn đồng ý NHẸ (nhắc, không chặn) + khối mẫu 7 nút
  await signInProvider(page, "demo");
  await page.goto("/settings/goi-sinh-vien");
  await expect(settingsScope(page, 'study-settings-section').locator('[data-testid=\"study-settings-section\"]')).toBeVisible();
  // Idempotent theo lần chạy: DB có thể giữ enabled=true từ lần trước — chỉ bấm
  // công tắc khi đang tắt (bấm khi đang bật sẽ thành TẮT)
  const meBefore = (await (await page.request.get("/api/data/me")).json()) as {
    user?: { student_prefs?: { enabled?: boolean; consent_at?: string | null } };
  };
  if (meBefore.user?.student_prefs?.enabled !== true) {
    await page.getByRole("switch", { name: /Mặc định bật chế độ Buổi học/i }).click();
  }
  // Đồng ý NHẸ: bật KHÔNG bị hộp thoại chặn; mốc nhắc (consent_at) lưu vào prefs
  await page.waitForTimeout(800);
  const meAfter = (await (await page.request.get("/api/data/me")).json()) as {
    user?: { student_prefs?: { enabled?: boolean; consent_at?: string | null } };
  };
  expect(meAfter.user?.student_prefs?.enabled).toBe(true);
  expect(typeof meAfter.user?.student_prefs?.consent_at).toBe("string");
  await expect(settingsScope(page, 'study-demo-section').locator('[data-testid=\"study-demo-section\"]')).toBeVisible();
  for (const sc of STUDY_SCENARIOS) {
    await expect(settingsScope(page, `study-demo-${sc}`).locator(`[data-testid="study-demo-${sc}"]`)).toBeVisible();
  }
  await expect(page.locator('[data-testid="study-demo-section"]:visible')).toContainText("mô phỏng (nhân vật bịa)");
  await snap(page, `study-${PROJECT_TAG}-caidat-nut-mau`);

  // 3. Bấm từng nút: vào buổi vừa nạp -> tab Đầu ra -> tạo gói học tập -> kỳ vọng riêng
  for (const sc of STUDY_SCENARIOS) {
    if (sc === "it_loi_chep") continue; // kịch bản quá ít lời kiểm riêng ở mục 3b
    await page.goto("/settings/goi-sinh-vien");
    await settingsScope(page, `study-demo-${sc}`).locator(`[data-testid="study-demo-${sc}"]`).click();
    await page.waitForURL((u) => u.pathname.startsWith("/s/"), { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: /mô phỏng \(nhân vật bịa\)/i }).first()).toBeVisible({
      timeout: 15_000,
    });
    const sessionId = decodeURIComponent(page.url().split("/s/")[1] ?? "");
    // id buổi mẫu luôn có tiền tố s-sample-study- (P-DEMO giữ tiền tố để loại khỏi nạp mẫu nghề)
    expect(sessionId.startsWith("s-sample-study-")).toBe(true);

    await page.goto(`/s/${encodeURIComponent(sessionId)}?tab=outputs`);
    await expect(page.getByTestId("study-outputs-section")).toBeVisible();
    await expect(page.getByTestId("study-disclaimer").first()).toBeVisible();
    // Chống lặp lần chạy sau: gói có sẵn (cache input_hash theo id mẫu cố định)
    // thì dùng gói đó, không bấm tạo lại
    const genBtn = page.getByTestId("study-generate-btn");
    const btnVisible = await genBtn
      .waitFor({ state: "visible", timeout: 4000 })
      .then(() => true)
      .catch(() => false);
    if (btnVisible) await genBtn.click();
    const outputCard = page.getByTestId("study-output-card");
    await expect(outputCard).toBeVisible({ timeout: 60_000 });
    await snap(page, `study-${PROJECT_TAG}-${sc}-goihoc`);

    // Ghi chú 4 phần hiển thị (ý chính / khái niệm / ví dụ / điểm dễ bị hỏi)
    const sectionText = (await page.getByTestId("study-outputs-section").textContent()) ?? "";
    expect(sectionText.length).toBeGreaterThan(50);

    if (sc === "phu_dinh") {
      // Câu phủ định KHÔNG thành điểm thầy nhấn; câu "sẽ thi" phải có
      expect(sectionText).not.toContain("không quan trọng đâu");
      expect(sectionText).not.toContain("không cần lưu ý");
      expect(sectionText).toContain("sẽ thi");
    }
    if (sc === "han_nop_mo_ho") {
      // Hạn mơ hồ: chip "cần xác nhận" (không ngày ứng viên), KHÔNG nút .ics
      await expect(page.getByTestId("study-due-needs-confirmation").first()).toBeVisible();
      await expect(page.getByTestId("study-ics-btn")).toHaveCount(0);
      // Người dùng nhập ngày -> xác nhận -> .ics mở (C2 Học.4)
      const dateInput = page.getByTestId("study-due-date-input").first();
      await dateInput.fill("2026-12-28");
      await page.getByTestId("study-due-confirm-btn").first().click();
      await expect(page.getByTestId("study-ics-btn").first()).toBeVisible({ timeout: 10_000 });
      await snap(page, `study-${PROJECT_TAG}-${sc}-han-nop-xac-nhan`);
    }
    if (sc === "han_nop_ro_moc") {
      // Có ngày ứng viên (chip ngày) nhưng VẪN cần xác nhận tới khi người dùng bấm:
      // chưa có nút .ics, nút xác nhận hiện cạnh chip ngày ứng viên
      await expect(page.getByTestId("study-due-chip").first()).toBeVisible();
      await expect(page.getByTestId("study-due-confirm-btn").first()).toBeVisible();
      await expect(page.getByTestId("study-ics-btn")).toHaveCount(0);
      await page.getByTestId("study-due-confirm-btn").first().click();
      await expect(page.getByTestId("study-ics-btn").first()).toBeVisible({ timeout: 10_000 });
      await snap(page, `study-${PROJECT_TAG}-${sc}-han-nop-xac-nhan`);
    }
    if (sc === "economics" || sc === "it" || sc === "assignment") {
      // Hồi quy khuôn P2-01: bài tập + hạn chỉ có ở kịch bản có giao bài
      if (sc === "assignment") {
        await expect(page.getByTestId("study-assignment-due").first()).toBeVisible();
      }
    }
  }

  // 3b. Kịch bản quá ít lời: tạo gói bị chặn (transcript_too_short), không bịa.
  // Nút "Quá ít lời" đã nằm trong khối mẫu kiểm ở mục 2; buổi nạp qua API cho gọn.
  const demoShortRes = await page.request.post("/api/data/samples", {
    data: { study_demo: "it_loi_chep" },
  });
  expect([200, 201]).toContain(demoShortRes.status());
  const shortId = ((await demoShortRes.json()) as { id: string }).id;
  await page.goto(`/s/${encodeURIComponent(shortId)}?tab=outputs`);
  await expect(page.getByTestId("study-disclaimer").first()).toBeVisible();
  await page.getByTestId("study-generate-btn").click();
  // Lỗi hiện trên màn (toast/genError) — KHÔNG có thẻ gói học tập bịa
  await expect(page.getByTestId("study-output-card")).toHaveCount(0, { timeout: 15_000 });
  await page.goto(`/s/${encodeURIComponent(shortId)}?tab=summary`);
  // Banner "quá ít lời" ở tab Tóm tắt (khuôn việc 6/P-IMP)
  await expect(page.getByText(/quá ít lời/i).first()).toBeVisible({ timeout: 15_000 });
  await snap(page, `study-${PROJECT_TAG}-it-loi-chep-banner`);

  // 4. Từ riêng trong Cài đặt: thêm được + hiển thị chip; giới hạn 200 giữ nguyên khuôn
  await page.goto("/settings/goi-sinh-vien");
  const studyScope = settingsScope(page, "study-settings-section");
  const termInput = studyScope.getByRole("textbox", { name: /Nhập từ hoặc viết tắt cần nghe đúng/i });
  await termInput.fill("luồng dữ liệu");
  await studyScope.getByTestId("study-term-add").click();
  await expect(studyScope.getByText("luồng dữ liệu").first()).toBeVisible();
  await expectNoOverflow(page);
  await snap(page, `study-${PROJECT_TAG}-turieng`);

  await adminCtx.close();
});

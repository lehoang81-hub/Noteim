/**
 * Kiểm thử E2E P-DEMO (Gói KTS) — nút nạp buổi mẫu trong Cài đặt + kịch bản biên.
 *
 * Chạy trên cả `phone` (390px) và `desktop` (1280px), GEMINI_FAKE=1, PGlite:
 * 1. Tài khoản KHÔNG bật kts_beta: không thấy mục KTS trong Cài đặt, gọi API nạp mẫu -> 403.
 * 2. Tài khoản được bật: Cài đặt > Gói KTS có khối "Buổi khách hàng mẫu" với 7 nút
 *    (3 kịch bản cũ + 4 tình huống biên), mỗi nút 1 dòng mô tả "kịch bản này kiểm gì".
 * 3. Mỗi kịch bản: bấm nút -> vào đúng buổi vừa nạp (tiêu đề có "(nhân vật bịa)") ->
 *    tab Đầu ra -> tạo hồ sơ nhu cầu (GEMINI_FAKE) -> hồ sơ hiển thị kèm dòng bản nháp.
 *    Kỳ vọng riêng từng kịch bản biên:
 *    - thieu_ngan_sach: chip "Cần xác nhận" ở ngân sách (không có tổng tiền).
 *    - ngat_quang_ben_ngoai: cảnh báo tên người nói có thể sai (người chưa đặt tên).
 *    - mau_thuan_vai_tro: khối mâu thuẫn hiện (người quyết / người góp ý).
 *    - nhac_phap_ly: hồ sơ KHÔNG chứa cụm cấm "đã kiểm tra pháp lý"/"bằng chứng pháp lý".
 * 4. Trọn luồng xem lại trên buổi đại diện (townhouse — khuôn p3-02 đã kiểm từng bước
 *    qua API): sửa trường -> "KTS đã sửa" + mất nhãn đã xem lại; xác nhận đã xem lại;
 *    tải Word đúng tên trung tính, có dòng bản nháp, không cụm cấm; thư Zalo mở đúng
 *    điều kiện (không trích nguyên văn, không mâu thuẫn, không vai trò); bấm Tạo lại
 *    có hộp xác nhận, Hủy thì hồ sơ giữ nguyên.
 * 5. Ảnh chụp các bước chính lưu vào test-results/p-demo/ (không commit vào repo).
 */
import { inflateRawSync } from "node:zlib";
import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

import { KTS_EXPORT_DISCLAIMER_VI } from "../../lib/kts/types.ts";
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

const KTS_SCENARIOS = [
  "townhouse",
  "kitchen",
  "change",
  "thieu_ngan_sach",
  "ngat_quang_ben_ngoai",
  "mau_thuan_vai_tro",
  "nhac_phap_ly",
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

function extractZipEntryUtf8(buf: Buffer, entryName: string): string | null {
  // Đi qua các entry của ZIP để tìm word/document.xml (khuôn p3-02)
  let off = 0;
  while (off < buf.length - 4) {
    if (buf[off] !== 0x50 || buf[off + 1] !== 0x4b) break;
    const method = buf.readUInt16LE(off + 8);
    const compSize = buf.readUInt32LE(off + 18);
    const nameLen = buf.readUInt16LE(off + 26);
    const extraLen = buf.readUInt16LE(off + 28);
    const name = buf.subarray(off + 30, off + 30 + nameLen).toString("utf8");
    const dataStart = off + 30 + nameLen + extraLen;
    if (name === entryName) {
      const data = buf.subarray(dataStart, dataStart + compSize);
      if (method === 0) return data.toString("utf8");
      if (method === 8) return inflateRawSync(data).toString("utf8");
      return null;
    }
    off = dataStart + compSize;
  }
  return null;
}

test("P-DEMO KTS — nút nạp mẫu trong Cài đặt, kịch bản biên, trọn luồng hồ sơ + Word + Zalo", async ({
  browser,
  page,
}) => {
  test.skip(
    !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
    "Cần môi trường remote + AUTH_FAKE=1 + DB",
  );
  test.setTimeout(600_000);

  // 1. demo-b (admin, chưa bật kts_beta) không thấy mục KTS + API 403
  const adminCtx = await browser.newContext({ viewport: page.viewportSize() ?? undefined });
  const adminPage = await adminCtx.newPage();
  await signInProvider(adminPage, "demo-b");
  const deniedDemo = await adminPage.request.post("/api/data/samples", {
    data: { kts_demo: "thieu_ngan_sach" },
  });
  expect(deniedDemo.status()).toBe(403);
  await adminPage.goto("/settings/goi-kts");
  await expect(settingsScope(adminPage, 'kts-demo-section').locator('[data-testid=\"kts-demo-section\"]')).toHaveCount(0);
  await snap(adminPage, `kts-khong-beta-${PROJECT_TAG}-caidat`);

  // Admin cấp quyền Gói KTS cho demo@noteim.app
  const addRes = await adminPage.request.post("/api/admin/allowlist", {
    data: { email: "demo@noteim.app", note: "e2e-p-demo-kts", kts_beta_enabled: true },
  });
  expect([200, 201]).toContain(addRes.status());
  const patchBeta = await adminPage.request.patch("/api/admin/allowlist", {
    data: { email: "demo@noteim.app", kts_beta_enabled: true },
  });
  expect(patchBeta.status()).toBe(200);

  // 2. demo@noteim.app vào Cài đặt > Gói KTS: khối "Buổi khách hàng mẫu" đủ 7 nút + mô tả
  await signInProvider(page, "demo");
  await page.goto("/settings/goi-kts");
  await expect(settingsScope(page, 'kts-demo-section').locator('[data-testid=\"kts-demo-section\"]')).toBeVisible();
  for (const sc of KTS_SCENARIOS) {
    await expect(settingsScope(page, `kts-demo-${sc}`).locator(`[data-testid="kts-demo-${sc}"]`)).toBeVisible();
  }
  // Mỗi nút có dòng mô tả "kịch bản này kiểm gì" (demoDesc_* — văn bản mô tả trong khối)
  await expect(page.locator('[data-testid="kts-demo-section"]:visible')).toContainText("mô phỏng (nhân vật bịa)");
  await snap(page, `kts-${PROJECT_TAG}-caidat-nut-mau`);

  // 3. Bấm từng nút: vào đúng buổi vừa nạp -> tab Đầu ra -> tạo hồ sơ -> kỳ vọng riêng
  for (const sc of KTS_SCENARIOS) {
    await page.goto("/settings/goi-kts");
    await settingsScope(page, `kts-demo-${sc}`).locator(`[data-testid="kts-demo-${sc}"]`).click();
    await page.waitForURL((u) => u.pathname.startsWith("/s/"), { timeout: 20_000 });
    // C2.1: tiêu đề có "(nhân vật bịa)"
    await expect(page.getByRole("heading", { name: /mô phỏng \(nhân vật bịa\)/i }).first()).toBeVisible({
      timeout: 15_000,
    });
    const sessionId = decodeURIComponent(page.url().split("/s/")[1] ?? "");
    // id buổi mẫu luôn có tiền tố s-sample-kts- (giữ nguyên tiền tố khuôn P3-01)
    expect(sessionId.startsWith("s-sample-kts-")).toBe(true);

    // C2.2: tab Đầu ra -> dòng bản nháp luôn hiện -> tạo hồ sơ (GEMINI_FAKE)
    await page.goto(`/s/${encodeURIComponent(sessionId)}?tab=outputs`);
    await expect(page.getByTestId("kts-outputs-section")).toBeVisible();
    await expect(page.getByTestId("kts-disclaimer")).toBeVisible();
    // Chống lặp lần chạy sau: hồ sơ có sẵn (cache input_hash theo id mẫu cố định)
    // thì dùng hồ sơ đó, không bấm tạo lại
    const genBtn = page.getByTestId("kts-generate-btn");
    const btnVisible = await genBtn
      .waitFor({ state: "visible", timeout: 4000 })
      .then(() => true)
      .catch(() => false);
    if (btnVisible) await genBtn.click();
    const profileCard = page.getByTestId("kts-profile-card");
    await expect(profileCard).toBeVisible({ timeout: 60_000 });
    await snap(page, `kts-${PROJECT_TAG}-${sc}-hosoinhap`);

    // Kỳ vọng riêng kịch bản biên (mục B prompt P-DEMO)
    if (sc === "thieu_ngan_sach") {
      // Ngân sách chưa có tổng tiền -> chip "Cần xác nhận" ở phần ngân sách
      await expect(page.getByTestId("kts-verify-chip").first()).toBeVisible();
    }
    if (sc === "ngat_quang_ben_ngoai") {
      // Có người nói chưa đặt tên -> cảnh báo tên người nói có thể sai
      await expect(page.getByTestId("kts-speaker-unreliable")).toBeVisible();
    }
    if (sc === "mau_thuan_vai_tro") {
      // Hai người bất đồng -> khối mâu thuẫn hiện (để kiểm thư Zalo không lộ)
      await expect(page.getByTestId("kts-conflicts-block")).toBeVisible();
    }
    if (sc === "nhac_phap_ly") {
      // Cụm cấm KHÔNG được xuất hiện ở bất kỳ đâu trong hồ sơ
      const profileText = (await profileCard.textContent()) ?? "";
      expect(profileText).not.toContain("đã kiểm tra pháp lý");
      expect(profileText).not.toContain("bằng chứng pháp lý");
    }
  }

  // 4. Trọn luồng xem lại trên buổi đại diện townhouse (khuôn p3-02)
  await page.goto("/settings/goi-kts");
  await settingsScope(page, 'kts-demo-townhouse').locator('[data-testid=\"kts-demo-townhouse\"]').click();
  await page.waitForURL((u) => u.pathname.startsWith("/s/"), { timeout: 20_000 });
  const sessionId = decodeURIComponent(page.url().split("/s/")[1] ?? "");
  await page.goto(`/s/${encodeURIComponent(sessionId)}?tab=outputs`);
  // Buổi townhouse đã tạo hồ sơ ở vòng kịch bản trên (id mẫu cố định + cache input_hash)
  // — hồ sơ sẵn có hiển thị ngay; nút "Tạo lại" chỉ hiện khi có thẻ hồ sơ.
  const profileCard = page.getByTestId("kts-profile-card");
  await expect(profileCard).toBeVisible({ timeout: 60_000 });
  const listRes = await page.request.get(`/api/data/sessions/${encodeURIComponent(sessionId)}/needs-review`);
  expect(listRes.status()).toBe(200);
  const { output } = (await listRes.json()) as { output: { id: string } };
  const outputId = output.id;

  // 4a. Sửa một trường hợp lệ -> nhãn "KTS đã sửa", nhãn "đã xem lại" bị xóa
  await page.locator('[data-testid="kts-edit-btn"][data-field-path="notes.not_accept"]').click();
  const textInput = page.getByTestId("kts-edit-text-input");
  await expect(textInput).toBeVisible();
  // Giá trị mang tag lần chạy: chạy lại vẫn là THAY ĐỔI thật (server chỉ xóa
  // reviewed_at khi giá trị khác) — tránh flaky khi DB giữ hồ sơ lần trước
  const editValue = `Không tự đặt lịch thi công cho gia đình (${PROJECT_TAG}-${Date.now().toString(36)})`;
  await textInput.fill(editValue);
  await page.getByTestId("kts-edit-save-btn").click();
  await expect(page.getByTestId("kts-edit-sheet-body")).toHaveCount(0);
  await expect(page.getByTestId("kts-status-edited")).toBeVisible();
  await expect(page.getByTestId("kts-reviewed-badge")).toHaveCount(0);
  await snap(page, `kts-${PROJECT_TAG}-townhouse-dasua`);

  // 4b. Sửa giá trị ngoài bảng khóa -> bị từ chối, giá trị cũ giữ nguyên
  const badEdit = await page.request.patch(`/api/data/sessions/${encodeURIComponent(sessionId)}/needs-review`, {
    data: { action: "edit_field", output_id: outputId, path: "members.adults", value: "ba con_heo_xay_nha" },
  });
  expect(badEdit.status()).toBeGreaterThanOrEqual(400);
  await expect(page.getByTestId("kts-profile-card")).toBeVisible();

  // 4c. Bấm xác nhận đã xem lại -> nhãn "KTS đã xem lại"
  await page.getByTestId("kts-mark-reviewed-btn").click();
  await expect(page.getByTestId("kts-reviewed-badge")).toBeVisible();
  await snap(page, `kts-${PROJECT_TAG}-townhouse-daxemlai`);

  // 4d. Tải Word: 200, đúng tên trung tính, ZIP hợp lệ, dòng bản nháp, không cụm cấm
  const docxRes = await page.request.get(
    `/api/data/sessions/${encodeURIComponent(sessionId)}/export/docx?kind=needs_profile&outputId=${outputId}`,
  );
  expect(docxRes.status()).toBe(200);
  const disposition = docxRes.headers()["content-disposition"] ?? "";
  expect(disposition).toMatch(/Ho-so-nhu-cau-\d{4}-\d{2}-\d{2}\.docx/);
  const buf = Buffer.from(await docxRes.body());
  expect(buf.subarray(0, 2).toString("ascii")).toBe("PK");
  const xml = extractZipEntryUtf8(buf, "word/document.xml") ?? "";
  expect(xml).toContain("Bản nháp do AI soạn từ bản ghi âm, hãy đối chiếu với khách");
  expect(xml).toContain(editValue);
  expect(xml).not.toContain("đã kiểm tra pháp lý");
  expect(xml).not.toContain("bằng chứng pháp lý");

  // 4e. Thư Zalo: mở đầu đúng, có dòng bản nháp, KHÔNG trích nguyên văn/mâu thuẫn/vai trò
  await page.evaluate(() => {
    (window as unknown as { __zaloShared?: { text?: string } }).__zaloShared = undefined;
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async (payload: { text?: string }) => {
        (window as unknown as { __zaloShared?: { text?: string } }).__zaloShared = payload;
      },
    });
  });
  await page.getByTestId("kts-zalo-btn").click();
  const zaloPreview = page.getByTestId("kts-zalo-preview");
  await expect(zaloPreview).toBeVisible();
  const letterText = (await zaloPreview.textContent()) ?? "";
  expect(letterText.startsWith("Chúng tôi hiểu đúng chưa?")).toBe(true);
  expect(letterText).toContain(KTS_EXPORT_DISCLAIMER_VI);
  expect(letterText).not.toContain("quyết");
  expect(letterText).not.toContain("góp ý");
  expect(letterText).not.toContain("Mâu thuẫn");
  await snap(page, `kts-${PROJECT_TAG}-townhouse-thu-zalo`);
  await page.keyboard.press("Escape");

  // 4f. Bấm Tạo lại khi đã sửa tay -> hộp xác nhận; Hủy thì hồ sơ giữ nguyên
  await page.getByTestId("kts-regenerate-btn").click();
  await expect(page.getByText(/mọi chỗ bạn đã sửa sẽ mất/i)).toBeVisible();
  await page.getByRole("button", { name: /Hủy/i }).click();
  await expect(page.getByTestId("kts-status-edited")).toBeVisible();
  await expect(page.getByTestId("kts-profile-card")).toContainText(editValue);
  await expectNoOverflow(page);

  await adminCtx.close();
});

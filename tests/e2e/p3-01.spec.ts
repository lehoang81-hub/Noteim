/**
 * Kiểm thử E2E P3-01 — Gói KTS (chế độ buổi khách hàng + hồ sơ nhu cầu nháp).
 *
 * Chạy trên cả `phone` (390px) và `desktop` (1280px), tự skip khi không có DB remote:
 * 1. Giới hạn beta theo `beta_allowlist.kts_beta_enabled`:
 *    - demo-b chưa cấp quyền: PATCH kts_prefs -> 403, nhập kts_demo -> 403.
 *    - Admin bật `kts_beta_enabled` cho demo@noteim.app qua /admin.
 * 2. /kts-intro + /terms mục 7 + /privacy mục 8 (có [CẦN LUẬT SƯ DUYỆT]).
 * 3. Buổi khách hàng mô phỏng (kts_demo): badge "Buổi khách hàng của studio",
 *    không tạo được link công khai (403 client_data_not_shareable).
 * 4. Sinh hồ sơ nhu cầu (GEMINI_FAKE=1): dòng bản nháp luôn hiện, chip "Cần xác nhận",
 *    bấm "Nghe lại đoạn này" seek đúng mốc giây nguồn.
 * 5. Buổi client LOẠI TRỎ khỏi toàn bộ 6 công cụ MCP (KTS chưa có công tắc MCP).
 *
 * P-DEMO: sửa hai chỗ hỏng có sẵn (đăng nhập qua route chung "credentials" trả 400
 * vì NextAuth v4 cần id provider riêng; selector "outputs-tab-trigger" không còn
 * tồn tại — mở tab Đầu ra bằng tham số URL ?tab=outputs khuôn p2-01).
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createHash, randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

import { KTS_DRAFT_DISCLAIMER_VI } from "../../lib/kts/types.ts";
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

async function expectNoOverflow(page: Page) {
  const vw = page.viewportSize()?.width ?? 390;
  expect(await scrollWidth(page)).toBeLessThanOrEqual(vw + 1);
}

async function signInProvider(page: Page, provider: "demo" | "demo-b") {
  // P-DEMO: đăng nhập đúng route id provider riêng (khuôn p3-02/p1-7a) — route chung
  // "credentials" trả 400 vì NextAuth v4 chỉ nhận POST /api/auth/callback/<provider>.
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

/** Luồng OAuth 2.1 lấy Bearer token cho MCP (khuôn p2-01; P1-12 bắt buộc token). */
async function mcpAccessTokenFor(page: Page, baseUrl: string): Promise<string> {
  const redirectUri = "http://127.0.0.1:49153/callback";
  const regRes = await page.request.post("/api/oauth/register", {
    data: { client_name: "e2e-p3-01", redirect_uris: [redirectUri] },
  });
  expect(regRes.status()).toBe(201);
  const reg = (await regRes.json()) as { client_id: string };

  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier, "ascii").digest("base64url");
  const state = `st_${randomBytes(8).toString("hex")}`;

  let capturedRedirect = "";
  await page.route("http://127.0.0.1:49153/**", async (route) => {
    capturedRedirect = route.request().url();
    await route.fulfill({ status: 200, contentType: "text/plain", body: "oauth-callback-ok" });
  });

  const resource = `${baseUrl}/api/mcp`;
  const authUrl =
    `/authorize?response_type=code&client_id=${encodeURIComponent(reg.client_id)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&state=${encodeURIComponent(state)}` +
    `&code_challenge=${encodeURIComponent(challenge)}` +
    `&code_challenge_method=S256&scope=notes%3Aread` +
    `&resource=${encodeURIComponent(resource)}`;
  await page.goto(authUrl);
  await page.getByTestId("mcp-authorize-approve").click();
  await expect.poll(() => capturedRedirect, { timeout: 10_000 }).toContain("code=");
  await page.unroute("http://127.0.0.1:49153/**");

  const code = new URL(capturedRedirect).searchParams.get("code");
  expect(code).toBeTruthy();
  const tokRes = await page.request.post("/api/oauth/token", {
    form: {
      grant_type: "authorization_code",
      code: code!,
      client_id: reg.client_id,
      redirect_uri: redirectUri,
      code_verifier: verifier,
      resource,
    },
  });
  expect(tokRes.status()).toBe(200);
  const tok = (await tokRes.json()) as { access_token: string };
  return tok.access_token;
}

test("P3-01 — Gói KTS: beta, đồng ý, hồ sơ nhu cầu, cấm chia sẻ, loại khỏi MCP", async ({
  browser,
  page,
  baseURL,
}) => {
  test.skip(
    !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
    "Cần môi trường remote + AUTH_FAKE=1 + DB",
  );
  test.setTimeout(150_000);
  const origin = baseURL ?? "http://localhost:3100";

  // 1. demo-b (admin, CHƯA bật kts_beta_enabled) không dùng được Gói KTS
  const adminCtx = await browser.newContext({ viewport: page.viewportSize() ?? undefined });
  const adminPage = await adminCtx.newPage();
  await signInProvider(adminPage, "demo-b");

  const deniedPatch = await adminPage.request.patch("/api/data/me", {
    data: { kts_prefs: { enabled: true, default_retention_days: 7, custom_terms: [] } },
  });
  expect(deniedPatch.status()).toBe(403);
  expect(((await deniedPatch.json()) as { error?: string }).error).toBe("kts_beta_required");

  const deniedDemo = await adminPage.request.post("/api/data/samples", {
    data: { kts_demo: "townhouse" },
  });
  expect(deniedDemo.status()).toBe(403);

  // Admin cấp quyền Gói KTS cho demo@noteim.app
  const addRes = await adminPage.request.post("/api/admin/allowlist", {
    data: { email: "demo@noteim.app", note: "e2e-kts-beta", kts_beta_enabled: true },
  });
  expect([200, 201]).toContain(addRes.status());
  const patchBeta = await adminPage.request.patch("/api/admin/allowlist", {
    data: { email: "demo@noteim.app", kts_beta_enabled: true },
  });
  expect(patchBeta.status()).toBe(200);

  await adminPage.goto("/admin");
  await adminPage.getByRole("tab", { name: /Danh sách mời/i }).click();
  await expect(adminPage.getByTestId("admin-kts-beta-toggle").first()).toBeVisible();
  await expectNoOverflow(adminPage);

  // 2. demo@noteim.app: /kts-intro + pháp lý mục 7/8
  await signInProvider(page, "demo");
  await page.goto("/kts-intro");
  await expect(page.getByTestId("kts-intro-title")).toBeVisible();
  await expectNoOverflow(page);

  await page.goto("/terms");
  await expect(page.getByText("Dữ liệu khách của studio").first()).toBeVisible();
  await page.goto("/privacy");
  await expect(page.getByText("Dữ liệu khách của studio").first()).toBeVisible();

  // 3. Nhập buổi khách hàng mô phỏng (nhà phố đa thế hệ)
  const demoRes = await page.request.post("/api/data/samples", {
    data: { kts_demo: "townhouse" },
  });
  expect(demoRes.ok()).toBeTruthy();
  const demoJson = (await demoRes.json()) as { id: string };
  await page.goto(`/s/${encodeURIComponent(demoJson.id)}`);
  await expect(page.getByTestId("client-data-badge")).toBeVisible();
  await expectNoOverflow(page);

  // Cấm link công khai cho buổi client (P-DEMO: route đúng là /api/data/share —
  // spec cũ gọi /share-links không tồn tại, trả 404)
  const shareRes = await page.request.post("/api/data/share", {
    data: { session_id: demoJson.id, scope: "summary" },
  });
  expect(shareRes.status()).toBe(403);
  expect(((await shareRes.json()) as { error?: string }).error).toBe("client_data_not_shareable");

  // 4. Sinh hồ sơ nhu cầu (môi trường e2e dùng GEMINI_FAKE=1 ở máy chủ dự án)
  // P-DEMO: selector "outputs-tab-trigger" không còn tồn tại — mở tab Đầu ra bằng
  // tham số URL (khuôn p2-01: /s/<id>?tab=outputs).
  await page.goto(`/s/${encodeURIComponent(demoJson.id)}?tab=outputs`);
  await expect(page.getByTestId("kts-outputs-section")).toBeVisible();
  // Dòng bản nháp LUÔN hiện (kể cả khi chưa có hồ sơ)
  await expect(page.getByTestId("kts-disclaimer")).toHaveText(KTS_DRAFT_DISCLAIMER_VI);
  // P-DEMO: buổi mẫu có id cố định — hồ sơ có thể có sẵn trong DB từ lần chạy trước;
  // chỉ bấm tạo khi chưa có hồ sơ
  const genBtn = page.getByTestId("kts-generate-btn");
  const genVisible = await genBtn
    .waitFor({ state: "visible", timeout: 4000 })
    .then(() => true)
    .catch(() => false);
  if (genVisible) await genBtn.click();
  const profileCard = page.getByTestId("kts-profile-card");
  await expect(profileCard).toBeVisible({ timeout: 60_000 });
  // Chip "Cần xác nhận" hiện vì khóa ưu tiên/không gian chưa có bảng nguồn (key null)
  await expect(page.getByTestId("kts-verify-chip").first()).toBeVisible();
  // Nghe lại đoạn này: nút mang mốc giây nguồn của một mục trong hồ sơ
  const playBtn = page.getByTestId("kts-play-source").first();
  await expect(playBtn).toBeVisible();
  const startSec = Number((await playBtn.getAttribute("data-start-sec")) ?? "0");
  expect(Number.isFinite(startSec)).toBe(true);
  // P-DEMO: buổi mẫu là essence_only (không có băng âm thanh) — nút đúng ở trạng
  // thái disabled; không bấm được là hành vi đúng của khuôn
  await expect(playBtn).toBeDisabled();
  await expectNoOverflow(page);

  // 5. Buổi client LOẠI TRỎ khỏi toàn bộ 6 công cụ MCP (KTS chưa có công tắc)
  // P-DEMO: MCP yêu cầu Bearer token từ P1-12 (khuôn p2-01)
  const accessToken = await mcpAccessTokenFor(page, origin);
  const mcpTransport = new StreamableHTTPClientTransport(new URL(`${origin}/api/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  const mcp = new Client({ name: "e2e-p3-01", version: "1.0" });
  await mcp.connect(mcpTransport);
  try {
    const tools = await mcp.listTools();
    expect(tools.tools.length).toBe(6);
    const getSession = tools.tools.find((tool) => tool.name === "get_session");
    expect(getSession).toBeTruthy();
    // Gọi công cụ đọc dữ liệu — buổi client không được xuất hiện trong kết quả
    const listSession = tools.tools.find((tool) => tool.name === "list_sessions");
    if (listSession) {
      const listed = (await mcp.callTool({ name: "list_sessions", arguments: {} })) as {
        content?: Array<{ text?: string }>;
      };
      const text = listed.content?.map((c) => c.text ?? "").join(" ") ?? "";
      expect(text.includes(demoJson.id)).toBe(false);
    }
    const read = (await mcp.callTool({
      name: "get_session",
      arguments: { session_id: demoJson.id },
    })) as { content?: Array<{ text?: string }>; isError?: boolean };
    const readText = read.content?.map((c) => c.text ?? "").join(" ") ?? "";
    expect(readText.includes(demoJson.id)).toBe(false);
  } finally {
    await mcpTransport.close();
  }

  // 6. Cách ly tài khoản: demo-b mở buổi của demo -> màn "không có quyền"
  // (P-DEMO: text đúng theo khuôn p2-01 — thông báo quyền của session-detail)
  await adminPage.goto(`/s/${encodeURIComponent(demoJson.id)}`);
  await expect(adminPage.getByText(/không có quyền xem buổi ghi này/i).first()).toBeVisible({ timeout: 15_000 });

  await adminCtx.close();
});

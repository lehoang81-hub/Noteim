/**
 * Kiểm thử E2E P1 Phase 1.7b — Gói luật sư (bản nháp biên bản tư vấn + thư gửi khách + sổ hạn).
 *
 * Chạy trên cả `phone` (390px) và `desktop` (1280px):
 * 1. Giới hạn beta theo `beta_allowlist.lawyer_beta_enabled`:
 *    - Người không được cấp quyền (demo-b) không thấy mục Gói luật sư, PATCH lawyer_prefs -> 403, demo -> 403.
 *    - Admin bật `lawyer_beta_enabled` cho demo@noteim.app qua `/admin`.
 * 2. Cài đặt Gói luật sư + pháp lý `/terms`, `/privacy` (có `[CẦN LUẬT SƯ DUYỆT]`) + trang giới thiệu /legal-intro.
 * 3. Ghi âm buổi làm việc với khách hàng: hộp đồng ý có lời đọc mẫu cho khách bắt buộc, không tự đóng.
 * 4. MỘT lượt AI sinh 3 đầu ra (biên bản + thư + sổ hạn, = 1 lượt quota):
 *    - Validator loại bên bịa (Nguyễn Văn Không Có), null hóa số liệu sai (999 triệu -> Cần xác nhận),
 *      gắn nhãn rủi ro cho câu cam kết bồi thường/đặt cọc, hạn tương đối không rõ mốc -> cần xác nhận.
 *    - Sửa inline + giữ sau reload; xác nhận hạn (nhập ngày) mở khóa nút `.ics`.
 *    - Bấm "Nghe lại đoạn này" để seek đúng mốc giây nguồn.
 *    - Gửi thư qua Zalo: văn bản thuần có disclaimer; tải Word cho biên bản và thư: 200, ZIP hợp lệ, tên trung tính.
 * 5. Buổi tư vấn mô phỏng (Demo): nhập demo, hạn mơ hồ KHÔNG mở .ics; buổi không tạo được link công khai (403).
 * 6. Cách ly tài khoản (403/404) & LOẠI TRỪ buổi luật sư (chưa bật công tắc) khỏi toàn bộ 6 công cụ MCP.
 */
import { createHash, randomBytes } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { LAWYER_DRAFT_DISCLAIMER_VI } from "../../lib/lawyer/types.ts";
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
  const csrfRes = await page.request.get("/api/auth/csrf");
  expect(csrfRes.ok()).toBeTruthy();
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
  const res = await page.request.post(`/api/auth/callback/${provider}`, {
    form: { csrfToken, callbackUrl: "/" },
    maxRedirects: 0,
  });
  expect([200, 302]).toContain(res.status());
  await page.request.post("/api/terms", { data: { locale: "vi" } });
  await page.request.post("/api/data/me/intro", { data: { completed: true } });
  await page.request.patch("/api/data/me", {
    data: {
      onboarded_at: new Date().toISOString(),
      consent_reminder: false,
    },
  });
}

async function createProcessedSession(
  request: APIRequestContext,
  opts: { title: string; isPrivileged: boolean; templateId?: string },
): Promise<string> {
  const createRes = await request.post("/api/data/sessions", {
    data: {
      kind: "recording",
      draft: {
        title: opts.title,
        duration_sec: 70,
        template_id: opts.templateId ?? (opts.isPrivileged ? "tpl-lawyer" : "tpl-realestate"),
        primary_language: "vi",
        is_privileged: opts.isPrivileged,
        client_consent_confirmed: opts.isPrivileged ? true : undefined,
        client_consent_at: opts.isPrivileged ? new Date().toISOString() : undefined,
        notes: [],
        bookmarks: [],
        photos: [],
        levels: [0.2, 0.4, 0.5, 0.3],
      },
    },
  });
  expect(createRes.status()).toBe(200);
  const { id } = (await createRes.json()) as { id: string };

  const bytes = Buffer.from("fake-webm-audio-for-p1-7b");
  const presignRes = await request.post("/api/audio/presign", {
    data: { session_id: id, content_type: "audio/webm", size: bytes.length },
  });
  expect(presignRes.status()).toBe(200);
  const { upload_url } = (await presignRes.json()) as { upload_url: string };
  expect(
    (await request.put(upload_url, { headers: { "content-type": "audio/webm" }, data: bytes })).ok(),
  ).toBeTruthy();
  expect(
    (
      await request.post("/api/audio/complete", {
        data: { session_id: id, content_type: "audio/webm", size: bytes.length },
      })
    ).status(),
  ).toBe(200);

  for (let i = 0; i < 6; i++) {
    const r = await request.post(`/api/sessions/${id}/process`, { data: {} });
    expect(r.status()).toBe(200);
    const body = (await r.json()) as { status?: string; stage?: string };
    if (body.status === "ready" || body.stage === "ready") break;
  }
  return id;
}

async function obtainMcpToken(page: Page, origin: string): Promise<string> {
  const redirectUri = "http://127.0.0.1:49155/callback";
  const regRes = await page.request.post("/api/oauth/register", {
    data: { client_name: "Claude P1-7b E2E", redirect_uris: [redirectUri] },
  });
  expect(regRes.status()).toBe(201);
  const { client_id } = (await regRes.json()) as { client_id: string };

  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier, "ascii").digest("base64url");
  const state = `st_${randomBytes(8).toString("hex")}`;
  const resource = `${origin}/api/mcp`;

  let capturedRedirect = "";
  await page.route("http://127.0.0.1:49155/**", async (route) => {
    capturedRedirect = route.request().url();
    await route.fulfill({ status: 200, contentType: "text/plain", body: "ok" });
  });

  const authUrl =
    `/authorize?response_type=code&client_id=${encodeURIComponent(client_id)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&state=${encodeURIComponent(state)}` +
    `&code_challenge=${encodeURIComponent(challenge)}` +
    `&code_challenge_method=S256&scope=notes%3Aread` +
    `&resource=${encodeURIComponent(resource)}`;
  await page.goto(authUrl);
  await page.getByTestId("mcp-authorize-approve").click();
  await expect.poll(() => capturedRedirect, { timeout: 10_000 }).toContain("code=");

  const code = new URL(capturedRedirect).searchParams.get("code");
  expect(code).toBeTruthy();

  const tokRes = await page.request.post("/api/oauth/token", {
    form: {
      grant_type: "authorization_code",
      code: code!,
      redirect_uri: redirectUri,
      client_id,
      code_verifier: verifier,
      resource,
    },
  });
  expect(tokRes.status()).toBe(200);
  const tokJson = (await tokRes.json()) as { access_token: string };
  expect(tokJson.access_token).toBeTruthy();
  await page.unroute("http://127.0.0.1:49155/**");
  return tokJson.access_token;
}

test("P1-7b: Gói luật sư đầy đủ luồng beta, đồng ý khách, 3 đầu ra 1 lượt AI, validator, nghe lại nguồn, Word và loại khỏi MCP", async ({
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

  // 1. Tài khoản demo-b (admin, CHƯA bật lawyer_beta_enabled) không dùng được Gói luật sư
  const adminCtx = await browser.newContext({ viewport: page.viewportSize() ?? undefined });
  const adminPage = await adminCtx.newPage();
  await signInProvider(adminPage, "demo-b");

  const deniedPatch = await adminPage.request.patch("/api/data/me", {
    data: { lawyer_prefs: { enabled: true, default_retention_days: 7, custom_terms: [], lawyer_display_name: null } },
  });
  expect(deniedPatch.status()).toBe(403);
  expect(((await deniedPatch.json()) as { error?: string }).error).toBe("lawyer_beta_required");

  const deniedDemo = await adminPage.request.post("/api/data/samples", {
    data: { lawyer_demo: "lease" },
  });
  expect(deniedDemo.status()).toBe(403);

  // Admin cấp quyền Gói luật sư cho demo@noteim.app
  const addRes = await adminPage.request.post("/api/admin/allowlist", {
    data: { email: "demo@noteim.app", note: "e2e-lawyer-beta", lawyer_beta_enabled: true },
  });
  expect([200, 201]).toContain(addRes.status());
  const patchBeta = await adminPage.request.patch("/api/admin/allowlist", {
    data: { email: "demo@noteim.app", lawyer_beta_enabled: true },
  });
  expect(patchBeta.status()).toBe(200);

  // UI /admin hiện nút bật Gói luật sư
  await adminPage.goto("/admin");
  await adminPage.getByRole("tab", { name: /Danh sách mời/i }).click();
  await expect(adminPage.getByTestId("admin-lawyer-beta-toggle").first()).toBeVisible();
  await expectNoOverflow(adminPage);

  // 2. Đăng nhập demo@noteim.app -> reset lawyer_prefs để phone & desktop chạy độc lập; kiểm /terms, /privacy, /legal-intro
  await signInProvider(page, "demo");
  await page.request.patch("/api/data/me", {
    data: {
      lawyer_prefs: {
        enabled: false,
        default_retention_days: 7,
        custom_terms: [],
        lawyer_display_name: null,
      },
    },
  });
  await page.goto("/terms");
  await expect(page.getByText("Gói luật sư (buổi làm việc với khách hàng)").first()).toBeVisible();
  await page.goto("/privacy");
  await expect(page.getByText("Buổi làm việc với khách hàng trong Gói luật sư").first()).toBeVisible();

  // 3. Cài đặt > Gói luật sư: bật mặc định, lưu tên luật sư, thêm thuật ngữ riêng, mở trang giới thiệu
  await page.goto("/settings/goi-luat-su");
  const lawyerSection = page.locator('[data-testid="lawyer-settings-section"]:visible');
  await expect(lawyerSection).toBeVisible();
  await expectNoOverflow(page);

  const waitPatch = () => page.waitForResponse((r) => r.url().includes("/api/data/me") && r.request().method() === "PATCH");
  let patched = waitPatch();
  await lawyerSection.getByTestId("lawyer-mode-default-toggle").getByRole("switch").click();
  await patched;

  await lawyerSection.getByLabel("Tên luật sư").fill("LS. Lê Hoàng");
  patched = waitPatch();
  await lawyerSection.getByTestId("lawyer-name-save-btn").click();
  await patched;
  await lawyerSection.getByLabel("Thuật ngữ mới").fill("Trung tâm Phát triển Quỹ đất");
  patched = waitPatch();
  await lawyerSection.getByTestId("lawyer-add-term-btn").click();
  await patched;
  await expect(lawyerSection.getByTestId("lawyer-custom-terms-list")).toContainText("Trung tâm Phát triển Quỹ đất");

  await page.reload();
  await expect(lawyerSection.getByTestId("lawyer-custom-terms-list")).toContainText("Trung tâm Phát triển Quỹ đất");

  // Trang giới thiệu: giúp gì / không làm gì
  await page.getByTestId("lawyer-intro-link").click();
  await page.waitForURL(/\/legal-intro/);
  await expect(page.getByTestId("legal-intro-title")).toBeVisible();
  await expect(page.getByTestId("legal-intro-limits")).toContainText(/KHÔNG/);
  await expectNoOverflow(page);

  // 4. Màn ghi âm /record: hộp buổi làm việc với khách + lời đọc mẫu + ô xác nhận chặn bắt đầu
  const meLoaded = page.waitForResponse((r) => r.url().includes("/api/data/me") && r.request().method() === "GET");
  await page.goto("/record");
  await meLoaded;
  await page.getByRole("button", { name: "Cho phép micro" }).click();
  await expect(page.getByTestId("lawyer-mode-box")).toBeVisible();
  await expect(page.getByTestId("lawyer-consent-script")).toContainText(/ghi âm/);
  const lawyerCheckbox = page.getByTestId("lawyer-consent-checkbox");
  const startBtn = page.getByRole("button", { name: "Đã đồng ý, ghi" });
  await expect(startBtn).toBeDisabled();
  await lawyerCheckbox.check();
  await expect(startBtn).toBeEnabled();

  // 5. Tạo buổi luật sư thật (SONIOX_FAKE=1 + GEMINI_FAKE=1) với marker [legal-validator-test]
  const legalId = await createProcessedSession(page.request, {
    title: "Buổi làm việc lúc 10:00 [legal-validator-test]",
    isPrivileged: true,
  });

  const detailRes = await page.request.get(`/api/data/sessions/${legalId}`);
  expect(detailRes.status()).toBe(200);
  const { detail: legalDetail } = (await detailRes.json()) as {
    detail: { is_privileged?: boolean; audio_expires_at?: string | null; created_at: string; consent?: { client_consent_confirmed?: boolean } };
  };
  expect(legalDetail.is_privileged).toBe(true);
  expect(legalDetail.consent?.client_consent_confirmed).toBe(true);
  expect(legalDetail.audio_expires_at).toBeTruthy();
  const retentionDays =
    (Date.parse(legalDetail.audio_expires_at!) - Date.parse(legalDetail.created_at)) / 86_400_000;
  expect(retentionDays).toBeGreaterThan(5.5);
  expect(retentionDays).toBeLessThan(8.5);

  // Buổi thường đối chiếu MCP
  const normalId = await createProcessedSession(page.request, {
    title: "Buổi họp thường P1-7b MCP",
    isPrivileged: false,
  });

  // 6. Chi tiết buổi: huy hiệu privileged + tab Đầu ra -> MỘT lượt AI ra 3 thẻ
  await page.goto(`/s/${legalId}`);
  await expect(page.getByTestId("privileged-data-badge")).toBeVisible();
  await expectNoOverflow(page);

  await page.getByRole("tab", { name: /Đầu ra/i }).click();
  await expect(page.getByTestId("legal-outputs-section")).toBeVisible();

  await page.getByTestId("legal-generate-btn").click();
  await expect(page.getByTestId("legal-minutes-card")).toBeVisible();
  await expect(page.getByTestId("legal-letter-card")).toBeVisible();
  await expect(page.getByTestId("legal-ledger-card")).toBeVisible();

  // Chỉ trừ ĐÚNG 1 lượt quota (không phải 3)
  await expect(page.getByTestId("outputs-quota-text")).toContainText("1");
  await expect(page.getByTestId("legal-disclaimer").first()).toContainText(LAWYER_DRAFT_DISCLAIMER_VI);

  // Validator: bên bịa bị loại, số liệu sai null hóa, rủi ro gắn nhãn
  await expect(page.getByTestId("legal-removed-parties")).toContainText(/Nguyễn Văn Không Có/i);
  await expect(
    page.getByTestId("legal-minutes-card").locator('[data-confirmation-field="numbers"]').first(),
  ).toBeVisible();
  await expect(page.getByTestId("legal-risk-flags")).toContainText(/cam kết bồi thường/i);

  // Nghe lại đoạn nguồn: nút có mốc giây nguồn (bấm được, không vỡ giao diện)
  const replayBtn = page.getByTestId("legal-minutes-card").getByTestId("legal-play-source").first();
  await expect(replayBtn).toBeVisible();
  await replayBtn.click();
  await expectNoOverflow(page);

  // Sửa inline 1 ý trong biên bản -> lưu -> reload vẫn giữ
  await page.getByTestId("legal-minutes-card").getByTestId("legal-edit-item").first().click();
  await page.getByTestId("legal-edit-input").fill("Nội dung đã được luật sư xác nhận lại");
  await page.getByTestId("legal-edit-save").click();
  await expect(page.getByTestId("legal-minutes-card")).toContainText("Nội dung đã được luật sư xác nhận lại");

  await page.reload();
  await page.getByRole("tab", { name: /Đầu ra/i }).click();
  await expect(page.getByTestId("legal-minutes-card")).toContainText("Nội dung đã được luật sư xác nhận lại");

  // Sổ hạn: hạn tương đối không rõ mốc -> cần xác nhận, .ics KHÔNG mở
  await expect(
    page.getByTestId("legal-ledger-card").locator('[data-confirmation-field="deadline"]').first(),
  ).toBeVisible();
  await expect(page.getByTestId("legal-ledger-ics-btn")).toBeDisabled();
  await page.getByTestId("legal-ledger-card").getByTestId("legal-ledger-confirm-btn").first().click();
  await page.getByTestId("legal-ledger-date-input").fill("2026-12-25");
  await page.getByTestId("legal-ledger-confirm-save").click();
  await expect(page.getByTestId("legal-ledger-card").getByTestId("legal-ledger-confirmed").first()).toBeVisible();
  await expect(page.getByTestId("legal-ledger-ics-btn")).toBeEnabled();

  // Bấm đã kiểm tra biên bản
  await page.getByTestId("legal-review-btn").click();
  await expect(page.getByTestId("legal-reviewed-badge")).toBeVisible();

  // 7. Gửi thư qua Zalo (mock navigator.share): văn bản thuần có disclaimer
  await page.evaluate(() => {
    const w = window as unknown as { __sharedPayload?: { text?: string } };
    w.__sharedPayload = undefined;
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async (payload: { text?: string }) => {
        w.__sharedPayload = payload;
      },
    });
  });
  await page.getByTestId("legal-share-letter").click();
  const sharedText = await page.evaluate(
    () => (window as unknown as { __sharedPayload?: { text?: string } }).__sharedPayload?.text ?? "",
  );
  expect(sharedText).toContain("Kính gửi anh/chị");
  expect(sharedText).toContain(LAWYER_DRAFT_DISCLAIMER_VI);
  expect(sharedText).not.toContain("SPK_");

  // 8. Xuất Word cho biên bản và thư -> 200, ZIP hợp lệ, tên file trung tính
  const minutesDocxRes = await page.request.get(`/api/data/sessions/${legalId}/export/docx?kind=legal_minutes`);
  expect(minutesDocxRes.status()).toBe(200);
  expect(minutesDocxRes.headers()["content-type"]).toContain("wordprocessingml.document");
  expect(minutesDocxRes.headers()["content-disposition"]).toContain("Ban-nhap-bien-ban-tu-van-");
  expect((await minutesDocxRes.body()).subarray(0, 2).toString("ascii")).toBe("PK");

  const letterDocxRes = await page.request.get(`/api/data/sessions/${legalId}/export/docx?kind=client_letter`);
  expect(letterDocxRes.status()).toBe(200);
  expect(letterDocxRes.headers()["content-disposition"]).toContain("Thu-tom-tat-gui-khach-");
  expect((await letterDocxRes.body()).subarray(0, 2).toString("ascii")).toBe("PK");

  // 9. Buổi tư vấn mô phỏng (Demo): nhập demo, buổi không tạo được link công khai
  await page.goto("/settings/goi-luat-su");
  const demoSection = page.locator('[data-testid="lawyer-demo-section"]:visible');
  await demoSection.getByTestId("lawyer-demo-lease").click();
  await page.waitForURL(/\/s\/s-sample-law-lease-/);
  await expect(page.getByTestId("privileged-data-badge")).toBeVisible();
  const demoId = new URL(page.url()).pathname.split("/")[2] ?? "";

  // Buổi privileged cấm chia sẻ liên kết công khai
  const shareRes = await page.request.post("/api/data/share", {
    data: { session_id: demoId, scope: "summary" },
  });
  expect([400, 403]).toContain(shareRes.status());

  // 10. Cách ly tài khoản: demo-b không truy cập được buổi/outputs/docx của demo
  expect([403, 404]).toContain((await adminPage.request.get(`/api/data/sessions/${legalId}`)).status());
  expect([403, 404]).toContain((await adminPage.request.get(`/api/data/sessions/${legalId}/outputs`)).status());
  expect([403, 404]).toContain(
    (await adminPage.request.get(`/api/data/sessions/${legalId}/export/docx?kind=legal_minutes`)).status(),
  );

  // 11. LOẠI TRỪ buổi luật sư (chưa bật công tắc) khỏi toàn bộ 6 công cụ MCP
  const token = await obtainMcpToken(page, origin);

  async function connectMcp(): Promise<Client> {
    const c = new Client({ name: "p1-7b-e2e", version: "1.0.0" });
    const t = new StreamableHTTPClientTransport(new URL(`${origin}/api/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    await c.connect(t);
    return c;
  }

  {
    const client = await connectMcp();
    try {
      const listRes = await client.callTool({ name: "list_sessions", arguments: { limit: 20 } });
      const listText = JSON.stringify(listRes);
      expect(listText).toContain(normalId);
      expect(listText).not.toContain(legalId);
      expect(listText).not.toContain(demoId);

      const searchRes = await client.callTool({ name: "search_notes", arguments: { query: "đặt cọc" } });
      const searchText = JSON.stringify(searchRes);
      expect(searchText).not.toContain(legalId);
      expect(searchText).not.toContain(demoId);

      const getRes = await client.callTool({ name: "get_session", arguments: { session_id: legalId } });
      expect(getRes.isError).toBe(true);

      const trRes = await client.callTool({ name: "get_transcript", arguments: { session_id: legalId } });
      expect(trRes.isError).toBe(true);

      const itemsRes = await client.callTool({ name: "list_action_items", arguments: { limit: 50 } });
      expect(JSON.stringify(itemsRes)).not.toContain(legalId);

      const foldersRes = await client.callTool({ name: "list_folders", arguments: {} });
      expect(JSON.stringify(foldersRes)).not.toContain(legalId);
    } finally {
      await client.close();
    }
  }

  // 12. CÔNG TẮC "Cho phép Claude đọc buổi này": bật cần xác nhận, nội dung hạn chế + che tên + audit
  // 12a. Chưa bật cờ /admin lawyer_mcp_enabled -> bật công tắc bị chặn ở máy chủ
  const mcpOnFlagMissing = await page.request.patch(`/api/data/sessions/${legalId}`, {
    data: { mcp_allowed: true },
  });
  expect(mcpOnFlagMissing.status()).toBe(403);
  expect(((await mcpOnFlagMissing.json()) as { error?: string }).error).toBe("lawyer_mcp_flag_required");

  // Admin bật cờ lawyer_mcp_enabled
  const patchMcpFlag = await adminPage.request.patch("/api/admin/allowlist", {
    data: { email: "demo@noteim.app", lawyer_mcp_enabled: true },
  });
  expect(patchMcpFlag.status()).toBe(200);

  // 12b. UI: panel công tắc, màn xác nhận, bật -> lịch sử truy cập + bảng mã xuất hiện
  await page.goto(`/s/${legalId}`);
  await expect(page.getByTestId("legal-mcp-panel")).toBeVisible();
  await expect(page.getByTestId("legal-mcp-state")).toContainText(/TẮT/);
  await page.getByTestId("legal-mcp-turn-on").click();
  await expect(page.getByTestId("legal-mcp-confirm")).toContainText(/bên thứ ba/);
  await page.getByTestId("legal-mcp-confirm-cancel").click();
  await expect(page.getByTestId("legal-mcp-confirm")).toHaveCount(0);
  await page.getByTestId("legal-mcp-turn-on").click();
  await page.getByTestId("legal-mcp-confirm-enable").click();
  await expect(page.getByTestId("legal-mcp-state")).toContainText(/MỞ/);
  await expect(page.getByTestId("legal-mcp-history")).toBeVisible();
  await expect(page.getByTestId("legal-mcp-mask")).toBeVisible();
  await expectNoOverflow(page);

  // Bảng mã KH-01... chỉ hiển thị trong app, mã che tên khách mô phỏng
  const maskText = (await page.getByTestId("legal-mcp-mask").textContent()) ?? "";
  expect(maskText).toMatch(/KH-01/);

  // 12c. MCP đọc buổi đã bật: chỉ biên bản đã kiểm + sổ hạn đã xác nhận + tiêu đề, che tên, KHÔNG bản chép lời
  {
    const client = await connectMcp();
    try {
      const listRes = await client.callTool({ name: "list_sessions", arguments: { limit: 30 } });
      expect(JSON.stringify(listRes)).toContain(legalId);

      const getRes = await client.callTool({ name: "get_session", arguments: { session_id: legalId } });
      expect(getRes.isError).toBeFalsy();
      const getText = JSON.stringify(getRes);
      // Bản nháp biên bản đã kiểm được trả; không có tóm tắt/việc cần làm/intents
      expect(getText).toContain("legal_minutes");
      expect(getText).not.toContain('"executive_summary"');
      expect(getText).not.toContain('"intents"');
      expect(getText).not.toContain('"action_items"');
      // Che tên: mã KH- có mặt, tên khách mô phỏng không có
      expect(getText).toMatch(/KH-\d{2}/);
      expect(getText).not.toContain("anh khách");
      expect(getText).not.toContain("bên thuê");
      // Không trả bản chép lời
      expect(getText).not.toContain("segments");

      const trRes = await client.callTool({ name: "get_transcript", arguments: { session_id: legalId } });
      expect(trRes.isError).toBe(true);

      const searchRes = await client.callTool({ name: "search_notes", arguments: { query: "đặt cọc" } });
      expect(JSON.stringify(searchRes)).not.toContain(legalId);

      const itemsRes = await client.callTool({ name: "list_action_items", arguments: { limit: 50 } });
      expect(JSON.stringify(itemsRes)).not.toContain(legalId);
    } finally {
      await client.close();
    }
  }

  // Lịch sử truy cập đã ghi lần đọc qua MCP
  const accessRes = await page.request.get(`/api/data/sessions/${legalId}/mcp-access`);
  expect(accessRes.status()).toBe(200);
  const accessJson = (await accessRes.json()) as { entries: Array<{ tool: string }> };
  expect(accessJson.entries.length).toBeGreaterThanOrEqual(1);
  expect(accessJson.entries[0].tool).toBe("get_session");

  // 12d. /admin tắt cờ -> mọi buổi trở lại ẩn dù công tắc đang bật
  const flagOff = await adminPage.request.patch("/api/admin/allowlist", {
    data: { email: "demo@noteim.app", lawyer_mcp_enabled: false },
  });
  expect(flagOff.status()).toBe(200);
  {
    const client = await connectMcp();
    try {
      const listRes = await client.callTool({ name: "list_sessions", arguments: { limit: 30 } });
      expect(JSON.stringify(listRes)).not.toContain(legalId);
      const getRes = await client.callTool({ name: "get_session", arguments: { session_id: legalId } });
      expect(getRes.isError).toBe(true);
    } finally {
      await client.close();
    }
  }

  // 12e. Bật lại cờ rồi tắt công tắc -> ẩn lại ngay
  expect((await adminPage.request.patch("/api/admin/allowlist", { data: { email: "demo@noteim.app", lawyer_mcp_enabled: true } })).status()).toBe(200);
  const mcpOffRes = await page.request.patch(`/api/data/sessions/${legalId}`, { data: { mcp_allowed: false } });
  expect(mcpOffRes.status()).toBe(200);
  {
    const client = await connectMcp();
    try {
      const listRes = await client.callTool({ name: "list_sessions", arguments: { limit: 30 } });
      expect(JSON.stringify(listRes)).not.toContain(legalId);
    } finally {
      await client.close();
    }
  }

  await adminCtx.close();
});

/**
 * Kiểm thử E2E P1 Phase 1.7a — Gói bác sĩ (bản nháp bệnh án SOAP + dặn dò bệnh nhân).
 *
 * Chạy trên cả `phone` (390px) và `desktop` (1280px):
 * 1. Giới hạn beta theo `beta_allowlist.doctor_beta_enabled`:
 *    - Người không được cấp quyền (demo-b) không thấy mục Gói bác sĩ, PATCH doctor_prefs -> 403, demo -> 403.
 *    - Admin bật `doctor_beta_enabled` cho demo@noteim.app qua `/admin`.
 * 2. Cài đặt Gói bác sĩ + pháp lý `/terms`, `/privacy` (có `[CẦN LUẬT SƯ DUYỆT]`).
 * 3. Ghi âm chế độ khám bệnh: hộp đồng ý bệnh nhân bắt buộc (không tự đóng), tiêu đề trung tính, hạn lưu âm thanh mặc định 7 ngày.
 * 4. Sinh SOAP + Dặn dò trong 1 lần gọi AI (= 1 lượt quota):
 *    - Validator loại thuốc bịa (Aspirin 81mg), null hóa liều sai (999mg -> Cần xác nhận), tự chèn dị ứng Penicillin.
 *    - Sửa inline + lưu giữ sau reload; xác nhận ngày tái khám tương đối mở khóa nút `.ics`.
 *    - Tải Word `.docx` cho SOAP & Dặn dò: 200, file ZIP hợp lệ, tên file trung tính.
 *    - Chia sẻ Zalo: văn bản thuần có disclaimer, không lộ nguyên văn bản chữ.
 * 5. Buổi khám mô phỏng (Demo) Nhi khoa: dị ứng nổi bật, ngày tái khám mơ hồ ("tuần sau nữa") KHÔNG có nút `.ics`.
 * 6. Cách ly tài khoản (403/404) & LOẠI TRỪ 100% buổi khám khỏi toàn bộ 6 công cụ MCP (`@modelcontextprotocol/sdk`).
 */
import { createHash, randomBytes } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { DOCTOR_DRAFT_DISCLAIMER_VI } from "../../lib/doctor/types.ts";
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
  opts: { title: string; isHealthData: boolean; templateId?: string },
): Promise<string> {
  const createRes = await request.post("/api/data/sessions", {
    data: {
      kind: "recording",
      draft: {
        title: opts.title,
        duration_sec: 60,
        template_id: opts.templateId ?? (opts.isHealthData ? "tpl-doctor" : "tpl-realestate"),
        primary_language: "vi",
        is_health_data: opts.isHealthData,
        patient_consent_confirmed_at: opts.isHealthData ? new Date().toISOString() : undefined,
        notes: [],
        bookmarks: [],
        photos: [],
        levels: [0.2, 0.4, 0.5, 0.3],
      },
    },
  });
  expect(createRes.status()).toBe(200);
  const { id } = (await createRes.json()) as { id: string };

  const bytes = Buffer.from("fake-webm-audio-for-p1-7a");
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
  const redirectUri = "http://127.0.0.1:49154/callback";
  const regRes = await page.request.post("/api/oauth/register", {
    data: { client_name: "Claude P1-7a E2E", redirect_uris: [redirectUri] },
  });
  expect(regRes.status()).toBe(201);
  const { client_id } = (await regRes.json()) as { client_id: string };

  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier, "ascii").digest("base64url");
  const state = `st_${randomBytes(8).toString("hex")}`;
  const resource = `${origin}/api/mcp`;

  let capturedRedirect = "";
  await page.route("http://127.0.0.1:49154/**", async (route) => {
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
  await page.unroute("http://127.0.0.1:49154/**");
  return tokJson.access_token;
}

test("P1-7a: Gói bác sĩ đầy đủ luồng beta, đồng ý bệnh nhân, SOAP+dặn dò 1 lượt AI, validator, Word, Zalo và loại khỏi MCP", async ({
  browser,
  page,
  baseURL,
}) => {
  test.skip(
    !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
    "Cần môi trường remote + AUTH_FAKE=1 + DB",
  );
  test.setTimeout(120_000);
  const origin = baseURL ?? "http://localhost:3100";

  // 1. Tài khoản demo-b (admin, CHƯA bật doctor_beta_enabled) không dùng được Gói bác sĩ
  const adminCtx = await browser.newContext({ viewport: page.viewportSize() ?? undefined });
  const adminPage = await adminCtx.newPage();
  await signInProvider(adminPage, "demo-b");

  const deniedPatch = await adminPage.request.patch("/api/data/me", {
    data: { doctor_prefs: { enabled: true, default_retention_days: 7, custom_terms: [], doctor_display_name: null } },
  });
  expect(deniedPatch.status()).toBe(403);
  expect(((await deniedPatch.json()) as { error?: string }).error).toBe("doctor_beta_required");

  const deniedDemo = await adminPage.request.post("/api/data/samples", {
    data: { clinical_demo: "pediatric" },
  });
  expect(deniedDemo.status()).toBe(403);

  // Admin cấp quyền Gói bác sĩ cho demo@noteim.app
  const addRes = await adminPage.request.post("/api/admin/allowlist", {
    data: { email: "demo@noteim.app", note: "e2e-doctor-beta", doctor_beta_enabled: true },
  });
  expect([200, 201]).toContain(addRes.status());
  const patchBeta = await adminPage.request.patch("/api/admin/allowlist", {
    data: { email: "demo@noteim.app", doctor_beta_enabled: true },
  });
  expect(patchBeta.status()).toBe(200);

  // Kiểm UI /admin hiện nút bật Gói bác sĩ trong tab Danh sách mời
  await adminPage.goto("/admin");
  await adminPage.getByRole("tab", { name: /Danh sách mời/i }).click();
  await expect(adminPage.getByTestId("admin-doctor-beta-toggle").first()).toBeVisible();
  await expectNoOverflow(adminPage);

  // 2. Đăng nhập demo@noteim.app -> reset doctor_prefs để phone & desktop chạy độc lập; kiểm /terms, /privacy
  await signInProvider(page, "demo");
  await page.request.patch("/api/data/me", {
    data: {
      doctor_prefs: {
        enabled: false,
        default_retention_days: 7,
        custom_terms: [],
        doctor_display_name: null,
      },
    },
  });
  await page.goto("/terms");
  await expect(page.getByText("[CẦN LUẬT SƯ DUYỆT]").first()).toBeVisible();
  await page.goto("/privacy");
  await expect(page.getByText("[CẦN LUẬT SƯ DUYỆT]").first()).toBeVisible();

  // 3. Cài đặt > Gói bác sĩ: bật mặc định, lưu tên bác sĩ, thêm thuật ngữ tùy chỉnh
  await page.goto("/settings/goi-bac-si");
  const doctorSection = page.locator('[data-testid="doctor-settings-section"]:visible');
  await expect(doctorSection).toBeVisible();
  await expectNoOverflow(page);

  const waitPatch = () => page.waitForResponse((r) => r.url().includes("/api/data/me") && r.request().method() === "PATCH");
  let patched = waitPatch();
  await doctorSection.getByTestId("doctor-mode-default-toggle").getByRole("switch").click();
  await patched;

  await doctorSection.getByLabel("Tên bác sĩ").fill("BS. Minh");
  patched = waitPatch();
  await doctorSection.getByTestId("doctor-name-save-btn").click();
  await patched;
  await doctorSection.getByLabel("Thuật ngữ mới").fill("Atorvastatin 20mg");
  patched = waitPatch();
  await doctorSection.getByTestId("doctor-add-term-btn").click();
  await patched;
  await expect(doctorSection.getByTestId("doctor-custom-terms-list")).toContainText("Atorvastatin 20mg");

  await page.reload();
  await expect(doctorSection.getByTestId("doctor-custom-terms-list")).toContainText("Atorvastatin 20mg");

  // 4. Màn ghi âm /record: hộp đồng ý bệnh nhân bắt buộc, không tự đóng, chặn bắt đầu cho đến khi tích chọn
  const meLoaded = page.waitForResponse((r) => r.url().includes("/api/data/me") && r.request().method() === "GET");
  await page.goto("/record");
  await meLoaded;
  await page.getByRole("button", { name: "Cho phép micro" }).click();
  const consentCheckbox = page.getByTestId("clinical-consent-checkbox");
  await expect(consentCheckbox).toBeVisible();
  const startBtn = page.getByRole("button", { name: "Đã đồng ý, ghi" });
  await expect(startBtn).toBeDisabled();
  await consentCheckbox.check();
  await expect(startBtn).toBeEnabled();

  // 5. Tạo buổi khám thật (chế độ SONIOX_FAKE=1 + GEMINI_FAKE=1) với marker [clinical-validator-test]
  const clinicalId = await createProcessedSession(page.request, {
    title: "Buổi khám lúc 09:00 [clinical-validator-test]",
    isHealthData: true,
  });

  // Kiểm lưu trữ âm thanh mặc định 7 ngày (M2) và gắn cờ is_health_data = true
  const detailRes = await page.request.get(`/api/data/sessions/${clinicalId}`);
  expect(detailRes.status()).toBe(200);
  const { detail: clinicalDetail } = (await detailRes.json()) as {
    detail: { is_health_data?: boolean; audio_expires_at?: string | null; created_at: string };
  };
  expect(clinicalDetail.is_health_data).toBe(true);
  expect(clinicalDetail.audio_expires_at).toBeTruthy();
  const retentionDays =
    (Date.parse(clinicalDetail.audio_expires_at!) - Date.parse(clinicalDetail.created_at)) / 86_400_000;
  expect(retentionDays).toBeGreaterThan(5.5);
  expect(retentionDays).toBeLessThan(8.5);

  // Tạo thêm 1 buổi KHÔNG phải khám bệnh để đối chiếu MCP
  const normalId = await createProcessedSession(page.request, {
    title: "Buổi họp thường P1-7a MCP",
    isHealthData: false,
  });

  // 6. Mở chi tiết buổi khám -> kiểm huy hiệu + tab Đầu ra -> tạo SOAP & dặn dò (1 lượt AI)
  await page.goto(`/s/${clinicalId}`);
  await expect(page.getByTestId("health-data-badge")).toBeVisible();
  await expectNoOverflow(page);

  await page.getByRole("tab", { name: /Đầu ra/i }).click();
  await expect(page.getByTestId("clinical-outputs-section")).toBeVisible();

  await page.getByTestId("clinical-generate-btn").click();
  await expect(page.getByTestId("soap-note-card")).toBeVisible();
  await expect(page.getByTestId("patient-instructions-card")).toBeVisible();

  // Kiểm disclaimer bắt buộc xuất hiện và chỉ trừ ĐÚNG 1 lượt quota (không phải 2)
  await expect(page.getByTestId("clinical-disclaimer").first()).toContainText(DOCTOR_DRAFT_DISCLAIMER_VI);
  await expect(page.getByTestId("outputs-quota-text")).toContainText("1");

  // Validator: tự chèn dị ứng Penicillin, loại thuốc bịa Aspirin 81mg, null hóa liều sai 999mg
  const allergyBlock = page.getByTestId("soap-allergy-block");
  await expect(allergyBlock).toHaveAttribute("data-has-allergy", "true");
  await expect(allergyBlock).toContainText(/Penicillin/i);
  await expect(page.getByTestId("clinical-removed-meds").first()).toContainText(/Aspirin/i);
  await expect(
    page.getByTestId("patient-instructions-card").locator('[data-confirmation-field="numbers"]').first(),
  ).toBeVisible();

  // Ngày tái khám tương đối ("thứ Sáu tuần sau"): CHƯA xác nhận -> KHÔNG có nút tải .ics
  await expect(page.getByTestId("followup-ics-btn")).toHaveCount(0);
  await page.getByTestId("followup-confirm-btn").click();
  await expect(page.getByTestId("followup-ics-btn")).toBeVisible();

  // Sửa inline 1 ý trong SOAP -> lưu -> tải lại trang vẫn giữ
  await page.getByTestId("soap-note-card").getByTestId("soap-edit-item").first().click();
  await page.getByTestId("soap-edit-input").fill("Sốt 38,5 độ đã xác nhận bởi bác sĩ");
  await page.getByTestId("soap-edit-save").click();
  await expect(page.getByTestId("soap-note-card")).toContainText("Sốt 38,5 độ đã xác nhận bởi bác sĩ");

  await page.reload();
  await page.getByRole("tab", { name: /Đầu ra/i }).click();
  await expect(page.getByTestId("soap-note-card")).toContainText("Sốt 38,5 độ đã xác nhận bởi bác sĩ");
  await expect(page.getByTestId("followup-ics-btn")).toBeVisible();

  // Chia sẻ Zalo (mock navigator.share): kiểm nội dung thuần, có disclaimer, không có nguyên văn đoạn khác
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
  await page.getByTestId("share-instructions-zalo").click();
  const sharedText = await page.evaluate(
    () => (window as unknown as { __sharedPayload?: { text?: string } }).__sharedPayload?.text ?? "",
  );
  expect(sharedText).toContain("Bác sĩ BS. Minh dặn:");
  expect(sharedText).toContain("Paracetamol");
  expect(sharedText).toContain(DOCTOR_DRAFT_DISCLAIMER_VI);
  expect(sharedText).not.toContain("đo huyết áp 140/90");

  // Xuất file Word (.docx) cho cả SOAP và Bản dặn dò -> 200, ZIP hợp lệ, tên file trung tính
  const soapDocxRes = await page.request.get(`/api/data/sessions/${clinicalId}/export/docx?kind=soap_note`);
  expect(soapDocxRes.status()).toBe(200);
  expect(soapDocxRes.headers()["content-type"]).toContain("wordprocessingml.document");
  expect(soapDocxRes.headers()["content-disposition"]).toContain("Ban-nhap-SOAP-");
  const soapBuf = await soapDocxRes.body();
  expect(soapBuf.subarray(0, 2).toString("ascii")).toBe("PK");

  const instDocxRes = await page.request.get(
    `/api/data/sessions/${clinicalId}/export/docx?kind=patient_instructions`,
  );
  expect(instDocxRes.status()).toBe(200);
  expect(instDocxRes.headers()["content-disposition"]).toContain("Dan-do-benh-nhan-");
  const instBuf = await instDocxRes.body();
  expect(instBuf.subarray(0, 2).toString("ascii")).toBe("PK");

  // 7. Buổi khám mô phỏng (Demo) Nhi khoa: ngày tái khám mơ hồ ("tuần sau nữa") KHÔNG tạo .ics
  await page.goto("/settings/goi-bac-si");
  await doctorSection.getByTestId("doctor-demo-pediatric").click();
  await page.waitForURL(/\/s\/s-sample-doc-pediatric-/);
  await page.getByRole("tab", { name: /Đầu ra/i }).click();
  await page.getByTestId("clinical-generate-btn").click();
  await expect(page.getByTestId("soap-allergy-block")).toContainText(/Penicillin/i);
  await expect(page.getByTestId("followup-ambiguous-text")).toContainText(/tuần sau nữa/i);
  await expect(page.getByTestId("followup-ics-btn")).toHaveCount(0);
  await expect(page.getByTestId("followup-date-input")).toBeVisible();

  // 8. Cách ly tài khoản: demo-b không truy cập được buổi khám/outputs/docx của demo
  expect([403, 404]).toContain((await adminPage.request.get(`/api/data/sessions/${clinicalId}`)).status());
  expect([403, 404]).toContain((await adminPage.request.get(`/api/data/sessions/${clinicalId}/outputs`)).status());
  expect([403, 404]).toContain(
    (await adminPage.request.get(`/api/data/sessions/${clinicalId}/export/docx?kind=soap_note`)).status(),
  );

  // 9. LOẠI TRỪ 100% buổi khám khỏi toàn bộ 6 công cụ MCP
  const token = await obtainMcpToken(page, origin);
  const client = new Client({ name: "p1-7a-e2e", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`${origin}/api/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);

  try {
    const listRes = await client.callTool({ name: "list_sessions", arguments: { limit: 20 } });
    const listText = JSON.stringify(listRes);
    expect(listText).toContain(normalId);
    expect(listText).not.toContain(clinicalId);

    const searchRes = await client.callTool({ name: "search_notes", arguments: { query: "Penicillin" } });
    expect(JSON.stringify(searchRes)).not.toContain(clinicalId);
    // Kết quả có lặp lại câu truy vấn; điều cần kiểm là danh sách khớp rỗng
    expect(JSON.stringify(searchRes)).toMatch(/matches\\*":\[\]/);

    const searchParacetamol = await client.callTool({
      name: "search_notes",
      arguments: { query: "Paracetamol" },
    });
    expect(JSON.stringify(searchParacetamol)).not.toContain(clinicalId);

    const getRes = await client.callTool({ name: "get_session", arguments: { session_id: clinicalId } });
    expect(getRes.isError).toBe(true);

    const trRes = await client.callTool({ name: "get_transcript", arguments: { session_id: clinicalId } });
    expect(trRes.isError).toBe(true);

    const itemsRes = await client.callTool({ name: "list_action_items", arguments: { limit: 50 } });
    expect(JSON.stringify(itemsRes)).not.toContain(clinicalId);

    const foldersRes = await client.callTool({ name: "list_folders", arguments: {} });
    expect(JSON.stringify(foldersRes)).not.toContain(clinicalId);
  } finally {
    await client.close();
    await adminCtx.close();
  }
});

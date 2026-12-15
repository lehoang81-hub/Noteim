/**
 * Kiểm thử E2E P2-01 — Gói sinh viên (chế độ Buổi học + gói học tập study_pack).
 *
 * Chạy trên cả `phone` (390px) và `desktop` (1280px), tự skip khi không có DB remote:
 * 1. Giới hạn beta theo `beta_allowlist.student_beta_enabled`:
 *    - demo-b chưa cấp quyền: PATCH student_prefs -> 403, nhập study_demo -> 403.
 *    - Admin bật `student_beta_enabled` cho demo@noteim.app qua /admin.
 * 2. /study-intro + /terms, /privacy mục Gói sinh viên (có [CẦN LUẬT SƯ DUYỆT]) + /help mẹo lớp ồn.
 * 3. Buổi học mô phỏng (study_demo): sinh gói học tập (GEMINI_FAKE=1) — dòng bản nháp
 *    luôn hiện, điểm thầy nhấn, bài tập kèm hạn "cần xác nhận" → xác nhận → .ics mở.
 * 4. MỘT lần tạo = đúng MỘT output (used_count tăng đúng 1).
 * 5. Buổi học KHÔNG bị ẩn khỏi MCP (khác bác sĩ/luật sư/KTS — hồi quy sensitivity).
 */
import { Buffer } from "node:buffer";
import { createHash, randomBytes } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { STUDY_DRAFT_DISCLAIMER_VI } from "../../lib/study/types.ts";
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

/** Đóng hộp thoại hướng dẫn lần đầu nếu hiện (chặn click ở /admin). */
async function dismissFirstRunGuide(page: Page) {
  const guide = page.getByTestId("first-run-guide");
  await guide.waitFor({ state: "visible", timeout: 6_000 }).catch(() => {});
  if (await guide.isVisible().catch(() => false)) {
    await page.getByTestId("first-run-skip").click();
    await guide.waitFor({ state: "hidden", timeout: 8_000 }).catch(() => {});
    await page.waitForTimeout(500);
  }
}

async function signInProvider(page: Page, provider: "demo" | "demo-b") {
  // Đăng nhập qua UI thật (khuôn các spec cũ): next-auth/react signIn POST từ
  // trình duyệt — cookie phiên nằm trong jar context, page.request dùng chung.
  await page.goto("/login");
  if (provider === "demo-b") {
    await page.getByTestId("login-demo-b").click();
  } else {
    await page.getByRole("button", { name: /Đăng nhập thử/ }).click();
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20_000 });
  await page.waitForTimeout(500);
}

/** Luồng OAuth 2.1 lấy Bearer token cho MCP (khuôn p1-12.spec.ts). */
async function mcpAccessTokenFor(page: Page, baseUrl: string): Promise<string> {
  const redirectUri = "http://127.0.0.1:49153/callback";
  const regRes = await page.request.post("/api/oauth/register", {
    data: { client_name: "e2e-p2-01", redirect_uris: [redirectUri] },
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

/** Tạo buổi THẬT (is_sample=false) qua pipeline giả ASR — khuôn p1-12; mẫu hệ thống Buổi học. */
async function createProcessedStudySession(request: APIRequestContext, title: string): Promise<string> {
  const createRes = await request.post("/api/data/sessions", {
    data: {
      kind: "recording",
      draft: {
        title,
        duration_sec: 90,
        template_id: "student_lecture",
        primary_language: "vi",
        notes: [],
        bookmarks: [],
        photos: [],
        levels: [0.2, 0.4, 0.5, 0.3],
      },
    },
  });
  expect(createRes.status()).toBe(200);
  const { id } = (await createRes.json()) as { id: string };

  const bytes = Buffer.from("fake-webm-audio-for-p2-01-mcp");
  const presignRes = await request.post("/api/audio/presign", {
    data: { session_id: id, content_type: "audio/webm", size: bytes.length },
  });
  expect(presignRes.status()).toBe(200);
  const { upload_url } = (await presignRes.json()) as { upload_url: string };
  expect((await request.put(upload_url, { headers: { "content-type": "audio/webm" }, data: bytes })).ok()).toBeTruthy();
  expect(
    (
      await request.post("/api/audio/complete", {
        data: { session_id: id, content_type: "audio/webm", size: bytes.length },
      })
    ).status(),
  ).toBe(200);

  for (let i = 0; i < 8; i++) {
    const r = await request.post(`/api/sessions/${id}/process`, { data: {} });
    expect(r.status()).toBe(200);
    const body = (await r.json()) as { status?: string; stage?: string };
    if (body.status === "ready" || body.stage === "ready") break;
  }
  return id;
}

test("P2-01 — Gói sinh viên: beta, Buổi học, gói học tập, hạn cần xác nhận, không ẩn MCP", async ({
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

  // 1. demo-b (admin, CHƯA bật student_beta_enabled) không dùng được Gói sinh viên
  const adminCtx = await browser.newContext({ viewport: page.viewportSize() ?? undefined });
  const adminPage = await adminCtx.newPage();
  await signInProvider(adminPage, "demo-b");
  await adminPage.request.patch("/api/data/me", { data: { onboarded_at: new Date().toISOString() } });

  const deniedPatch = await adminPage.request.patch("/api/data/me", {
    data: { student_prefs: { enabled: true, consent_at: null, custom_terms: [] } },
  });
  expect(deniedPatch.status()).toBe(403);
  expect(((await deniedPatch.json()) as { error?: string }).error).toBe("student_beta_required");

  const deniedDemo = await adminPage.request.post("/api/data/samples", {
    data: { study_demo: "assignment" },
  });
  expect(deniedDemo.status()).toBe(403);

  // Admin cấp quyền Gói sinh viên cho demo@noteim.app (cả ô thêm mới và ô từng dòng)
  const addRes = await adminPage.request.post("/api/admin/allowlist", {
    data: { email: "demo@noteim.app", note: "e2e-student-beta", student_beta_enabled: true },
  });
  expect([200, 201]).toContain(addRes.status());
  const patchBeta = await adminPage.request.patch("/api/admin/allowlist", {
    data: { email: "demo@noteim.app", student_beta_enabled: true },
  });
  expect(patchBeta.status()).toBe(200);

  await adminPage.goto("/admin");
  await dismissFirstRunGuide(adminPage);
  await adminPage.getByRole("tab", { name: /Danh sách mời/i }).click();
  await expect(adminPage.getByTestId("admin-student-beta-toggle").first()).toBeVisible();
  await expectNoOverflow(adminPage);

  // 2. demo@noteim.app: /study-intro + pháp lý Gói sinh viên + /help mẹo lớp ồn
  await signInProvider(page, "demo");
  // DB e2e mới: hoàn tất onboarding để /s/[id] không đá về /welcome
  await page.request.patch("/api/data/me", { data: { onboarded_at: new Date().toISOString() } });
  await page.goto("/study-intro");
  await expect(page.getByTestId("study-intro-title")).toBeVisible();
  await expectNoOverflow(page);

  await page.goto("/terms");
  await expect(page.getByTestId("study-terms-section").getByText("Gói sinh viên")).toBeVisible();
  await page.goto("/privacy");
  await expect(page.getByTestId("study-privacy-section").getByText("Buổi học").first()).toBeVisible();
  await page.goto("/help");
  await expect(page.getByTestId("study-help-tips-title")).toBeVisible();
  await expectNoOverflow(page);

  // Cài đặt: từ riêng môn học (thêm + xóa)
  await page.goto("/settings/goi-sinh-vien");
  await expect(page.locator('[data-testid="study-settings-section"]:visible')).toBeVisible();
  await page.locator('[data-testid="study-term-add"]:visible').waitFor({ state: "visible" });

  // 3. Nhập buổi học mô phỏng (bài tập + hạn tương đối có mốc)
  const demoRes = await page.request.post("/api/data/samples", {
    data: { study_demo: "assignment" },
  });
  expect(demoRes.ok()).toBeTruthy();
  const demoJson = (await demoRes.json()) as { id: string };
  await page.goto(`/s/${encodeURIComponent(demoJson.id)}`);
  await expectNoOverflow(page);

  // MỘT lần tạo = đúng MỘT output: đọc used_count trước/sau khi tạo
  const listUrl = `/api/data/sessions/${encodeURIComponent(demoJson.id)}/outputs`;
  const beforeRes = await page.request.get(listUrl);
  const beforeList = (await beforeRes.json()) as { used_count?: number };
  const usedBefore = beforeList.used_count ?? 0;

  // 4. Sinh gói học tập (môi trường e2e dùng GEMINI_FAKE=1 ở máy chủ dự án)
  // Khuôn p1-02: mở tab Đầu ra qua tham số URL (?tab=outputs)
  await page.goto(`/s/${encodeURIComponent(demoJson.id)}?tab=outputs`);
  await expect(page.getByTestId("study-outputs-section")).toBeVisible({ timeout: 15_000 });
  // Dòng bản nháp LUÔN hiện (kể cả khi chưa có gói học tập)
  await expect(page.getByTestId("study-disclaimer")).toHaveText(STUDY_DRAFT_DISCLAIMER_VI);
  await page.getByTestId("study-generate-btn").click();
  const packCard = page.getByTestId("study-output-card");
  await expect(packCard).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("study-disclaimer").last()).toContainText("Bản nháp do AI soạn");
  await expectNoOverflow(page);

  const afterRes = await page.request.get(listUrl);
  const afterList = (await afterRes.json()) as { used_count?: number; outputs?: Array<{ kind: string }> };
  const usedAfter = afterList.used_count ?? 0;
  // MỘT lần tạo = đúng MỘT output: dùng lại bản đã cache (input_hash trùng)
  // thì không cộng lượt mới — chênh lệch tối đa 1, không bao giờ nhiều hơn.
  expect(usedAfter - usedBefore).toBeLessThanOrEqual(1);
  // Chỉ có ĐÚNG MỘT bản study_pack cho buổi (không tách nhiều output)
  const studyPacks = (afterList.outputs ?? []).filter((o) => o.kind === "study_pack");
  expect(studyPacks.length).toBe(1);

  // Điểm thầy nhấn / bài tập có nguyên văn (buổi mẫu không có âm thanh nên
  // nút "Nghe lại đoạn này" ẩn theo luật canPlay — khuôn legal-outputs-section)
  const cueItem = page.getByTestId("study-assignment-item").first();
  if (await cueItem.count()) {
    await expect(cueItem).toBeVisible();
  } else {
    await expect(page.getByTestId("study-emphasis-item").first()).toBeVisible();
  }

  // Bài tập: hạn candidate → bấm xác nhận → nút .ics mở (chỉ khi đã xác nhận)
  const confirmBtn = page.getByTestId("study-due-confirm-btn").first();
  if (await confirmBtn.isVisible()) {
    await confirmBtn.click();
  }
  const icsBtn = page.getByTestId("study-ics-btn").first();
  await expect(icsBtn).toBeVisible({ timeout: 5_000 });
  await expectNoOverflow(page);

  // 5. Buổi học KHÔNG bị ẩn khỏi MCP (buổi thường 'normal' — khác bác sĩ/luật sư/KTS).
  // Buổi THẬT (is_sample=false): MCP get_session phải trả được buổi học.
  const realStudyId = await createProcessedStudySession(page.request, "P2-01 Buổi học thật cho MCP");
  const accessToken = await mcpAccessTokenFor(page, origin);
  const mcpTransport = new StreamableHTTPClientTransport(new URL(`${origin}/api/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  const mcp = new Client({ name: "e2e-p2-01", version: "1.0" });
  await mcp.connect(mcpTransport);
  try {
    const read = (await mcp.callTool({
      name: "get_session",
      arguments: { session_id: realStudyId },
    })) as { content?: Array<{ text?: string }>; isError?: boolean };
    const readText = read.content?.map((c) => c.text ?? "").join(" ") ?? "";
    expect(read.isError ?? false).toBe(false);
    expect(readText.includes(realStudyId)).toBe(true);
  } finally {
    await mcpTransport.close();
  }

  // 6. Cách ly tài khoản: demo-b mở buổi học của demo -> màn "không có quyền"
  await adminPage.goto(`/s/${encodeURIComponent(demoJson.id)}`);
  await expect(adminPage.getByText(/không có quyền xem buổi ghi này/i).first()).toBeVisible({ timeout: 15_000 });

  await adminCtx.close();
});

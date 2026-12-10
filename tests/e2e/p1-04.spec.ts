/**
 * Kiểm thử E2E P1 Phase 1.4 Phần B — Tích hợp Webhook, chống SSRF, ký HMAC,
 * thử lại 5 lần qua cron hằng ngày, Deep link /r và UI Cài đặt > Tích hợp.
 *
 * Chạy với:
 *   DATABASE_URL=postgres://postgres:pglite@127.0.0.1:54321/noteim
 *   AUTH_FAKE=1 DATA_SOURCE=remote R2_FAKE=1 SONIOX_FAKE=1 GEMINI_FAKE=1
 *   INTEGRATION_ENC_KEY=<64 hex>
 *   WEBHOOK_ALLOW_LOCAL_FOR_TESTS=1 WEBHOOK_FAST_RETRY_FOR_TESTS=1
 *   CRON_SECRET=<secret>
 */
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { verifyWebhookSignature } from "../../lib/data/server/integration-crypto";
import { validateWebhookUrl } from "../../lib/data/server/ssrf";
import { scrollWidth } from "./helpers";

const CRON_SECRET = process.env.CRON_SECRET ?? "p104-cron-test-secret";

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

interface ReceivedWebhook {
  path: string;
  headers: http.IncomingHttpHeaders;
  rawBody: string;
}

async function startMockWebhookServer(): Promise<{
  baseUrl: string;
  received: ReceivedWebhook[];
  close: () => Promise<void>;
}> {
  const received: ReceivedWebhook[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const rawBody = Buffer.concat(chunks).toString("utf8");
      const urlPath = req.url ?? "/";
      received.push({ path: urlPath, headers: req.headers, rawBody });

      if (urlPath.startsWith("/ok")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ received: true }));
        return;
      }
      if (urlPath.startsWith("/redirect")) {
        res.writeHead(302, { location: "https://example.com/elsewhere" });
        res.end("redirecting");
        return;
      }
      if (urlPath.startsWith("/fail")) {
        res.writeHead(500, { "content-type": "text/plain" });
        res.end("server error");
        return;
      }
      res.writeHead(404);
      res.end("not found");
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    received,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

/** Hàm kiểm chữ ký mẫu giống docs/WEBHOOK.md — dùng để kiểm cả timestamp quá hạn > 5 phút. */
function verifyLikeReceiverDoc(
  secret: string,
  rawBody: string,
  timestampHeader: string | undefined,
  signatureHeader: string | undefined,
  nowSec: number,
): boolean {
  if (!timestampHeader || !signatureHeader) return false;
  const ts = Number(timestampHeader);
  if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > 300) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${ts}.${rawBody}`).digest("hex");
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(signatureHeader, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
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
  await page.request.patch("/api/data/me", {
    data: { onboarded_at: new Date().toISOString(), consent_reminder: false },
  });
}

async function createProcessedSession(
  request: APIRequestContext,
  title: string,
  transcriptText: string,
): Promise<string> {
  const createRes = await request.post("/api/data/sessions", {
    data: {
      kind: "recording",
      draft: {
        title,
        duration_sec: 60,
        template_id: "tpl-realestate",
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

  const bytes = Buffer.from("fake-webm-audio-for-p1-04-webhooks");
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

  for (let i = 0; i < 6; i++) {
    const r = await request.post(`/api/sessions/${id}/process`, { data: {} });
    expect(r.status()).toBe(200);
    const body = (await r.json()) as { status?: string; stage?: string };
    if (body.status === "ready" || body.stage === "ready") break;
  }

  // Ghi đè 1 đoạn bản chữ rõ ràng để ý định trích ra ổn định & kiểm chống rò bản chữ
  const detailRes = await request.get(`/api/data/sessions/${id}`);
  expect(detailRes.status()).toBe(200);
  const detail = (await detailRes.json()) as { segments?: Array<{ id: string }> };
  const firstSegId = detail.segments?.[0]?.id;
  if (firstSegId) {
    await request.patch(`/api/data/sessions/${id}/transcript`, {
      data: { segment_id: firstSegId, text: transcriptText },
    });
  }
  return id;
}

test.describe("Remote P1-1.4 Phần B: Tích hợp Webhook, chống SSRF, thử lại & Deep link /r", () => {
  test("Chống SSRF: khóa kép localhost (thiếu 1 trong 2 cờ vẫn chặn) và DNS trả IP nội bộ bị chặn", async () => {
    const prevAllow = process.env.WEBHOOK_ALLOW_LOCAL_FOR_TESTS;
    const prevFake = process.env.AUTH_FAKE;
    const prevVercel = process.env.VERCEL_ENV;

    try {
      // 1. Có WEBHOOK_ALLOW_LOCAL_FOR_TESTS=1 nhưng thiếu AUTH_FAKE=1 -> VẪN CHẶN
      process.env.WEBHOOK_ALLOW_LOCAL_FOR_TESTS = "1";
      process.env.AUTH_FAKE = "0";
      delete process.env.VERCEL_ENV;
      const r1 = await validateWebhookUrl("http://127.0.0.1:9999/ok");
      expect(r1.ok).toBe(false);

      // 2. Có AUTH_FAKE=1 nhưng thiếu WEBHOOK_ALLOW_LOCAL_FOR_TESTS=1 -> VẪN CHẶN
      process.env.WEBHOOK_ALLOW_LOCAL_FOR_TESTS = "0";
      process.env.AUTH_FAKE = "1";
      const r2 = await validateWebhookUrl("http://127.0.0.1:9999/ok");
      expect(r2.ok).toBe(false);

      // 3. Có cả 2 cờ nhưng VERCEL_ENV=production -> VẪN CHẶN
      process.env.WEBHOOK_ALLOW_LOCAL_FOR_TESTS = "1";
      process.env.AUTH_FAKE = "1";
      process.env.VERCEL_ENV = "production";
      const r3 = await validateWebhookUrl("http://127.0.0.1:9999/ok");
      expect(r3.ok).toBe(false);

      // 4. Hostname ngoài phân giải DNS ra IP nội bộ / IPv4-mapped IPv6 -> BỊ CHẶN
      delete process.env.VERCEL_ENV;
      for (const badIp of [
        "127.0.0.1",
        "10.0.0.5",
        "172.16.0.9",
        "192.168.1.20",
        "169.254.169.254",
        "100.64.0.1",
        "0.0.0.0",
        "224.0.0.1",
        "::1",
        "fc00::1",
        "fe80::1",
        "::ffff:127.0.0.1",
        "::ffff:169.254.169.254",
      ]) {
        const dnsRes = await validateWebhookUrl("https://evil-rebind.example.com/hook", {
          lookup: async () => [{ address: badIp }],
        });
        expect(dnsRes.ok, `Expected ${badIp} to be blocked`).toBe(false);
        if (!dnsRes.ok) expect(dnsRes.code).toBe("webhook_url_private_ip_blocked");
      }

      // 5. Hostname phân giải ra IP công cộng -> CHO PHÉP
      const goodRes = await validateWebhookUrl("https://hooks.example.com/noteim", {
        lookup: async () => [{ address: "93.184.216.34" }],
      });
      expect(goodRes.ok).toBe(true);
    } finally {
      if (prevAllow === undefined) delete process.env.WEBHOOK_ALLOW_LOCAL_FOR_TESTS;
      else process.env.WEBHOOK_ALLOW_LOCAL_FOR_TESTS = prevAllow;
      if (prevFake === undefined) delete process.env.AUTH_FAKE;
      else process.env.AUTH_FAKE = prevFake;
      if (prevVercel === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = prevVercel;
    }
  });

  test("API 401/403/404, chống SSRF khi lưu, chữ ký HMAC + timestamp cũ bị từ chối, chỉ gửi confirmed, không lộ bản chữ, 3xx lỗi, thử lại 5 lần -> failed, export không lộ bí mật, /r?intent", async ({
    page,
    browser,
  }) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB + INTEGRATION_ENC_KEY",
    );
    const mockServer = await startMockWebhookServer();
    try {
      // 1. 401 khi chưa đăng nhập
      const anonCtx = await browser.newContext();
      try {
        expect((await anonCtx.request.get("/api/data/integrations")).status()).toBe(401);
        expect(
          (await anonCtx.request.post("/api/data/integrations", { data: { name: "x", target_url: "https://a.com" } })).status(),
        ).toBe(401);
        expect((await anonCtx.request.patch("/api/data/integrations/ig-1", { data: { enabled: false } })).status()).toBe(401);
        expect((await anonCtx.request.delete("/api/data/integrations/ig-1")).status()).toBe(401);
        expect((await anonCtx.request.post("/api/data/integrations/ig-1/test")).status()).toBe(401);
        expect(
          (await anonCtx.request.post("/api/data/sessions/s-1/intents/i-1/send", { data: { integration_id: "ig-1" } })).status(),
        ).toBe(401);
        expect((await anonCtx.request.get("/api/data/intents/i-1")).status()).toBe(401);

        // Chưa đăng nhập mở /r?intent=abc -> chuyển về /login (không open redirect)
        const anonPage = await anonCtx.newPage();
        await anonPage.goto("/r?intent=abc&next=https://evil.example.com");
        await anonPage.waitForURL(/\/login/);
        expect(anonPage.url()).toContain("/login");
        await anonPage.close();
      } finally {
        await anonCtx.close();
      }

      // 2. Đăng nhập demo
      await signInProvider(page, "demo");

      // Dọn integration cũ nếu còn từ lần chạy trước
      const existingRes = await page.request.get("/api/data/integrations");
      expect(existingRes.status()).toBe(200);
      const existingJson = (await existingRes.json()) as { integrations: Array<{ id: string }> };
      for (const ig of existingJson.integrations) {
        await page.request.delete(`/api/data/integrations/${ig.id}`);
      }

      // 3. SSRF bị từ chối khi lưu
      const badUrls = [
        "http://example.com/hook",
        "https://169.254.169.254/latest/meta-data",
        "https://10.0.0.1/hook",
        "https://192.168.1.1/hook",
        "https://172.16.0.1/hook",
        "https://[::1]/hook",
        "https://user:pass@example.com/hook",
        "https://example.com:8443/hook",
      ];
      for (const badUrl of badUrls) {
        const res = await page.request.post("/api/data/integrations", {
          data: { name: "Bad hook", target_url: badUrl },
        });
        expect(res.status(), `Expected 400 for ${badUrl}`).toBe(400);
      }

      // 4. Tạo 3 webhook trỏ tới máy nhận giả: /ok, /redirect, /fail
      const okCreate = await page.request.post("/api/data/integrations", {
        data: { name: "Mock OK", target_url: `${mockServer.baseUrl}/ok` },
      });
      expect(okCreate.status()).toBe(200);
      const okCreated = (await okCreate.json()) as {
        integration: { id: string; secret_hint: string };
        secret: string;
      };
      expect(okCreated.secret).toMatch(/^whsec_[0-9a-f]{64}$/);
      expect(okCreated.integration.secret_hint).toBe(okCreated.secret.slice(-4));

      const redirectCreate = await page.request.post("/api/data/integrations", {
        data: { name: "Mock Redirect", target_url: `${mockServer.baseUrl}/redirect` },
      });
      expect(redirectCreate.status()).toBe(200);
      const redirectIg = ((await redirectCreate.json()) as { integration: { id: string } }).integration;

      const failCreate = await page.request.post("/api/data/integrations", {
        data: { name: "Mock Fail", target_url: `${mockServer.baseUrl}/fail` },
      });
      expect(failCreate.status()).toBe(200);
      const failIg = ((await failCreate.json()) as { integration: { id: string } }).integration;

      // GET /api/data/integrations và GET /api/data/export KHÔNG lộ bí mật
      const listRes = await page.request.get("/api/data/integrations");
      expect(listRes.status()).toBe(200);
      const listRaw = await listRes.text();
      expect(listRaw).not.toContain(okCreated.secret);
      expect(listRaw).not.toContain("secret_hash");
      expect(listRaw).not.toContain("secret_encrypted");

      const exportRes = await page.request.get("/api/data/export");
      expect(exportRes.status()).toBe(200);
      const exportRaw = await exportRes.text();
      expect(exportRaw).toContain("Mock OK");
      expect(exportRaw).not.toContain(okCreated.secret);
      expect(exportRaw).not.toContain("secret_hash");

      // 5. Gửi thử (POST /test) + kiểm chữ ký HMAC + kiểm từ chối timestamp cũ (> 5 phút)
      const testRes = await page.request.post(`/api/data/integrations/${okCreated.integration.id}/test`);
      expect(testRes.status()).toBe(200);
      const testJson = (await testRes.json()) as { delivered: boolean; status_code: number };
      expect(testJson.delivered).toBe(true);
      expect(testJson.status_code).toBe(200);

      const testReq = mockServer.received.find((r) => r.path === "/ok");
      expect(testReq).toBeTruthy();
      const tsHeader = String(testReq!.headers["x-noteim-timestamp"] ?? "");
      const sigHeader = String(testReq!.headers["x-noteim-signature"] ?? "");
      const deliveryHeader = String(testReq!.headers["x-noteim-delivery-id"] ?? "");
      expect(deliveryHeader.length).toBeGreaterThan(0);

      // Kiểm bằng hàm của máy chủ và hàm mẫu trong docs/WEBHOOK.md
      const nowSec = Math.floor(Date.now() / 1000);
      expect(
        verifyWebhookSignature({
          secret: okCreated.secret,
          timestampHeader: tsHeader,
          rawBody: testReq!.rawBody,
          signatureHeader: sigHeader,
          nowSec,
        }).ok,
      ).toBe(true);
      expect(verifyLikeReceiverDoc(okCreated.secret, testReq!.rawBody, tsHeader, sigHeader, nowSec)).toBe(true);
      // Timestamp lệch quá 5 phút (301 giây) -> bên nhận phải từ chối
      expect(verifyLikeReceiverDoc(okCreated.secret, testReq!.rawBody, tsHeader, sigHeader, nowSec + 400)).toBe(false);
      // Sửa nội dung body -> chữ ký sai
      expect(verifyLikeReceiverDoc(okCreated.secret, `${testReq!.rawBody} `, tsHeader, sigHeader, nowSec)).toBe(false);

      // 6. Tạo buổi có tiêu đề & bản chữ bí mật riêng, trích ý định
      const secretTitle = "BUOI_BI_MAT_KHONG_DUOC_LO_P104";
      const secretTranscript =
        "Hôm nay Lan trả 200 nghìn tiền ăn trưa cho Lan và Minh. Ghi chú mật: MA_NOI_BO_XYZ987.";
      const sessionId = await createProcessedSession(page.request, secretTitle, secretTranscript);

      const detectRes = await page.request.post(`/api/data/sessions/${sessionId}/intents`, {
        data: {},
      });
      expect(detectRes.status()).toBe(200);
      const detectJson = (await detectRes.json()) as {
        intents: Array<{ id: string; type: string; status: string }>;
      };
      expect(detectJson.intents.length).toBeGreaterThan(0);
      const intentId = detectJson.intents[0].id;

      // 7. Ý định còn draft -> KHÔNG cho gửi (400 intent_not_confirmed)
      const draftSend = await page.request.post(`/api/data/sessions/${sessionId}/intents/${intentId}/send`, {
        data: { integration_id: okCreated.integration.id },
      });
      expect(draftSend.status()).toBe(400);
      const draftBody = (await draftSend.json()) as { error: string };
      expect(draftBody.error).toBe("intent_not_confirmed");

      // 8. Xác nhận ý định -> gửi tới /ok thành công, payload KHÔNG chứa bản chữ hay tiêu đề
      const confirmRes = await page.request.patch(`/api/data/sessions/${sessionId}/intents/${intentId}`, {
        data: { status: "confirmed" },
      });
      expect(confirmRes.status()).toBe(200);

      const okCountBefore = mockServer.received.filter((r) => r.path === "/ok").length;
      const sendOkRes = await page.request.post(`/api/data/sessions/${sessionId}/intents/${intentId}/send`, {
        data: { integration_id: okCreated.integration.id },
      });
      expect(sendOkRes.status()).toBe(200);
      const sendOkJson = (await sendOkRes.json()) as { delivery: { id: string; status: string } };
      expect(sendOkJson.delivery.status).toBe("delivered");

      const okDeliveries = mockServer.received.filter((r) => r.path === "/ok");
      expect(okDeliveries.length).toBe(okCountBefore + 1);
      const deliveredPayloadRaw = okDeliveries[okDeliveries.length - 1].rawBody;
      expect(deliveredPayloadRaw).not.toContain(secretTitle);
      expect(deliveredPayloadRaw).not.toContain("MA_NOI_BO_XYZ987");
      const deliveredPayload = JSON.parse(deliveredPayloadRaw) as Record<string, unknown>;
      expect(Object.keys(deliveredPayload).sort()).toEqual([
        "created_at",
        "data",
        "delivery_id",
        "intent_id",
        "type",
      ]);

      // 9. Gửi tới /redirect (302) -> coi là lỗi webhook_redirect_blocked
      const sendRedirRes = await page.request.post(`/api/data/sessions/${sessionId}/intents/${intentId}/send`, {
        data: { integration_id: redirectIg.id },
      });
      expect(sendRedirRes.status()).toBe(200);
      const sendRedirJson = (await sendRedirRes.json()) as {
        delivery: { status: string; last_error_code: string | null };
      };
      expect(sendRedirJson.delivery.status).toBe("pending");
      expect(sendRedirJson.delivery.last_error_code).toBe("webhook_redirect_blocked");

      // 10. Gửi tới /fail (500) -> attempts=1 pending; chạy cron 4 lần -> attempts=5 failed
      const sendFailRes = await page.request.post(`/api/data/sessions/${sessionId}/intents/${intentId}/send`, {
        data: { integration_id: failIg.id },
      });
      expect(sendFailRes.status()).toBe(200);
      const sendFailJson = (await sendFailRes.json()) as {
        delivery: { id: string; status: string; attempts: number };
      };
      expect(sendFailJson.delivery.status).toBe("pending");
      expect(sendFailJson.delivery.attempts).toBe(1);

      for (let i = 0; i < 4; i++) {
        const cronRes = await page.request.get("/api/cron/audio-expiry", {
          headers: { authorization: `Bearer ${CRON_SECRET}` },
        });
        expect(cronRes.status()).toBe(200);
      }

      const afterCronList = await page.request.get("/api/data/integrations");
      expect(afterCronList.status()).toBe(200);
      const afterCronJson = (await afterCronList.json()) as {
        deliveries: Array<{ id: string; status: string; attempts: number }>;
      };
      const failedRow = afterCronJson.deliveries.find((d) => d.id === sendFailJson.delivery.id);
      expect(failedRow).toBeTruthy();
      expect(failedRow!.attempts).toBe(5);
      expect(failedRow!.status).toBe("failed");

      // 11. Deep link /r?intent=<id>: chủ ý định xem được, không tràn ngang
      await page.goto(`/r?intent=${encodeURIComponent(intentId)}`);
      await expect(page.getByTestId("deep-link-intent-card")).toBeVisible({ timeout: 10000 });
      await expect(page.getByTestId("deep-link-copy-json")).toBeVisible();
      await expectNoOverflow(page);

      // 12. Người khác (demo-b) -> 403/404 và không xem được /r?intent=<id>
      const bCtx = await browser.newContext();
      try {
        const bPage = await bCtx.newPage();
        await signInProvider(bPage, "demo-b");
        expect(
          (await bPage.request.patch(`/api/data/integrations/${okCreated.integration.id}`, { data: { enabled: false } })).status(),
        ).toBe(403);
        expect((await bPage.request.delete(`/api/data/integrations/${okCreated.integration.id}`)).status()).toBe(403);
        expect((await bPage.request.post(`/api/data/integrations/${okCreated.integration.id}/test`)).status()).toBe(403);
        const bSendStatus = (
          await bPage.request.post(`/api/data/sessions/${sessionId}/intents/${intentId}/send`, {
            data: { integration_id: okCreated.integration.id },
          })
        ).status();
        expect([403, 404]).toContain(bSendStatus);
        const bIntentRes = await bPage.request.get(`/api/data/intents/${intentId}`);
        expect(bIntentRes.status()).toBe(403);

        await bPage.goto(`/r?intent=${encodeURIComponent(intentId)}`);
        await expect(bPage.getByTestId("deep-link-screen")).toBeVisible({ timeout: 10000 });
        await expect(bPage.getByTestId("deep-link-intent-card")).toHaveCount(0);
        await expect(bPage.getByText(/không có quyền|không tìm thấy|permission|not found/i)).toBeVisible({
          timeout: 10000,
        });
        await bPage.close();
      } finally {
        await bCtx.close();
      }

      // 13. 404 với ID không tồn tại
      expect((await page.request.delete("/api/data/integrations/00000000-0000-4000-8000-000000000000")).status()).toBe(404);
      expect((await page.request.get("/api/data/intents/00000000-0000-4000-8000-000000000000")).status()).toBe(404);

      // Dọn integration đã tạo
      await page.request.delete(`/api/data/integrations/${okCreated.integration.id}`);
      await page.request.delete(`/api/data/integrations/${redirectIg.id}`);
      await page.request.delete(`/api/data/integrations/${failIg.id}`);
    } finally {
      await mockServer.close();
    }
  });

  test("UI Cài đặt > Tích hợp (/settings/tich-hop) và nút Gửi tới trên thẻ ý định (phone + desktop)", async ({
    page,
  }) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB + INTEGRATION_ENC_KEY",
    );
    const mockServer = await startMockWebhookServer();
    try {
      await signInProvider(page, "demo");

      // Dọn integration cũ
      const existingRes = await page.request.get("/api/data/integrations");
      if (existingRes.ok()) {
        const existing = (await existingRes.json()) as { integrations: Array<{ id: string }> };
        for (const ig of existing.integrations) {
          await page.request.delete(`/api/data/integrations/${ig.id}`);
        }
      }

      await page.goto("/settings/tich-hop");
      const section = page.locator('[data-testid="integrations-section"]:visible');
      await expect(section).toBeVisible({ timeout: 10000 });
      await expectNoOverflow(page);

      // Thêm webhook mới trên UI
      await section.getByTestId("integration-name-input").fill("UI Webhook Test");
      await section.getByTestId("integration-url-input").fill(`${mockServer.baseUrl}/ok`);
      await section.getByTestId("integration-create-btn").click();

      // Khóa bí mật chỉ hiện 1 lần
      await expect(section.getByTestId("integration-secret-once")).toBeVisible({ timeout: 10000 });
      await expect(section.getByTestId("integration-card")).toHaveCount(1);

      // Bấm Gửi thử -> máy nhận giả nhận payload mẫu (không cần tạo bản ghi delivery vì không có intent_id)
      const countBeforeTest = mockServer.received.length;
      await section.getByTestId("integration-test-btn").first().click();
      await expect.poll(() => mockServer.received.length, { timeout: 10000 }).toBeGreaterThan(countBeforeTest);

      // Tạo buổi + xác nhận ý định -> thấy nút Gửi tới và liên kết /r?intent= trên tab Đầu ra
      const sid = await createProcessedSession(
        page.request,
        "P1-1.4 UI Buổi gửi webhook",
        "Hôm nay Nam chi 150 nghìn tiền cà phê.",
      );
      await page.goto(`/s/${sid}?tab=outputs`);
      await expect(page.getByTestId("intents-section")).toBeVisible({ timeout: 10000 });
      await page.getByTestId("intents-detect-btn").click();
      const firstCard = page.getByTestId("intent-card").first();
      await expect(firstCard).toBeVisible({ timeout: 10000 });
      const firstId = await firstCard.getAttribute("data-intent-id");
      expect(firstId).toBeTruthy();
      await firstCard.getByTestId("intent-confirm-btn").click();
      const confirmedCard = page.locator(`[data-testid="intent-card"][data-intent-id="${firstId}"]`);
      await expect(confirmedCard.getByTestId("intent-deep-link")).toBeVisible({ timeout: 10000 });
      await expect(confirmedCard.getByTestId("intent-send-btn")).toBeVisible({ timeout: 10000 });
      const countBeforeSend = mockServer.received.length;
      await confirmedCard.getByTestId("intent-send-btn").click();
      await expect.poll(() => mockServer.received.length, { timeout: 10000 }).toBeGreaterThan(countBeforeSend);
      await expectNoOverflow(page);

      // Quay lại /settings/tich-hop -> thấy lịch sử 20 lần gửi gần nhất -> xóa webhook
      await page.goto("/settings/tich-hop");
      const section2 = page.locator('[data-testid="integrations-section"]:visible');
      await expect(section2.getByTestId("integration-card")).toHaveCount(1, { timeout: 10000 });
      await expect(section2.getByTestId("delivery-row").first()).toBeVisible({ timeout: 10000 });
      await section2.getByTestId("integration-delete-btn").first().click();
      await page.getByRole("button", { name: /Xóa tích hợp|Delete integration/i }).click();
      await expect(section2.getByTestId("integrations-empty")).toBeVisible({ timeout: 10000 });
    } finally {
      await mockServer.close();
    }
  });
});

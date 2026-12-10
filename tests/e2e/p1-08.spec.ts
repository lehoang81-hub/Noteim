/**
 * Kiểm thử E2E P1 Phase 1.8 — Sẵn sàng mời beta:
 * - A1: chatAsk đếm nguyên tử mọi lần gọi AI (lỗi vẫn tính, gửi song song không vượt trần 10 gói Free).
 * - A2: Giới hạn 5 tích hợp/người nguyên tử (FOR UPDATE): 8 request song song chỉ tạo đúng 5.
 * - B: Cron sao lưu hằng ngày mã hóa AES-256-GCM + dòng "Sao lưu gần nhất" trên /admin.
 * - C: Web Share Target (POST multipart /share-target -> SW -> IndexedDB -> /import?shared=1 -> tải lên;
 *      file sai định dạng bị từ chối & không lưu; đăng xuất xóa IndexedDB; hướng dẫn iOS).
 * - D: Hướng dẫn lần đầu 3 bước (401/400/200 cho /api/data/me/intro, hiện cho người mới, không tự hiện cho người cũ >=1 buổi,
 *      Bỏ qua lưu máy chủ, mở lại từ Cài đặt).
 */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { scrollWidth } from "./helpers";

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
  await page.request.patch("/api/data/me", {
    data: { onboarded_at: new Date().toISOString(), consent_reminder: false },
  });
}

async function createProcessedSession(request: APIRequestContext, title: string): Promise<string> {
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

  const bytes = Buffer.from("fake-webm-audio-for-p1-08");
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
  return id;
}

test.describe("Remote P1-1.8: Vá nợ A1/A2, Sao lưu M8, Web Share Target M9 & Hướng dẫn lần đầu M10", () => {
  test("A1 + A2 + B: chatAsk nguyên tử (lỗi vẫn tính + song song), 5 tích hợp FOR UPDATE song song, cron backup & /admin", async ({
    page,
    browser,
  }) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB + GEMINI_FAKE=1",
    );

    // 1. A1: demo (gói Free, 10 câu/buổi) — 2 lần lỗi [chat-fail] vẫn tính lượt, sau đó 12 request song song chỉ tối đa 8 đạt
    await signInProvider(page, "demo");
    const sid = await createProcessedSession(page.request, "P1-1.8 Buổi kiểm hạn mức chat");

    for (let i = 0; i < 2; i++) {
      const failRes = await page.request.post(`/api/data/sessions/${sid}/chat`, {
        data: { question: `Câu hỏi lỗi số ${i + 1} [chat-fail]` },
      });
      expect(failRes.status()).toBe(502);
      const failBody = (await failRes.json()) as { error?: string };
      expect(failBody.error).toBe("ai_unavailable");
    }

    const burst = await Promise.all(
      Array.from({ length: 12 }, (_, idx) =>
        page.request.post(`/api/data/sessions/${sid}/chat`, {
          data: { question: `Câu hỏi song song ${idx + 1}?` },
        }),
      ),
    );
    const okCount = burst.filter((r) => r.status() === 200).length;
    const quotaCount = burst.filter((r) => r.status() === 429).length;
    expect(okCount).toBe(8);
    expect(quotaCount).toBe(4);

    // 2. A2: 8 request tạo tích hợp song song -> chỉ đúng 5 thành công, 3 bị chặn integration_limit_reached
    const listBefore = (await (await page.request.get("/api/data/integrations")).json()) as {
      integrations: Array<{ id: string }>;
    };
    for (const item of listBefore.integrations ?? []) {
      await page.request.delete(`/api/data/integrations/${item.id}`);
    }

    const intBurst = await Promise.all(
      Array.from({ length: 8 }, (_, idx) =>
        page.request.post("/api/data/integrations", {
          data: {
            name: `Webhook song song ${idx + 1}`,
            target_url: `https://127.0.0.1:443/hook-${idx + 1}`,
          },
        }),
      ),
    );
    const createdIntegrations: string[] = [];
    let intOk = 0;
    let intLimit = 0;
    for (const r of intBurst) {
      if (r.status() === 200 || r.status() === 201) {
        intOk += 1;
        const j = (await r.json()) as { integration?: { id: string } };
        if (j.integration?.id) createdIntegrations.push(j.integration.id);
      } else if (r.status() === 400) {
        const j = (await r.json()) as { error?: string };
        if (j.error === "integration_limit_reached") intLimit += 1;
      }
    }
    try {
      expect(intOk).toBe(5);
      expect(intLimit).toBe(3);
    } finally {
      for (const id of createdIntegrations) {
        await page.request.delete(`/api/data/integrations/${id}`);
      }
    }

    // 3. B: Cron sao lưu hằng ngày + /admin hiện dòng "Sao lưu gần nhất"
    const cronSecret = process.env.CRON_SECRET ?? "p106-cron-test-secret";
    const cronRes = await page.request.get("/api/cron/audio-expiry", {
      headers: { Authorization: `Bearer ${cronSecret}` },
    });
    expect(cronRes.status()).toBe(200);
    const cronJson = (await cronRes.json()) as {
      backup?: { skipped?: boolean; status?: string; tableCount?: number; date?: string };
    };
    expect(cronJson.backup?.skipped).toBe(false);
    expect(cronJson.backup?.status).toBe("completed");
    expect((cronJson.backup?.tableCount ?? 0)).toBeGreaterThanOrEqual(30);

    // Mở /admin bằng demo-b (ADMIN_EMAILS) kiểm dòng Sao lưu gần nhất
    const adminCtx = await browser.newContext({ viewport: page.viewportSize() ?? undefined });
    try {
      const adminPage = await adminCtx.newPage();
      await signInProvider(adminPage, "demo-b");
      await adminPage.goto("/admin");
      const backupLine = adminPage.getByTestId("admin-latest-backup");
      await expect(backupLine).toBeVisible({ timeout: 10000 });
      await expect(backupLine).toContainText(cronJson.backup!.date!);
      await expect(backupLine).toContainText(/hoàn tất|completed/i);
      await expectNoOverflow(adminPage);
      await adminPage.close();
    } finally {
      await adminCtx.close();
    }
  });

  test("C: Web Share Target (SW POST multipart -> IndexedDB -> /import?shared=1 -> tải lên, từ chối file lạ, đăng xuất xóa IndexedDB, hướng dẫn iOS)", async ({
    page,
    browser,
  }) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB",
    );

    await signInProvider(page, "demo");
    await page.goto("/");

    // Đợi Service Worker đăng ký và kiểm soát trang
    await page.evaluate(async () => {
      if (!("serviceWorker" in navigator)) return;
      await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller), null, { timeout: 15000 });

    // 1. File sai định dạng (.txt) -> SW từ chối, chuyển hướng share_error=invalid_format, KHÔNG lưu IndexedDB
    const invalidRedirect = await page.evaluate(async () => {
      const fd = new FormData();
      fd.append("files", new File(["hello plain text"], "notes.txt", { type: "text/plain" }));
      const res = await fetch("/share-target", { method: "POST", body: fd });
      return res.url;
    });
    expect(invalidRedirect).toContain("/import?shared=1&share_error=invalid_format");

    await page.goto("/import?shared=1&share_error=invalid_format");
    await expect(page.getByTestId("shared-inbox-error")).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId("shared-inbox-panel")).toHaveCount(0);

    // 2. File âm thanh hợp lệ (audio/mp4) -> SW lưu vào IndexedDB -> /import?shared=1 -> bấm Tải lên -> tạo buổi & xóa IndexedDB
    const validRedirect = await page.evaluate(async () => {
      const fd = new FormData();
      fd.append("files", new File([new Uint8Array([1, 2, 3, 4, 5, 6])], "zalo-voice.m4a", { type: "audio/mp4" }));
      const res = await fetch("/share-target", { method: "POST", body: fd });
      return res.url;
    });
    expect(validRedirect).toContain("/import?shared=1");
    expect(validRedirect).not.toContain("share_error");

    await page.goto("/import?shared=1");
    await expect(page.getByTestId("shared-inbox-panel")).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId("shared-inbox-file")).toContainText("zalo-voice.m4a");
    await expectNoOverflow(page);

    await page.getByTestId("shared-inbox-upload").click();
    await expect(page).toHaveURL(/\/s\/.+\/processing/, { timeout: 15000 });

    // Kiểm tra IndexedDB noteim-share-inbox đã được xóa sạch sau khi tải lên
    const afterUpload = await page.evaluate(async () => {
      return await new Promise<unknown>((resolve) => {
        const req = indexedDB.open("noteim-share-inbox", 1);
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains("inbox")) {
            db.close();
            resolve(null);
            return;
          }
          const tx = db.transaction("inbox", "readonly");
          const getReq = tx.objectStore("inbox").get("latest");
          getReq.onsuccess = () => {
            db.close();
            resolve(getReq.result ?? null);
          };
          getReq.onerror = () => {
            db.close();
            resolve(null);
          };
        };
        req.onerror = () => resolve(null);
      });
    });
    expect(afterUpload).toBeNull();

    // 3. Đăng xuất xóa sạch dữ liệu IndexedDB hộp thư chia sẻ
    await page.evaluate(async () => {
      const fd = new FormData();
      fd.append("files", new File([new Uint8Array([9, 8, 7])], "pending-logout.m4a", { type: "audio/mp4" }));
      await fetch("/share-target", { method: "POST", body: fd });
    });
    await page.goto("/settings/tai-khoan");
    const signOutBtn = page.getByRole("button", { name: /Đăng xuất|Sign out|로그아웃/i }).first();
    await expect(signOutBtn).toBeVisible({ timeout: 10000 });
    await signOutBtn.click();
    await page.waitForTimeout(800);

    const afterSignOut = await page.evaluate(async () => {
      return await new Promise<unknown>((resolve) => {
        const req = indexedDB.open("noteim-share-inbox", 1);
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains("inbox")) {
            db.close();
            resolve(null);
            return;
          }
          const tx = db.transaction("inbox", "readonly");
          const getReq = tx.objectStore("inbox").get("latest");
          getReq.onsuccess = () => {
            db.close();
            resolve(getReq.result ?? null);
          };
          getReq.onerror = () => {
            db.close();
            resolve(null);
          };
        };
        req.onerror = () => resolve(null);
      });
    });
    expect(afterSignOut).toBeNull();

    // 4. Hướng dẫn iOS hiện khi mở /import bằng iOS Safari
    const iosCtx = await browser.newContext({
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
      viewport: { width: 390, height: 844 },
    });
    try {
      const iosPage = await iosCtx.newPage();
      await signInProvider(iosPage, "demo");
      await iosPage.goto("/import");
      await expect(iosPage.getByTestId("import-ios-guide")).toBeVisible({ timeout: 10000 });
      await expectNoOverflow(iosPage);
      await iosPage.close();
    } finally {
      await iosCtx.close();
    }
  });

  test("D: Hướng dẫn lần đầu 3 bước (401/400/200, hiện cho người mới, không tự hiện cho người cũ >=1 buổi, bỏ qua & mở lại từ Cài đặt)", async ({
    page,
    browser,
  }) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB",
    );

    // 1. 401 chưa đăng nhập cho /api/data/me/intro
    const anonCtx = await browser.newContext();
    try {
      expect((await anonCtx.request.get("/api/data/me/intro")).status()).toBe(401);
      expect((await anonCtx.request.post("/api/data/me/intro", { data: { completed: true } })).status()).toBe(401);
    } finally {
      await anonCtx.close();
    }

    // 2. Người dùng cũ (demo đã có >= 1 buổi): đặt lại intro_completed_at=null vẫn KHÔNG tự hiện (should_show=false)
    await signInProvider(page, "demo");
    expect((await page.request.post("/api/data/me/intro", { data: { invalid: 1 } })).status()).toBe(400);
    expect((await page.request.post("/api/data/me/intro", { data: { completed: false } })).status()).toBe(200);

    const existingStatus = (await (await page.request.get("/api/data/me/intro")).json()) as {
      session_count: number;
      should_show: boolean;
    };
    expect(existingStatus.session_count).toBeGreaterThanOrEqual(1);
    expect(existingStatus.should_show).toBe(false);

    await page.goto("/");
    await page.waitForTimeout(800);
    await expect(page.getByTestId("first-run-guide")).toHaveCount(0);

    // 3. Người mới (0 buổi, intro_completed_at=null): tự hiện hướng dẫn 3 bước, bấm Tiếp theo & Bỏ qua lưu máy chủ
    await page.route("**/api/data/me/intro", async (route) => {
      if (route.request().method() === "GET") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ intro_completed_at: null, session_count: 0, should_show: true }),
        });
      } else {
        await route.continue();
      }
    });

    await page.goto("/");
    const guide = page.getByTestId("first-run-guide");
    await expect(guide).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId("first-run-step-indicator")).toContainText("1/3");
    await page.getByTestId("first-run-next").click();
    await expect(page.getByTestId("first-run-step-indicator")).toContainText("2/3");
    await page.getByTestId("first-run-skip").click();
    await expect(guide).toBeHidden({ timeout: 5000 });
    await page.unroute("**/api/data/me/intro");

    // Xác nhận máy chủ đã lưu intro_completed_at
    const afterSkip = (await (await page.request.get("/api/data/me/intro")).json()) as {
      intro_completed_at: string | null;
    };
    expect(afterSkip.intro_completed_at).toBeTruthy();

    // 4. Mở lại được từ Cài đặt và hoàn tất đủ 3 bước
    await page.goto("/settings");
    const reopenBtn = page.locator('[data-testid="settings-reopen-guide"]:visible').first();
    await expect(reopenBtn).toBeVisible({ timeout: 10000 });
    await reopenBtn.click();
    await expect(guide).toBeVisible({ timeout: 5000 });
    await page.getByTestId("first-run-next").click();
    await page.getByTestId("first-run-next").click();
    await expect(page.getByTestId("first-run-step-indicator")).toContainText("3/3");
    await page.getByTestId("first-run-done").click();
    await expect(guide).toBeHidden({ timeout: 5000 });
    await expectNoOverflow(page);
  });
});

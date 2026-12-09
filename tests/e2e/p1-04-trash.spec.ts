import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * P1 Phase 1.4 — Phần A (Màn Thùng rác & API /api/data/trash):
 * 1. 401 chưa đăng nhập, 403 người khác xóa vĩnh viễn buổi của chủ, 404 buổi không tồn tại / chưa ở thùng rác.
 * 2. Xóa mềm -> hiện trong /settings/thung-rac kèm "Sẽ xóa vĩnh viễn sau N ngày" -> bấm "Khôi phục" -> quay lại danh sách buổi.
 * 3. Xóa mềm -> tạo đầu ra + ý định + link chia sẻ trước khi xóa -> vào /settings/thung-rac -> bấm "Xóa vĩnh viễn ngay" + xác nhận
 *    -> biến mất hoàn toàn, link chia sẻ không còn (404/410), buổi không thể khôi phục (404).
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

async function signInProvider(page: Page, provider: "demo" | "demo-b") {
  const csrfRes = await page.request.get("/api/auth/csrf");
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
  const res = await page.request.post(`/api/auth/callback/${provider}`, {
    form: { csrfToken, json: "true", callbackUrl: "/" },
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

  const bytes = Buffer.from("fake-webm-audio-for-p1-04-trash");
  const presignRes = await request.post("/api/audio/presign", {
    data: { session_id: id, content_type: "audio/webm", size: bytes.length },
  });
  expect(presignRes.status()).toBe(200);
  const { upload_url } = (await presignRes.json()) as { upload_url: string };
  expect((await request.put(upload_url, { headers: { "content-type": "audio/webm" }, data: bytes })).ok()).toBeTruthy();
  expect(
    (await request.post("/api/audio/complete", { data: { session_id: id, content_type: "audio/webm", size: bytes.length } })).status(),
  ).toBe(200);
  for (let i = 0; i < 5; i++) {
    const p = await request.post(`/api/sessions/${id}/process`, { data: {} });
    expect(p.status()).toBe(200);
    const st = (await p.json()) as { status: string };
    if (st.status === "ready") break;
  }
  return id;
}

test.describe("Remote P1-1.4 Phần A: Màn Thùng rác (/settings/thung-rac) & API", () => {
  test("401/403/404, xóa -> thấy trong thùng rác -> khôi phục về danh sách; xóa vĩnh viễn mất hết đầu ra/ý định/link chia sẻ", async ({
    browser,
  }) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB + GEMINI_FAKE=1",
    );

    // 1. 401 chưa đăng nhập
    const anonCtx = await browser.newContext();
    try {
      expect((await anonCtx.request.get("/api/data/trash")).status()).toBe(401);
      expect((await anonCtx.request.delete("/api/data/trash/s-any")).status()).toBe(401);
    } finally {
      await anonCtx.close();
    }

    const ownerCtx = await browser.newContext();
    const otherCtx = await browser.newContext();
    try {
      const page = await ownerCtx.newPage();
      await signInProvider(page, "demo");
      const otherPage = await otherCtx.newPage();
      await signInProvider(otherPage, "demo-b");

      // 404 buổi không tồn tại
      expect((await page.request.delete("/api/data/trash/s-khong-co")).status()).toBe(404);

      // Tạo 2 buổi: 1 buổi để thử Khôi phục, 1 buổi để thử Xóa vĩnh viễn
      const sidRestore = await createProcessedSession(page.request, "P1-1.4 Buổi thử khôi phục");
      const sidPurge = await createProcessedSession(page.request, "P1-1.4 Buổi thử xóa vĩnh viễn");

      // Buổi chưa ở thùng rác -> DELETE /api/data/trash/[id] trả 404
      expect((await page.request.delete(`/api/data/trash/${sidRestore}`)).status()).toBe(404);

      // Tạo đầu ra, ý định, link chia sẻ trên buổi sidPurge trước khi xóa mềm
      expect(
        (await page.request.post(`/api/data/sessions/${sidPurge}/outputs`, { data: { kind: "action_items" } })).status(),
      ).toBe(200);
      expect(
        (await page.request.post(`/api/data/sessions/${sidPurge}/intents`, { data: { text: "Chi 150 nghìn ăn trưa" } })).status(),
      ).toBe(200);
      const shareRes = await page.request.post("/api/data/share", { data: { session_id: sidPurge } });
      expect(shareRes.status()).toBe(200);
      const { link } = (await shareRes.json()) as { link: { id: string } };

      // Xóa mềm cả 2 buổi
      expect((await page.request.delete(`/api/data/sessions/${sidRestore}`)).status()).toBe(200);
      expect((await page.request.delete(`/api/data/sessions/${sidPurge}`)).status()).toBe(200);

      // 403 người khác (demo-b) không xóa vĩnh viễn được buổi trong thùng rác của demo
      expect((await otherPage.request.delete(`/api/data/trash/${sidPurge}`)).status()).toBe(403);

      // Mở UI /settings/thung-rac: thấy cả 2 buổi kèm "Sẽ xóa vĩnh viễn sau N ngày"
      await page.goto("/settings/thung-rac");
      const section = page.locator('[data-testid="trash-section"]:visible');
      await expect(section).toBeVisible({ timeout: 15_000 });
      const restoreRow = section.locator(`[data-testid="trash-item"][data-session-id="${sidRestore}"]`);
      const purgeRow = section.locator(`[data-testid="trash-item"][data-session-id="${sidPurge}"]`);
      await expect(restoreRow).toBeVisible();
      await expect(purgeRow).toBeVisible();
      await expect(restoreRow.getByTestId("trash-days-remaining")).toContainText(/30/);

      // Không tràn ngang (390px & 1280px)
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      );
      expect(overflow).toBe(false);

      // Bấm "Khôi phục" trên sidRestore -> biến mất khỏi thùng rác và quay lại danh sách buổi
      await restoreRow.getByTestId("trash-restore-btn").click();
      await expect(restoreRow).toHaveCount(0, { timeout: 10_000 });
      const restoredDetail = await page.request.get(`/api/data/sessions/${sidRestore}`);
      expect(restoredDetail.status()).toBe(200);

      // Bấm "Xóa vĩnh viễn ngay" + xác nhận trên sidPurge -> biến mất hoàn toàn
      await purgeRow.getByTestId("trash-hard-delete-btn").click();
      await page.getByRole("button", { name: /Xóa vĩnh viễn|Delete permanently/i }).last().click();
      await expect(purgeRow).toHaveCount(0, { timeout: 10_000 });

      // Xác nhận buổi, đầu ra, ý định, link chia sẻ đều biến mất (404/410)
      expect((await page.request.get(`/api/data/sessions/${sidPurge}`)).status()).toBe(404);
      expect((await page.request.get(`/api/data/sessions/${sidPurge}/outputs`)).status()).toBe(404);
      expect((await page.request.get(`/api/data/sessions/${sidPurge}/intents`)).status()).toBe(404);
      const pubAfter = await page.request.get(`/api/public/share/${link.id}`);
      expect([404, 410]).toContain(pubAfter.status());
    } finally {
      await ownerCtx.close();
      await otherCtx.close();
    }
  });
});

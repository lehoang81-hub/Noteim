import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * P1 Phase 1.3 — Phần A (Dọn thùng rác 30 ngày + chặn buổi trong thùng rác):
 * - A1/A4: Route cron /api/cron/audio-expiry kiểm CRON_SECRET (thiếu/sai -> 401; đúng -> 200 kèm trash stats).
 * - A2: /privacy nêu rõ buổi đã xóa giữ 30 ngày rồi xóa vĩnh viễn.
 * - A3: Buổi đã xóa mềm (trong thùng rác) trả 404 khi gọi tạo đầu ra (/outputs) hoặc tạo link chia sẻ (/share).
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

async function signInDemo(page: Page) {
  const csrfRes = await page.request.get("/api/auth/csrf");
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
  const res = await page.request.post("/api/auth/callback/demo", {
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

  const bytes = Buffer.from("fake-webm-audio-for-p1-03-trash");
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

test("P1-1.3 A2: Trang /privacy nêu rõ buổi đã xóa giữ 30 ngày rồi xóa vĩnh viễn", async ({ page }) => {
  await page.goto("/privacy");
  await expect(page.getByText(/30 ngày.*thùng rác|thùng rác.*30 ngày/i)).toBeVisible();
});

test.describe("Remote P1-1.3 Phần A: Cron CRON_SECRET & chặn buổi trong thùng rác (404)", () => {
  test("A1/A3/A4: Cron kiểm CRON_SECRET; buổi trong thùng rác trả 404 cho outputs và share", async ({
    browser,
  }) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB",
    );

    const ctx = await browser.newContext();
    try {
      const page = await ctx.newPage();

      // 1. Cron kiểm CRON_SECRET khi biến môi trường được đặt trong test runner
      const cronSecret = process.env.E2E_CRON_SECRET;
      if (cronSecret) {
        const noAuth = await page.request.get("/api/cron/audio-expiry");
        expect(noAuth.status()).toBe(401);
        const badAuth = await page.request.get("/api/cron/audio-expiry", {
          headers: { authorization: "Bearer wrong-secret" },
        });
        expect(badAuth.status()).toBe(401);
        const okAuth = await page.request.get("/api/cron/audio-expiry", {
          headers: { authorization: `Bearer ${cronSecret}` },
        });
        expect(okAuth.status()).toBe(200);
        const cronJson = (await okAuth.json()) as {
          trash?: { purged: number; r2Failed: number; checked: number; retentionDays: number };
        };
        expect(cronJson.trash).toBeTruthy();
        expect(cronJson.trash?.retentionDays).toBe(30);
      }

      // 2. Buổi đã xóa mềm (trong thùng rác) -> 404 khi gọi tạo outputs hoặc tạo share link
      await signInDemo(page);
      const sid = await createProcessedSession(page.request, "P1-1.3 Buổi kiểm thùng rác 404");

      // Xóa mềm buổi
      const delRes = await page.request.delete(`/api/data/sessions/${sid}`);
      expect(delRes.status()).toBe(200);

      // Tạo output trên buổi trong thùng rác -> 404
      const outRes = await page.request.post(`/api/data/sessions/${sid}/outputs`, {
        data: { kind: "action_items" },
      });
      expect(outRes.status()).toBe(404);

      // Tạo link chia sẻ trên buổi trong thùng rác -> 404
      const shareRes = await page.request.post("/api/data/share", {
        data: { session_id: sid },
      });
      expect(shareRes.status()).toBe(404);

      // Khôi phục buổi (Undo delete) vẫn hoạt động bình thường
      const restoreRes = await page.request.post(`/api/data/sessions/${sid}/actions`, {
        data: { type: "restore" },
      });
      expect(restoreRes.status()).toBe(200);
    } finally {
      await ctx.close();
    }
  });
});

import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { onboard } from "./helpers";

type Mode = {
  dataSource: string;
  databaseConfigured: boolean;
  authFake: boolean;
  r2: boolean;
  sonioxFake: boolean;
  geminiFake: boolean;
};

let mode: Mode;

test.beforeAll(async ({ request }) => {
  const res = await request.get("/api/data/mode");
  mode = (await res.json()) as Mode;
});

function canRunRemote(): boolean {
  return (
    mode.dataSource === "remote" &&
    mode.databaseConfigured &&
    mode.authFake &&
    mode.r2 &&
    mode.sonioxFake &&
    mode.geminiFake
  );
}

async function signInDemo(page: Page) {
  await onboard(page);
  const csrfRes = await page.request.get("/api/auth/csrf");
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
  const res = await page.request.post("/api/auth/callback/demo", {
    form: { csrfToken, json: "true", callbackUrl: "/" },
  });
  expect(res.ok()).toBeTruthy();
  await page.request.post("/api/data/terms/accept", { data: { locale: "vi" } });
  await page.request.patch("/api/data/me", { data: { onboarded_at: new Date().toISOString() } });
}

async function createProcessedSession(request: APIRequestContext, title: string): Promise<string> {
  const createRes = await request.post("/api/data/sessions", {
    data: {
      kind: "recording",
      draft: {
        title,
        template_id: "tpl-realestate",
        primary_language: "vi",
        duration_sec: 40,
        notes: [{ id: "n-secret", timestamp_sec: 5, text: "Ghi chú riêng tư tuyệt mật" }],
        bookmarks: [],
        photos: [],
        levels: [0.2, 0.5, 0.4, 0.3],
      },
    },
  });
  expect(createRes.status()).toBe(200);
  const { id } = (await createRes.json()) as { id: string };

  const bytes = Buffer.from("fake-audio-for-p0-03a");
  const presign = await request.post("/api/audio/presign", {
    data: { session_id: id, content_type: "audio/webm", size: bytes.length },
  });
  expect(presign.status()).toBe(200);
  const { upload_url } = (await presign.json()) as { upload_url: string };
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


test.describe("Remote P0-0.3a (vá lỗi sau kiểm): dedupe & giới hạn song song", () => {
  test("Đặt mật khẩu ngay sau khi tạo link không mật khẩu phải ra link MỚI có mật khẩu; thử mật khẩu song song vẫn bị chặn", async ({ page }) => {
    test.skip(!canRunRemote(), "Cần chế độ remote + fake");
    await signInDemo(page);
    const sid = await createProcessedSession(page.request, "P0-03a vá lỗi");
    try {
      const a = await page.request.post("/api/data/share", { data: { session_id: sid } });
      const { link: open } = (await a.json()) as { link: { id: string; has_password: boolean } };
      expect(open.has_password).toBe(false);

      const b = await page.request.post("/api/data/share", { data: { session_id: sid, password: "matkhau-dung-1" } });
      const { link: locked } = (await b.json()) as { link: { id: string; has_password: boolean } };
      expect(locked.has_password).toBe(true);
      expect(locked.id).not.toBe(open.id);

      // Link cũ không mật khẩu đã bị thu hồi khi phát link mới
      expect((await page.request.get(`/api/public/share/${open.id}`)).status()).toBe(410);

      // 12 lần sai bắn song song: không được lọt quá giới hạn 5 → phải có 429
      const results = await Promise.all(
        Array.from({ length: 12 }, () =>
          page.request.post(`/api/public/share/${locked.id}`, { data: { password: "sai-mat-khau" } }),
        ),
      );
      const codes = results.map((r) => r.status());
      expect(codes.filter((c) => c === 429).length).toBeGreaterThan(0);
      // Sau khi bị chặn, ngay cả mật khẩu đúng cũng bị 429
      const afterBlock = await page.request.post(`/api/public/share/${locked.id}`, { data: { password: "matkhau-dung-1" } });
      expect(afterBlock.status()).toBe(429);
    } finally {
      await page.request.delete(`/api/data/sessions/${sid}`).catch(() => undefined);
    }
  });
});

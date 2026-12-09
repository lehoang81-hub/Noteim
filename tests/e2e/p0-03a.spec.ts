import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { onboard } from "./helpers";

/*
 * P0 Phase 0.3a — Chia sẻ bằng liên kết thật (P0-06):
 * 1. Metadata công khai /p/[shareId]: robots noindex/nofollow, OG trung tính
 *    không bao giờ chứa tiêu đề buổi ghi.
 * 2. Tạo link (mặc định âm thanh tắt: scope = "summary", ID ngẫu nhiên crypto),
 *    chống bấm đúp 30 giây (dedupe trả về cùng ID).
 * 3. DTO công khai danh sách trắng chặt: chỉ trả các trường được phép; tuyệt đối
 *    không lộ user_id, owner_user_id, email, audio_path, audio_url, transcript,
 *    notes, photos, bookmarks, gap_check, password_hash; speaker.contact_id = null.
 * 4. Người lạ (context ẩn danh, không đăng nhập) mở /p/[shareId] xem được tóm tắt,
 *    không hiện trình phát âm thanh khi scope = "summary", và lượt xem tăng.
 * 5. Thu hồi link → 410 revoked; link hết hạn → 410 expired.
 * 6. Mật khẩu (scrypt): thiếu mật khẩu → 401 needs_password; sai 5 lần → bị chặn
 *    429 rate_limited (lưu DB share_rate_limits); đúng mật khẩu → 200.
 * 7. Tài khoản đăng nhập ở beta remote ẩn nút chưa nối (Gửi biên bản qua email).
 */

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

const ALLOWED_DTO_KEYS = new Set([
  "title",
  "executive_summary",
  "topics",
  "duration_sec",
  "created_at",
  "speakers",
  "sharer_name",
  "scope",
  "lang",
  "languages",
]);

const FORBIDDEN_LEAK_KEYS = [
  "user_id",
  "owner_user_id",
  "email",
  "audio_path",
  "audio_url",
  "transcript",
  "notes",
  "photos",
  "bookmarks",
  "gap_check",
  "password_hash",
  "password",
];

test("Trang /p/[shareId] có thẻ robots noindex, nofollow và OG trung tính", async ({ request }) => {
  const htmlRes = await request.get("/p/non-existent-share-id-check");
  expect(htmlRes.status()).toBe(200);
  const html = await htmlRes.text();
  expect(html).toMatch(/name="robots"\s+content="noindex,\s*nofollow"/i);
  expect(html).toMatch(/property="og:title"\s+content="Ghi chú được chia sẻ \| Noteim"/i);
});

test.describe("Remote P0-0.3a: chia sẻ bằng liên kết thật", () => {
  test("Tạo link (âm thanh tắt mặc định, dedupe 30s), DTO danh sách trắng, người lạ xem được, thu hồi/hết hạn → 410, sai mật khẩu bị chặn 429", async ({
    page,
    browser,
  }) => {
    test.skip(!canRunRemote(), "Cần chế độ remote + DB + AUTH_FAKE + R2_FAKE + SONIOX_FAKE + GEMINI_FAKE");
    await signInDemo(page);

    const createdSessions: string[] = [];
    try {
      const secretTitle = "P0-03a Hợp đồng bí mật 99 tỷ";
      const sid = await createProcessedSession(page.request, secretTitle);
      createdSessions.push(sid);

      // 1. Tạo link mặc định (không truyền scope → âm thanh tắt mặc định: "summary")
      const create1 = await page.request.post("/api/data/share", {
        data: { session_id: sid },
      });
      expect(create1.status()).toBe(200);
      const { link: link1 } = (await create1.json()) as {
        link: { id: string; scope: string; has_password: boolean; view_count: number };
      };
      expect(link1.id.length).toBeGreaterThanOrEqual(16);
      expect(link1.scope).toBe("summary");
      expect(link1.has_password).toBe(false);

      // 2. Chống bấm đúp 30s: gọi tạo lại ngay với cùng tham số → trả về cùng ID
      const create2 = await page.request.post("/api/data/share", {
        data: { session_id: sid },
      });
      expect(create2.status()).toBe(200);
      const { link: link2 } = (await create2.json()) as { link: { id: string } };
      expect(link2.id).toBe(link1.id);

      // 3. Kiểm tra OG trung tính ngay cả khi link hợp lệ (không lộ tiêu đề buổi ghi trong HTML SSR)
      const ssrHtml = await (await page.request.get(`/p/${link1.id}`)).text();
      expect(ssrHtml).not.toContain(secretTitle);
      expect(ssrHtml).toMatch(/property="og:title"\s+content="Ghi chú được chia sẻ \| Noteim"/i);

      // 4. API công khai GET trả 200 với DTO danh sách trắng chặt
      const pubRes = await page.request.get(`/api/public/share/${link1.id}`);
      expect(pubRes.status()).toBe(200);
      const { view } = (await pubRes.json()) as { view: Record<string, unknown> };
      for (const k of Object.keys(view)) {
        expect(ALLOWED_DTO_KEYS.has(k), `Trường ngoài danh sách trắng bị lộ: ${k}`).toBe(true);
      }
      const rawJson = JSON.stringify(view);
      for (const forbidden of FORBIDDEN_LEAK_KEYS) {
        expect(Object.prototype.hasOwnProperty.call(view, forbidden)).toBe(false);
      }
      expect(rawJson).not.toContain("Ghi chú riêng tư tuyệt mật");
      expect(view.scope).toBe("summary");
      const speakers = view.speakers as Array<{ contact_id: string | null }>;
      for (const sp of speakers) {
        expect(sp.contact_id).toBeNull();
      }

      // 5. Người lạ (context ẩn danh, không có cookie đăng nhập) mở /p/[shareId]
      // Theo P1.0 #3, mặc định ẩn tiêu đề thật (chỉ hiện "Ghi chú được chia sẻ")
      expect(rawJson).not.toContain(secretTitle);
      const anonContext = await browser.newContext();
      try {
        const anonPage = await anonContext.newPage();
        await anonPage.goto(`/p/${link1.id}`);
        await expect(
          anonPage.getByRole("heading", { name: /^(Ghi chú được chia sẻ|Shared note|공유된 노트)$/ })
        ).toBeVisible({ timeout: 10_000 });
        // Âm thanh tắt mặc định → không có nút Phát / trình phát âm thanh
        await expect(anonPage.getByRole("button", { name: /^(Phát|Play)$/i })).toHaveCount(0);
      } finally {
        await anonContext.close();
      }

      // Kiểm lượt xem đã tăng >= 1
      const afterView = await page.request.get(`/api/data/share?session_id=${encodeURIComponent(sid)}`);
      const { link: viewedLink } = (await afterView.json()) as { link: { view_count: number } | null };
      expect(viewedLink?.view_count ?? 0).toBeGreaterThanOrEqual(1);

      // 6. Thu hồi link → API công khai trả 410 { error: "revoked" }
      const revRes = await page.request.delete(`/api/data/share/${encodeURIComponent(link1.id)}`);
      expect(revRes.status()).toBe(200);
      const afterRevoke = await page.request.get(`/api/public/share/${link1.id}`);
      expect(afterRevoke.status()).toBe(410);
      expect(await afterRevoke.json()).toMatchObject({ error: "revoked" });

      // 7. Link hết hạn → API công khai trả 410 { error: "expired" }
      const pastIso = new Date(Date.now() - 60_000).toISOString();
      const expCreate = await page.request.post("/api/data/share", {
        data: { session_id: sid, expires_at: pastIso },
      });
      expect(expCreate.status()).toBe(200);
      const { link: expLink } = (await expCreate.json()) as { link: { id: string } };
      const expRes = await page.request.get(`/api/public/share/${expLink.id}`);
      expect(expRes.status()).toBe(410);
      expect(await expRes.json()).toMatchObject({ error: "expired" });

      // 8. Link có mật khẩu: thiếu → 401; sai 5 lần → bị chặn 429 rate_limited
      const pwCreate = await page.request.post("/api/data/share", {
        data: { session_id: sid, password: "mat-khau-dung-2026" },
      });
      expect(pwCreate.status()).toBe(200);
      const { link: pwLink } = (await pwCreate.json()) as { link: { id: string; has_password: boolean } };
      expect(pwLink.has_password).toBe(true);

      // Thiếu mật khẩu → 401 needs_password
      const noPw = await page.request.post(`/api/public/share/${pwLink.id}`, { data: {} });
      expect(noPw.status()).toBe(401);
      expect(await noPw.json()).toMatchObject({ error: "needs_password" });

      // Nhập đúng mật khẩu từ IP A → 200
      const okPw = await page.request.post(`/api/public/share/${pwLink.id}`, {
        headers: { "x-forwarded-for": "198.51.100.10" },
        data: { password: "mat-khau-dung-2026" },
      });
      expect(okPw.status()).toBe(200);

      // Nhập sai 5 lần từ IP B → lần 5 trả 429 rate_limited, lần 6 vẫn 429 dù nhập đúng mật khẩu
      for (let i = 1; i <= 4; i++) {
        const wrong = await page.request.post(`/api/public/share/${pwLink.id}`, {
          headers: { "x-forwarded-for": "198.51.100.20" },
          data: { password: `sai-${i}` },
        });
        expect(wrong.status()).toBe(401);
      }
      const fifthWrong = await page.request.post(`/api/public/share/${pwLink.id}`, {
        headers: { "x-forwarded-for": "198.51.100.20" },
        data: { password: "sai-5" },
      });
      expect(fifthWrong.status()).toBe(429);
      expect(await fifthWrong.json()).toMatchObject({ error: "rate_limited" });

      // Dù nhập đúng mật khẩu ngay sau đó từ IP B vẫn bị chặn 429
      const blockedEvenRight = await page.request.post(`/api/public/share/${pwLink.id}`, {
        headers: { "x-forwarded-for": "198.51.100.20" },
        data: { password: "mat-khau-dung-2026" },
      });
      expect(blockedEvenRight.status()).toBe(429);

      // 9. Tài khoản đã đăng nhập ở beta remote ẩn nút chưa nối ("Gửi biên bản")
      await page.goto(`/s/${sid}`);
      await expect(page.getByRole("heading", { name: secretTitle })).toBeVisible({ timeout: 10_000 });
      await expect(page.getByRole("button", { name: /Gửi biên bản|Send minutes/i })).toHaveCount(0);
    } finally {
      for (const id of createdSessions) {
        await page.request.delete(`/api/data/sessions/${id}`).catch(() => {});
      }
    }
  });
});

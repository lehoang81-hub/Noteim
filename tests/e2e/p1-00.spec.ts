import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { onboard } from "./helpers";

/*
 * P1 Phase 1.0 — Vá nợ P0 + Xuất/Xóa tài khoản (M1) + Theo dõi chi phí AI & cảnh báo /admin (M7):
 * 1. Hạn mức tháng tính theo processing_started_at (xác minh đầy đủ chéo tháng trong db:test + kiểm luồng xử lý thật qua HTTP).
 * 2. API trả 403 TERMS_REQUIRED khi chưa đồng ý điều khoản; miễn /api/terms, /api/data/me, đăng xuất, /api/public/*.
 * 3. Trang chia sẻ công khai mặc định ẩn tiêu đề & tên người nói; bật show_title/show_speakers mới hiện.
 * 4. Mật khẩu chia sẻ tối thiểu 8 ký tự (API 400 password_too_short).
 * 5. Vỏ app offline (/offline + /sw.js pre-cache noteim-shell-*, vẫn KHÔNG cache /api/*, /p/*, /login, /join/*).
 * 6. Hướng dẫn cài iPhone (390px iOS Safari UA, không tràn ngang, đóng được).
 * 7. M1: Xuất dữ liệu JSON (Content-Disposition attachment, Cache-Control no-store) & Tự xóa tài khoản (xóa file R2 + DB + audit_log).
 * 8. M7: /admin + GET /api/admin/metrics trả 401/403/200, chi phí AI theo ngày, số lỗi & cảnh báo vượt ngưỡng thấp (< $5).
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

async function signInProvider(
  page: Page,
  provider: "demo" | "demo-b" | "demo-new" | "demo-uninvited",
) {
  const csrfRes = await page.request.get("/api/auth/csrf");
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
  const res = await page.request.post(`/api/auth/callback/${provider}`, {
    form: { csrfToken, json: "true", callbackUrl: "/" },
    maxRedirects: 0,
  });
  expect([200, 302]).toContain(res.status());
}

async function createSessionWithFakeAudio(
  request: APIRequestContext,
  title: string,
  durationSec = 120,
  processToReady = true,
): Promise<{ id: string; key: string }> {
  const createRes = await request.post("/api/data/sessions", {
    data: {
      kind: "recording",
      draft: {
        title,
        duration_sec: durationSec,
        template_id: "tpl-realestate",
        primary_language: "vi",
        notes: [],
        bookmarks: [],
        photos: [],
        levels: [0.2, 0.5, 0.4, 0.3],
      },
    },
  });
  expect(createRes.status()).toBe(200);
  const { id } = (await createRes.json()) as { id: string };

  const bytes = Buffer.from("fake-webm-audio-payload-for-p1-00");
  const presignRes = await request.post("/api/audio/presign", {
    data: { session_id: id, content_type: "audio/webm", size: bytes.length },
  });
  expect(presignRes.status()).toBe(200);
  const { upload_url, key } = (await presignRes.json()) as { upload_url: string; key: string };

  const putRes = await request.put(upload_url, {
    headers: { "content-type": "audio/webm" },
    data: bytes,
  });
  expect(putRes.ok()).toBeTruthy();

  const completeRes = await request.post("/api/audio/complete", {
    data: { session_id: id, content_type: "audio/webm", size: bytes.length },
  });
  expect(completeRes.status()).toBe(200);

  if (processToReady) {
    for (let i = 0; i < 5; i++) {
      const p = await request.post(`/api/sessions/${id}/process`, { data: {} });
      expect(p.status()).toBe(200);
      const st = (await p.json()) as { status: string };
      if (st.status === "ready") break;
    }
  }
  return { id, key };
}

test("P1-1.0 #5 & #6: Vỏ app offline (/offline + /sw.js) và hướng dẫn cài iPhone", async ({
  page,
  browser,
}) => {
  const offRes = await page.goto("/offline");
  expect(offRes?.status()).toBe(200);
  await expect(page.getByTestId("offline-shell")).toBeVisible({ timeout: 10_000 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  const swRes = await page.request.get("/sw.js");
  expect(swRes.status()).toBe(200);
  const swText = await swRes.text();
  expect(swText).toContain("noteim-shell-");
  expect(swText).toContain('"/offline"');
  expect(swText).toContain('credentials: "omit"');
  expect(swText).toContain('pathname.startsWith("/api/")');
  expect(swText).toContain('pathname.startsWith("/p/")');
  expect(swText).toContain('pathname.startsWith("/login")');
  expect(swText).toContain('pathname.startsWith("/join/")');
  expect(swText).toContain("set-cookie");
  expect(swText).toContain("no-store");

  const iosCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  });
  try {
    const iosPage = await iosCtx.newPage();
    await onboard(iosPage);
    await iosPage.goto("/");
    const banner = iosPage.getByTestId("pwa-ios-install-banner");
    await expect(banner).toBeVisible({ timeout: 10_000 });
    await expect(banner).toContainText(/Chia sẻ|Share|공유/i);
    await expect(banner).toContainText(/Màn hình chính|Home Screen|홈 화면/i);
    const iosOverflow = await iosPage.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(iosOverflow).toBeLessThanOrEqual(1);
    await banner.getByRole("button").click();
    await expect(banner).toHaveCount(0);
  } finally {
    await iosCtx.close();
  }
});

test.describe("Remote P1-1.0: 403 TERMS_REQUIRED, chia sẻ ẩn danh + mật khẩu 8 ký tự, M1 xuất/xóa & M7 /admin", () => {
  test("401 chưa đăng nhập, 403 TERMS_REQUIRED trước khi đồng ý, /api/terms mở khóa, và M1 xuất JSON + xóa tài khoản (R2 + DB)", async ({
    browser,
  }) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB",
    );

    const ctx = await browser.newContext();
    try {
      const page = await ctx.newPage();

      // 1. Chưa đăng nhập → 401 cho các route mới
      expect((await page.request.get("/api/terms")).status()).toBe(401);
      expect((await page.request.post("/api/terms", { data: { locale: "vi" } })).status()).toBe(401);
      expect((await page.request.get("/api/data/export")).status()).toBe(401);
      expect((await page.request.delete("/api/data/me")).status()).toBe(401);
      expect((await page.request.get("/api/admin/metrics")).status()).toBe(401);

      // 2. Đăng nhập tài khoản mới demo-new (chưa đồng ý điều khoản)
      await signInProvider(page, "demo-new");

      // Các route miễn trừ vẫn trả 200
      const termsGet = await page.request.get("/api/terms");
      expect(termsGet.status()).toBe(200);
      expect(await termsGet.json()).toMatchObject({ terms: { accepted: false } });

      const meGet = await page.request.get("/api/data/me");
      expect(meGet.status()).toBe(200);
      expect(await meGet.json()).toMatchObject({ terms: { accepted: false } });

      // Các route dữ liệu trả 403 TERMS_REQUIRED
      const blockedSessions = await page.request.get("/api/data/sessions");
      expect(blockedSessions.status()).toBe(403);
      expect(await blockedSessions.json()).toMatchObject({ error: "TERMS_REQUIRED" });

      const blockedExport = await page.request.get("/api/data/export");
      expect(blockedExport.status()).toBe(403);
      expect(await blockedExport.json()).toMatchObject({ error: "TERMS_REQUIRED" });

      // 3. Đồng ý điều khoản qua POST /api/terms → mở khóa ngay lập tức
      const acceptRes = await page.request.post("/api/terms", { data: { locale: "vi" } });
      expect(acceptRes.status()).toBe(200);
      expect(await acceptRes.json()).toMatchObject({ ok: true });

      const unlockedSessions = await page.request.get("/api/data/sessions");
      expect(unlockedSessions.status()).toBe(200);

      // 4. Tạo 1 buổi có file âm thanh R2 giả cho demo-new để kiểm M1 Export + Delete
      const { id: createdId, key: audioKey } = await createSessionWithFakeAudio(
        page.request,
        "Buổi thử M1 xuất và xóa",
        120,
        false,
      );

      // 5. M1 Export JSON: có Content-Disposition attachment, Cache-Control no-store, chứa buổi vừa tạo
      const exportRes = await page.request.get("/api/data/export");
      expect(exportRes.status()).toBe(200);
      expect(exportRes.headers()["content-disposition"]).toContain("attachment");
      expect(exportRes.headers()["cache-control"]).toContain("no-store");
      const exported = (await exportRes.json()) as {
        user: { email: string };
        sessions: Array<{ session: { id: string; title: string } }>;
        folders: unknown[];
      };
      expect(exported.user.email).toBe("demo-new@noteim.app");
      expect(exported.sessions.some((s) => s.session.id === createdId)).toBe(true);
      expect(Array.isArray(exported.folders)).toBe(true);

      // 6. M1 Tự xóa tài khoản: xóa file R2 + xóa user & sessions
      const delRes = await page.request.delete("/api/data/me");
      expect(delRes.status()).toBe(200);
      const delJson = (await delRes.json()) as { ok: boolean; deleted_audio_objects: number };
      expect(delJson.ok).toBe(true);
      expect(delJson.deleted_audio_objects).toBeGreaterThanOrEqual(1);

      // File R2 giả đã bị xóa (GET trả 404)
      const afterDelAudio = await page.request.get(`/api/audio/fake/${audioKey}`);
      expect(afterDelAudio.status()).toBe(404);
    } finally {
      await ctx.close();
    }
  });

  test("#3 & #4: Chia sẻ mặc định ẩn tiêu đề & tên người nói, bật tùy chọn mới hiện, mật khẩu tối thiểu 8 ký tự, 404", async ({
    browser,
  }) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB",
    );

    const ctx = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await signInProvider(page, "demo");
      await page.request.post("/api/terms", { data: { locale: "vi" } });
      await page.request.patch("/api/data/me", { data: { onboarded_at: new Date().toISOString() } });

      const secretTitle = "Hợp đồng nội bộ Công ty ABC 2026";
      const { id: sid } = await createSessionWithFakeAudio(page.request, secretTitle, 180, true);

      // Tạo liên hệ thật rồi gán tên cho SPK_01 qua API nameSpeaker
      const contactRes = await page.request.post("/api/data/contacts", {
        data: { name: "Nguyễn Văn Mật" },
      });
      expect(contactRes.status()).toBe(200);
      const { contact } = (await contactRes.json()) as { contact: { id: string } };
      const nameRes = await page.request.post(`/api/data/sessions/${sid}/actions`, {
        data: { type: "nameSpeaker", speakerId: "SPK_01", contactId: contact.id },
      });
      expect(nameRes.status()).toBe(200);

      // 1. Mật khẩu 7 ký tự → 400 password_too_short
      const shortPwRes = await page.request.post("/api/data/share", {
        data: { session_id: sid, password: "1234567" },
      });
      expect(shortPwRes.status()).toBe(400);
      expect(await shortPwRes.json()).toMatchObject({ error: "password_too_short" });

      // 2. Tạo link mặc định → show_title=false, show_speakers=false, ẩn tiêu đề & tên người nói
      const defRes = await page.request.post("/api/data/share", {
        data: { session_id: sid },
      });
      expect(defRes.status()).toBe(200);
      const { link: defLink } = (await defRes.json()) as {
        link: { id: string; show_title: boolean; show_speakers: boolean };
      };
      expect(defLink.show_title).toBe(false);
      expect(defLink.show_speakers).toBe(false);

      const pubDefRes = await page.request.get(`/api/public/share/${defLink.id}`);
      expect(pubDefRes.status()).toBe(200);
      const { view: defView } = (await pubDefRes.json()) as {
        view: { title: string; speakers: Array<{ display_name: string | null }> };
      };
      expect(defView.title).not.toContain(secretTitle);
      expect(JSON.stringify(defView)).not.toContain("Nguyễn Văn Mật");
      expect(JSON.stringify(defView)).not.toContain("Trần Thị Kín");
      for (const sp of defView.speakers) {
        expect(sp.display_name).toBeNull();
      }

      // Thu hồi link mặc định, tạo link bật show_title & show_speakers + mật khẩu 8 ký tự
      await page.request.delete(`/api/data/share/${defLink.id}`);

      const optInRes = await page.request.post("/api/data/share", {
        data: {
          session_id: sid,
          password: "matkhau8",
          show_title: true,
          show_speakers: true,
        },
      });
      expect(optInRes.status()).toBe(200);
      const { link: optInLink } = (await optInRes.json()) as {
        link: { id: string; show_title: boolean; show_speakers: boolean; has_password: boolean };
      };
      expect(optInLink.show_title).toBe(true);
      expect(optInLink.show_speakers).toBe(true);
      expect(optInLink.has_password).toBe(true);

      const unlockRes = await page.request.post(`/api/public/share/${optInLink.id}`, {
        data: { password: "matkhau8" },
      });
      expect(unlockRes.status()).toBe(200);
      const { view: optInView } = (await unlockRes.json()) as {
        view: { title: string; speakers: Array<{ display_name: string | null }> };
      };
      expect(optInView.title).toBe(secretTitle);
      expect(optInView.speakers.map((s) => s.display_name)).toContain("Nguyễn Văn Mật");

      // 3. 404 cho share ID không tồn tại
      expect((await page.request.get("/api/public/share/khong-ton-tai-404")).status()).toBe(404);
      expect((await page.request.delete("/api/data/share/khong-ton-tai-404")).status()).toBe(404);

      await page.request.delete(`/api/data/sessions/${sid}`);
    } finally {
      await ctx.close();
    }
  });

  test("#9 (M7): /admin hiện chi phí AI theo ngày, số lỗi và cảnh báo khi vượt ngưỡng (403 người thường, 200 admin)", async ({
    browser,
  }) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB",
    );

    // 1. Người thường (demo) bị chặn 403
    const userCtx = await browser.newContext();
    try {
      const userPage = await userCtx.newPage();
      await signInProvider(userPage, "demo");
      await userPage.request.post("/api/terms", { data: { locale: "vi" } });
      const res = await userPage.request.get("/api/admin/metrics");
      expect(res.status()).toBe(403);
    } finally {
      await userCtx.close();
    }

    // 2. Admin (demo-b): tạo 10 lỗi qua POST /api/errors để kích hoạt cảnh báo daily_errors (>= 10 mặc định)
    const adminCtx = await browser.newContext();
    try {
      const adminPage = await adminCtx.newPage();
      await signInProvider(adminPage, "demo-b");
      await adminPage.request.post("/api/terms", { data: { locale: "vi" } });
      await adminPage.request.patch("/api/data/me", { data: { onboarded_at: new Date().toISOString() } });

      for (let i = 0; i < 10; i++) {
        const errRes = await adminPage.request.post("/api/errors", {
          data: { code: "E2E_P1_THRESHOLD", message: `Lỗi thử ngưỡng #${i + 1}`, route: "/s/test" },
        });
        expect(errRes.status()).toBe(200);
      }

      const metRes = await adminPage.request.get("/api/admin/metrics");
      expect(metRes.status()).toBe(200);
      const met = (await metRes.json()) as {
        thresholds: { daily_cost_warn_usd: number; monthly_cost_warn_usd: number; daily_error_warn_count: number };
        today: { estimated_cost_usd: number; soniox_minutes: number; error_count: number };
        alerts: Array<{ kind: string }>;
        days: unknown[];
      };
      // Ngưỡng mặc định thấp so với trần tổng 5 USD
      expect(met.thresholds.daily_cost_warn_usd).toBeLessThanOrEqual(1);
      expect(met.thresholds.monthly_cost_warn_usd).toBeLessThan(5);
      expect(met.days.length).toBe(14);
      // Phiên Soniox ở test trước đã ghi nhận phút âm thanh & ước tính USD vào ai_usage_events
      expect(met.today.soniox_minutes).toBeGreaterThan(0);
      expect(met.today.estimated_cost_usd).toBeGreaterThan(0);
      expect(met.today.error_count).toBeGreaterThanOrEqual(10);
      expect(met.alerts.some((a) => a.kind === "daily_errors")).toBe(true);

      await adminPage.goto("/admin");
      await expect(adminPage.getByTestId("admin-costs-panel")).toBeVisible({ timeout: 10_000 });
      await expect(adminPage.getByTestId("admin-alerts")).toBeVisible({ timeout: 10_000 });
      const overflow = await adminPage.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(1);
    } finally {
      await adminCtx.close();
    }
  });
});

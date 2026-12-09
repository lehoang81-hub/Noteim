import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * P1 Phase 1.1 — Geo-Voice Note (phone 390px + desktop 1280px):
 * 1. /privacy có mục giải thích vị trí là dữ liệu nhạy cảm, tùy chọn, mặc định tắt.
 * 2. Công tắc "Đóng dấu vị trí khi ghi âm" mặc định TẮT; bật/tắt qua PATCH /api/data/me (ghi audit_log).
 * 3. Khi TẮT: mở /record và bắt đầu ghi → KHÔNG gọi navigator.geolocation.getCurrentPosition.
 * 4. Khi BẬT + cấp quyền (mock geolocation Playwright): bắt đầu ghi → lấy tọa độ 1 lần, không chặn ghi;
 *    chi tiết buổi hiện tọa độ làm tròn 5 chữ số + link "Mở bản đồ" bên ngoài (rel="noopener noreferrer")
 *    + nút "Xóa vị trí" xóa sạch cả 5 cột.
 * 5. Khi BẬT + từ chối quyền: vẫn ghi bình thường, không tọa độ, không hiện thông báo lỗi dọa người dùng.
 * 6. Validate Zod (lat/lng/accuracy/captured_at/label), 401/403/404 cho /api/data/sessions/[id]/geo,
 *    DTO chia sẻ công khai KHÔNG lộ tọa độ/nhãn vị trí, export JSON của chính chủ CÓ vị trí.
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

async function createGeoSession(
  request: APIRequestContext,
  title: string,
  geo?: {
    geo_lat: number;
    geo_lng: number;
    geo_accuracy_m?: number | null;
    geo_captured_at?: string | null;
    geo_label?: string | null;
  },
): Promise<string> {
  const createRes = await request.post("/api/data/sessions", {
    data: {
      kind: "recording",
      draft: {
        title,
        duration_sec: 90,
        template_id: "tpl-realestate",
        primary_language: "vi",
        notes: [],
        bookmarks: [],
        photos: [],
        levels: [0.2, 0.4, 0.5, 0.3],
        ...(geo ?? {}),
      },
    },
  });
  expect(createRes.status()).toBe(200);
  const { id } = (await createRes.json()) as { id: string };

  const bytes = Buffer.from("fake-webm-audio-for-p1-01-geo");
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

test("P1-1.1: Trang /privacy có mục giải thích dữ liệu vị trí (tùy chọn, mặc định tắt)", async ({ page }) => {
  await page.goto("/privacy");
  await expect(page.getByTestId("legal-draft-banner")).toBeVisible({ timeout: 10_000 });
  await expect(page.locator("main")).toContainText(/vị trí|location|위치/i);
  await expect(page.locator("main")).toContainText(/mặc định tắt|off by default|기본 꺼짐/i);
});

test.describe("Remote P1-1.1: Geo-Voice Note end-to-end (geolocation mock, privacy, API validation & 401/403/404)", () => {
  test("401/403/404 cho /api/data/sessions/[id]/geo, validate Zod, chia sẻ không lộ tọa độ, export chính chủ có tọa độ, xóa vị trí qua UI", async ({
    browser,
  }) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB",
    );

    // 1. Chưa đăng nhập → 401
    const anonCtx = await browser.newContext();
    try {
      const anonPage = await anonCtx.newPage();
      expect((await anonPage.request.delete("/api/data/sessions/s-any/geo")).status()).toBe(401);
      expect((await anonPage.request.patch("/api/data/sessions/s-any/geo", { data: { geo_lat: 10, geo_lng: 106 } })).status()).toBe(401);
    } finally {
      await anonCtx.close();
    }

    const ownerCtx = await browser.newContext();
    const otherCtx = await browser.newContext();
    try {
      const page = await ownerCtx.newPage();
      await signInProvider(page, "demo");

      // Mặc định geo_tagging_enabled phải TẮT (false)
      const meInit = (await (await page.request.get("/api/data/me")).json()) as {
        user: { geo_tagging_enabled?: boolean };
      };
      expect(meInit.user.geo_tagging_enabled).toBe(false);

      // Bật rồi tắt công tắc qua PATCH /api/data/me (ghi audit_log)
      const onRes = await page.request.patch("/api/data/me", { data: { geo_tagging_enabled: true } });
      expect(onRes.status()).toBe(200);
      expect(((await onRes.json()) as { user: { geo_tagging_enabled: boolean } }).user.geo_tagging_enabled).toBe(true);

      const offRes = await page.request.patch("/api/data/me", { data: { geo_tagging_enabled: false } });
      expect(offRes.status()).toBe(200);
      expect(((await offRes.json()) as { user: { geo_tagging_enabled: boolean } }).user.geo_tagging_enabled).toBe(false);

      // Tạo buổi kèm tọa độ hợp lệ
      const sid = await createGeoSession(page.request, "Khảo sát dự án Quận 1", {
        geo_lat: 10.7768912,
        geo_lng: 106.7009845,
        geo_accuracy_m: 15.5,
        geo_captured_at: new Date().toISOString(),
        geo_label: "Nhà riêng bí mật Quận 1",
      });

      // Validate Zod: các giá trị ngoài ngưỡng phải trả 400
      expect((await page.request.patch(`/api/data/sessions/${sid}/geo`, { data: { geo_lat: 91, geo_lng: 106 } })).status()).toBe(400);
      expect((await page.request.patch(`/api/data/sessions/${sid}/geo`, { data: { geo_lat: 10, geo_lng: -181 } })).status()).toBe(400);
      expect((await page.request.patch(`/api/data/sessions/${sid}/geo`, { data: { geo_accuracy_m: -1 } })).status()).toBe(400);
      expect((await page.request.patch(`/api/data/sessions/${sid}/geo`, { data: { geo_captured_at: "khong-phai-ngay" } })).status()).toBe(400);
      expect((await page.request.patch(`/api/data/sessions/${sid}/geo`, { data: { geo_label: "a".repeat(121) } })).status()).toBe(400);

      // 404 cho buổi không tồn tại
      expect((await page.request.delete("/api/data/sessions/s-khong-ton-tai-404/geo")).status()).toBe(404);

      // 403 khi người khác (demo-b) gọi PATCH/DELETE geo của buổi này
      const otherPage = await otherCtx.newPage();
      await signInProvider(otherPage, "demo-b");
      expect((await otherPage.request.delete(`/api/data/sessions/${sid}/geo`)).status()).toBe(403);
      expect(
        (await otherPage.request.patch(`/api/data/sessions/${sid}/geo`, { data: { geo_label: "hack" } })).status(),
      ).toBe(403);

      // QUYỀN RIÊNG TƯ: tạo link chia sẻ công khai (bật cả show_title & show_speakers) → DTO tuyệt đối KHÔNG lộ geo
      const shareRes = await page.request.post("/api/data/share", {
        data: { session_id: sid, show_title: true, show_speakers: true },
      });
      expect(shareRes.status()).toBe(200);
      const { link } = (await shareRes.json()) as { link: { id: string } };
      const pubRes = await page.request.get(`/api/public/share/${link.id}`);
      expect(pubRes.status()).toBe(200);
      const pubText = await pubRes.text();
      expect(pubText).not.toContain("geo_lat");
      expect(pubText).not.toContain("geo_lng");
      expect(pubText).not.toContain("geo_label");
      expect(pubText).not.toContain("10.77689");
      expect(pubText).not.toContain("Nhà riêng bí mật Quận 1");

      // Export JSON của chính chủ CÓ dữ liệu vị trí của họ
      const expRes = await page.request.get("/api/data/export");
      expect(expRes.status()).toBe(200);
      const expJson = (await expRes.json()) as {
        sessions: Array<{ session: { id: string; geo_lat: number | null; geo_lng: number | null; geo_label: string | null } }>;
      };
      const exported = expJson.sessions.find((s) => s.session.id === sid);
      expect(exported?.session.geo_lat).toBeCloseTo(10.7768912, 5);
      expect(exported?.session.geo_lng).toBeCloseTo(106.7009845, 5);
      expect(exported?.session.geo_label).toBe("Nhà riêng bí mật Quận 1");

      // Kiểm UI chi tiết buổi: hiện nhãn vị trí, nút Mở bản đồ bên ngoài (rel="noopener noreferrer"), bấm Xóa vị trí
      await page.goto(`/s/${sid}`);
      const geoRow = page.getByTestId("session-geo-row");
      await expect(geoRow).toBeVisible({ timeout: 10_000 });
      await expect(page.getByTestId("session-geo-coords")).toHaveText("Nhà riêng bí mật Quận 1");
      const mapLink = page.getByTestId("session-geo-map-link");
      await expect(mapLink).toHaveAttribute("target", "_blank");
      await expect(mapLink).toHaveAttribute("rel", "noopener noreferrer");
      const href = await mapLink.getAttribute("href");
      expect(href).toContain("10.776891");
      expect(href).toContain("106.700985");

      // Bấm Xóa vị trí → xóa sạch cả 5 cột và ẩn dòng vị trí
      await page.getByTestId("session-geo-delete").click();
      await expect(geoRow).toHaveCount(0, { timeout: 10_000 });

      const afterClear = (await (await page.request.get(`/api/data/sessions/${sid}`)).json()) as {
        detail: {
          geo_lat: number | null;
          geo_lng: number | null;
          geo_accuracy_m: number | null;
          geo_captured_at: string | null;
          geo_label: string | null;
        };
      };
      expect(afterClear.detail.geo_lat).toBeNull();
      expect(afterClear.detail.geo_lng).toBeNull();
      expect(afterClear.detail.geo_accuracy_m).toBeNull();
      expect(afterClear.detail.geo_captured_at).toBeNull();
      expect(afterClear.detail.geo_label).toBeNull();

      await page.request.delete(`/api/data/sessions/${sid}`);
    } finally {
      await ownerCtx.close();
      await otherCtx.close();
    }
  });

  test("Mock geolocation Playwright: tắt công tắc không hỏi quyền; bật + cho phép ghi nhận tọa độ; từ chối quyền vẫn ghi bình thường", async ({
    browser,
  }) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB",
    );

    // A. Công tắc TẮT → mở /record bắt đầu ghi, tuyệt đối KHÔNG gọi navigator.geolocation.getCurrentPosition
    const offCtx = await browser.newContext();
    try {
      const page = await offCtx.newPage();
      await signInProvider(page, "demo");
      await page.request.patch("/api/data/me", { data: { geo_tagging_enabled: false, consent_reminder: false } });
      await page.addInitScript(() => {
        localStorage.setItem("noteim-mic-granted", "1");
        (window as unknown as { __geoCalls: number }).__geoCalls = 0;
        Object.defineProperty(navigator, "geolocation", {
          configurable: true,
          value: {
            getCurrentPosition: () => {
              (window as unknown as { __geoCalls: number }).__geoCalls += 1;
            },
          },
        });
      });
      await page.goto("/record");
      await page.waitForTimeout(1000);
      const callsWhenOff = await page.evaluate(() => (window as unknown as { __geoCalls: number }).__geoCalls);
      expect(callsWhenOff).toBe(0);
    } finally {
      await offCtx.close();
    }

    // B. Công tắc BẬT + Playwright mock geolocation cấp quyền → gọi getCurrentPosition đúng 1 lần và lấy đúng tọa độ
    const grantedCtx = await browser.newContext({
      permissions: ["geolocation"],
      geolocation: { latitude: 21.02851, longitude: 105.85417, accuracy: 18 },
    });
    try {
      const page = await grantedCtx.newPage();
      await signInProvider(page, "demo");
      await page.request.patch("/api/data/me", { data: { geo_tagging_enabled: true, consent_reminder: false } });

      await page.addInitScript(() => {
        localStorage.setItem("noteim-mic-granted", "1");
        (window as unknown as { __geoCalls: number; __lastGeo: unknown }).__geoCalls = 0;
        const orig = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
        navigator.geolocation.getCurrentPosition = (success, error, opts) => {
          (window as unknown as { __geoCalls: number }).__geoCalls += 1;
          orig(
            (pos) => {
              (window as unknown as { __lastGeo: unknown }).__lastGeo = {
                lat: pos.coords.latitude,
                lng: pos.coords.longitude,
              };
              success(pos);
            },
            error,
            opts,
          );
        };
      });

      await page.goto("/record");
      await expect
        .poll(async () => page.evaluate(() => (window as unknown as { __geoCalls: number }).__geoCalls), {
          timeout: 8000,
        })
        .toBe(1);
      const captured = (await page.evaluate(() => (window as unknown as { __lastGeo: { lat: number; lng: number } | null }).__lastGeo)) as {
        lat: number;
        lng: number;
      } | null;
      expect(captured?.lat).toBeCloseTo(21.02851, 4);
      expect(captured?.lng).toBeCloseTo(105.85417, 4);
    } finally {
      await grantedCtx.close();
    }

    // C. Công tắc BẬT + từ chối quyền vị trí → vẫn ghi bình thường, không có thông báo lỗi
    const deniedCtx = await browser.newContext();
    try {
      const page = await deniedCtx.newPage();
      await signInProvider(page, "demo");
      await page.request.patch("/api/data/me", { data: { geo_tagging_enabled: true, consent_reminder: false } });
      await page.addInitScript(() => {
        localStorage.setItem("noteim-mic-granted", "1");
        (window as unknown as { __geoDeniedCalled: boolean }).__geoDeniedCalled = false;
        Object.defineProperty(navigator, "geolocation", {
          configurable: true,
          value: {
            getCurrentPosition: (_ok: PositionCallback, err?: PositionErrorCallback) => {
              (window as unknown as { __geoDeniedCalled: boolean }).__geoDeniedCalled = true;
              err?.({
                code: 1,
                message: "User denied Geolocation",
                PERMISSION_DENIED: 1,
                POSITION_UNAVAILABLE: 2,
                TIMEOUT: 3,
              } as GeolocationPositionError);
            },
          },
        });
      });

      await page.goto("/record");
      await expect
        .poll(async () => page.evaluate(() => (window as unknown as { __geoDeniedCalled: boolean }).__geoDeniedCalled), {
          timeout: 8000,
        })
        .toBe(true);
      // Không hiện thông báo lỗi vị trí dọa người dùng; màn ghi vẫn đang ghi bình thường
      await expect(page.locator("main")).not.toContainText(/vị trí|geolocation|GPS|denied/i);
      await expect(page.locator("main")).toBeVisible();
    } finally {
      // Trả lại mặc định TẮT cho demo sau test (kể cả nếu có lỗi)
      const resetPage = deniedCtx.pages()[0];
      if (resetPage) {
        await resetPage.request.patch("/api/data/me", { data: { geo_tagging_enabled: false } }).catch(() => undefined);
      }
      await deniedCtx.close();
    }
  });

  test("Vá nợ P1.1 (A1–A3): bắt buộc đủ cặp geo_lat/geo_lng, đăng xuất xóa noteim-geo-pending, xóa mềm buổi xóa luôn 5 cột geo_*", async ({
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

      // A1: gửi thiếu 1 trong 2 geo_lat / geo_lng phải bị 400 ở POST sessions, PATCH sessions/[id], và PATCH /geo
      const badPostLatOnly = await page.request.post("/api/data/sessions", {
        data: {
          kind: "recording",
          draft: {
            title: "Thiếu lng",
            duration_sec: 30,
            template_id: "tpl-realestate",
            primary_language: "vi",
            notes: [],
            bookmarks: [],
            photos: [],
            levels: [0.2],
            geo_lat: 10.77,
          },
        },
      });
      expect(badPostLatOnly.status()).toBe(400);

      const badPostLngOnly = await page.request.post("/api/data/sessions", {
        data: {
          kind: "recording",
          draft: {
            title: "Thiếu lat",
            duration_sec: 30,
            template_id: "tpl-realestate",
            primary_language: "vi",
            notes: [],
            bookmarks: [],
            photos: [],
            levels: [0.2],
            geo_lng: 106.7,
          },
        },
      });
      expect(badPostLngOnly.status()).toBe(400);

      // Tạo buổi hợp lệ có đủ 5 cột geo_*
      const sid = await createGeoSession(page.request, "Buổi kiểm A1-A3", {
        geo_lat: 10.77689,
        geo_lng: 106.70098,
        geo_accuracy_m: 12,
        geo_captured_at: new Date().toISOString(),
        geo_label: "Điểm kiểm A3",
      });

      // A1: PATCH sessions/[id] & PATCH /geo thiếu cặp → 400
      expect((await page.request.patch(`/api/data/sessions/${sid}`, { data: { geo_lat: 10.77 } })).status()).toBe(400);
      expect((await page.request.patch(`/api/data/sessions/${sid}`, { data: { geo_lng: 106.7 } })).status()).toBe(400);
      expect((await page.request.patch(`/api/data/sessions/${sid}/geo`, { data: { geo_lat: 10.77 } })).status()).toBe(400);
      expect((await page.request.patch(`/api/data/sessions/${sid}/geo`, { data: { geo_lng: 106.7 } })).status()).toBe(400);

      // A3: xóa mềm (DELETE /api/data/sessions/[id]) phải xóa luôn cả 5 cột geo_*
      const delRes = await page.request.delete(`/api/data/sessions/${sid}`);
      expect(delRes.status()).toBe(200);
      const afterSoftDelete = (await (await page.request.get(`/api/data/sessions/${sid}`)).json()) as {
        detail: {
          geo_lat: number | null;
          geo_lng: number | null;
          geo_accuracy_m: number | null;
          geo_captured_at: string | null;
          geo_label: string | null;
        };
      };
      expect(afterSoftDelete.detail.geo_lat).toBeNull();
      expect(afterSoftDelete.detail.geo_lng).toBeNull();
      expect(afterSoftDelete.detail.geo_accuracy_m).toBeNull();
      expect(afterSoftDelete.detail.geo_captured_at).toBeNull();
      expect(afterSoftDelete.detail.geo_label).toBeNull();

      // A2: đặt noteim-geo-pending trong localStorage → bấm Đăng xuất trên /login phải xóa sạch khóa này
      await page.goto("/login");
      await page.evaluate(() => {
        localStorage.setItem(
          "noteim-geo-pending",
          JSON.stringify({ "s-pending": { geo_lat: 10.77, geo_lng: 106.7, geo_accuracy_m: 10, geo_captured_at: new Date().toISOString() } }),
        );
      });
      await page.getByRole("button", { name: /^(Đăng xuất|Sign out|로그아웃)$/i }).click();
      await expect
        .poll(async () => page.evaluate(() => localStorage.getItem("noteim-geo-pending")), { timeout: 10_000 })
        .toBeNull();
    } finally {
      await ctx.close();
    }
  });
});

/**
 * Kiểm thử E2E P1 Phase 1.5 — Nối ChiaMoney (Web Share + dự phòng sao chép + gửi nhiều)
 * và nút "Sao chép dạng văn bản" cho POI/Incident.
 *
 * Bao gồm:
 * - API POST /api/data/sessions/[id]/intents/handoff: 401/403/404, chặn trường thừa (không ghi nội dung), 200 chính chủ.
 * - UI khi có NEXT_PUBLIC_CHIAMONEY_URL:
 *   + Ý định draft KHÔNG hiện nút Gửi sang ChiaMoney.
 *   + Ý định expense đã xác nhận nhưng amount_vnd=null -> nút bị vô hiệu + hiện giải thích.
 *   + Giả lập navigator.share có -> gọi navigator.share({ text }) với đúng dòng định dạng.
 *   + Giả lập navigator.share không có -> sao chép đúng dòng vào bộ nhớ tạm + hiện nút "Mở ChiaMoney"
 *     trỏ đúng /share-target (URL KHÔNG chứa nội dung ý định, không query/hash).
 *   + Gửi nhiều (2 khoản chi đã xác nhận) -> sao chép 2 dòng ngăn cách bằng \n.
 *   + Thẻ poi/incident đã xác nhận -> nút "Sao chép dạng văn bản" hoạt động, KHÔNG có nút Duongrung360.
 *   + Không tràn ngang ở 390px (phone) và 1280px (desktop).
 * - UI khi THIẾU NEXT_PUBLIC_CHIAMONEY_URL: nút Gửi sang ChiaMoney ẩn hoàn toàn.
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

async function createProcessedSession(
  request: APIRequestContext,
  title: string,
  opts?: { withGeo?: boolean },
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

  if (opts?.withGeo) {
    const geoRes = await request.patch(`/api/data/sessions/${id}/geo`, {
      data: {
        geo_lat: 20.80123,
        geo_lng: 107.01234,
        geo_accuracy_m: 12,
        geo_captured_at: new Date().toISOString(),
        geo_label: "Cát Bà",
      },
    });
    expect(geoRes.status()).toBe(200);
  }

  const bytes = Buffer.from("fake-webm-audio-for-p1-05-handoff");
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

test.describe("Remote P1-1.5: Nối ChiaMoney & Sao chép văn bản POI/Incident", () => {
  test("API handoff 401/403/404, chặn trường nội dung thừa, và UI chia sẻ/sao chép/gửi nhiều/POI-Incident (phone + desktop)", async ({
    page,
    browser,
  }) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB + GEMINI_FAKE=1",
    );

    const hasChiaMoneyUrl = Boolean(process.env.NEXT_PUBLIC_CHIAMONEY_URL?.trim());

    // 1. 401 chưa đăng nhập
    const anonCtx = await browser.newContext();
    try {
      const r401 = await anonCtx.request.post("/api/data/sessions/s-any/intents/handoff", {
        data: { target: "chiamoney", count: 1, method: "share" },
      });
      expect(r401.status()).toBe(401);
    } finally {
      await anonCtx.close();
    }

    // 2. Đăng nhập demo và tạo buổi có vị trí để kiểm POI
    await signInProvider(page, "demo");
    const sid = await createProcessedSession(page.request, "P1-1.5 Buổi chuyển giao chi tiêu", {
      withGeo: true,
    });

    // 404 buổi không tồn tại
    expect(
      (
        await page.request.post("/api/data/sessions/s-khong-ton-tai/intents/handoff", {
          data: { target: "chiamoney", count: 1, method: "copy" },
        })
      ).status(),
    ).toBe(404);

    // 400 nếu cố gửi kèm trường nội dung thừa (.strict() chặn lưu nội dung vào audit_log)
    expect(
      (
        await page.request.post(`/api/data/sessions/${sid}/intents/handoff`, {
          data: { target: "chiamoney", count: 1, method: "copy", content: "09/12 Ăn lẩu 850.000 Nam trả" },
        })
      ).status(),
    ).toBe(400);

    // 200 chính chủ
    expect(
      (
        await page.request.post(`/api/data/sessions/${sid}/intents/handoff`, {
          data: { target: "chiamoney", count: 1, method: "share" },
        })
      ).status(),
    ).toBe(200);

    // 3. Người khác (demo-b) gọi handoff trên buổi của demo -> 403
    const bCtx = await browser.newContext();
    try {
      const bPage = await bCtx.newPage();
      await signInProvider(bPage, "demo-b");
      const r403 = await bPage.request.post(`/api/data/sessions/${sid}/intents/handoff`, {
        data: { target: "chiamoney", count: 1, method: "copy" },
      });
      expect(r403.status()).toBe(403);
      await bPage.close();
    } finally {
      await bCtx.close();
    }

    // 4. Tạo 2 khoản chi (1 rõ ràng, 1 không rõ số tiền -> amount null) + 1 POI + 1 Incident
    const detect1 = await page.request.post(`/api/data/sessions/${sid}/intents`, {
      data: {
        text: "Ngày 2026-12-09 anh Nam trả 850 nghìn tiền ăn lẩu. Ghim địa điểm Bến tàu Gia Luận. Có sự cố ngập nước ở Ngã tư Hàng Xanh.",
      },
    });
    expect(detect1.status()).toBe(200);
    const d1Json = (await detect1.json()) as {
      intents: Array<{ id: string; type: string; status: string }>;
    };
    const expense1 = d1Json.intents.find((i) => i.type === "expense");
    const poi1 = d1Json.intents.find((i) => i.type === "poi");
    const incident1 = d1Json.intents.find((i) => i.type === "incident");
    expect(expense1).toBeTruthy();
    expect(poi1).toBeTruthy();
    expect(incident1).toBeTruthy();

    // Khoản chi thứ 2 mơ hồ (amount_vnd = null) để kiểm trạng thái vô hiệu
    const detect2 = await page.request.post(`/api/data/sessions/${sid}/intents`, {
      data: {
        text: "Sáng nay đi taxi chắc tầm vài trăm nghìn gì đó, chưa nhớ chính xác.",
      },
    });
    expect(detect2.status()).toBe(200);
    const d2Json = (await detect2.json()) as {
      intents: Array<{ id: string; type: string }>;
    };
    const expenseNullAmount = d2Json.intents.find((i) => i.type === "expense");
    expect(expenseNullAmount).toBeTruthy();

    // 5. Mở tab Đầu ra: khi các ý định còn draft -> KHÔNG có nút Gửi sang ChiaMoney và KHÔNG có nút Duongrung360
    await page.goto(`/s/${sid}?tab=outputs`);
    await expect(page.getByTestId("intents-section")).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId("intent-chiamoney-btn")).toHaveCount(0);
    await expect(page.getByText(/Duongrung360/i)).toHaveCount(0);
    await expectNoOverflow(page);

    // 6. Xác nhận khoản chi có số tiền, khoản chi amount=null, POI (bật use_session_geo) và Incident
    expect(
      (
        await page.request.patch(`/api/data/sessions/${sid}/intents/${expense1!.id}`, {
          data: {
            status: "confirmed",
            data: {
              amount_vnd: 850000,
              currency: "VND",
              payer: "Nam",
              participants: [],
              category: "ăn uống",
              note: "Ăn lẩu",
              date: "2026-12-09",
            },
          },
        })
      ).status(),
    ).toBe(200);

    expect(
      (
        await page.request.patch(`/api/data/sessions/${sid}/intents/${expenseNullAmount!.id}`, {
          data: {
            status: "confirmed",
            data: {
              amount_vnd: null,
              currency: "VND",
              payer: null,
              participants: [],
              category: "taxi",
              note: "Đi taxi",
              date: null,
            },
          },
        })
      ).status(),
    ).toBe(200);

    expect(
      (
        await page.request.patch(`/api/data/sessions/${sid}/intents/${poi1!.id}`, {
          data: {
            status: "confirmed",
            data: {
              name: "Bến tàu Gia Luận",
              note: "Cổng đón khách",
              use_session_geo: true,
            },
          },
        })
      ).status(),
    ).toBe(200);

    expect(
      (
        await page.request.patch(`/api/data/sessions/${sid}/intents/${incident1!.id}`, {
          data: {
            status: "confirmed",
            data: {
              summary: "Ngập nước sâu",
              severity: "high",
              location_text: "Ngã tư Hàng Xanh",
              time_text: "18h hôm qua",
            },
          },
        })
      ).status(),
    ).toBe(200);

    await page.reload();
    await expect(page.getByTestId("intents-section")).toBeVisible({ timeout: 10000 });
    await expect(page.getByText(/Duongrung360/i)).toHaveCount(0);

    // 7. Nếu KHÔNG đặt NEXT_PUBLIC_CHIAMONEY_URL -> nút Gửi sang ChiaMoney ẩn hoàn toàn
    if (!hasChiaMoneyUrl) {
      await expect(page.getByTestId("intent-chiamoney-btn")).toHaveCount(0);
      await expect(page.getByTestId("chiamoney-batch-bar")).toHaveCount(0);
      return;
    }

    // 8. Khi CÓ NEXT_PUBLIC_CHIAMONEY_URL:
    const cardNull = page.locator(`[data-testid="intent-card"][data-intent-id="${expenseNullAmount!.id}"]`);
    await expect(cardNull.getByTestId("intent-chiamoney-btn")).toBeDisabled();
    await expect(cardNull.getByTestId("intent-chiamoney-missing-amount")).toBeVisible();

    const cardOk = page.locator(`[data-testid="intent-card"][data-intent-id="${expense1!.id}"]`);
    await expect(cardOk.getByTestId("intent-chiamoney-btn")).toBeEnabled();

    // 8a. Giả lập navigator.share CÓ -> gọi navigator.share({ text }) đúng dòng định dạng
    await page.evaluate(() => {
      const w = window as unknown as { __sharedTexts?: string[] };
      w.__sharedTexts = [];
      Object.defineProperty(navigator, "canShare", {
        configurable: true,
        value: (d: { text?: string }) => Boolean(d && typeof d.text === "string"),
      });
      Object.defineProperty(navigator, "share", {
        configurable: true,
        value: async (d: { text?: string }) => {
          w.__sharedTexts?.push(d.text ?? "");
        },
      });
    });

    await cardOk.getByTestId("intent-chiamoney-btn").click();
    const sharedText = await page.evaluate(
      () => (window as unknown as { __sharedTexts?: string[] }).__sharedTexts?.[0] ?? "",
    );
    expect(sharedText).toBe("09/12 Ăn lẩu 850.000 Nam trả");
    await expect(page.getByTestId("chiamoney-fallback-panel")).toHaveCount(0);

    // 8b. Giả lập navigator.share KHÔNG có -> sao chép vào bộ nhớ tạm + hiện nút "Mở ChiaMoney" tới /share-target
    await page.evaluate(() => {
      const w = window as unknown as { __copiedTexts?: string[] };
      w.__copiedTexts = [];
      Object.defineProperty(navigator, "share", { configurable: true, value: undefined });
      Object.defineProperty(navigator, "canShare", { configurable: true, value: undefined });
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (txt: string) => {
            w.__copiedTexts?.push(txt);
          },
        },
      });
    });

    await cardOk.getByTestId("intent-chiamoney-btn").click();
    const copiedSingle = await page.evaluate(
      () => (window as unknown as { __copiedTexts?: string[] }).__copiedTexts?.[0] ?? "",
    );
    expect(copiedSingle).toBe("09/12 Ăn lẩu 850.000 Nam trả");

    await expect(page.getByTestId("chiamoney-fallback-panel")).toBeVisible();
    const openLink = page.getByTestId("chiamoney-open-link");
    await expect(openLink).toBeVisible();
    const href = await openLink.getAttribute("href");
    expect(href).toBe("https://chiamoney.vercel.app/share-target");
    expect(href).not.toContain("?");
    expect(href).not.toContain("#");
    expect(href).not.toContain("850");
    expect(await openLink.getAttribute("target")).toBe("_blank");
    expect(await openLink.getAttribute("rel")).toContain("noopener");

    // 8c. Cập nhật khoản chi thứ 2 có số tiền -> thanh "Gửi nhiều" hiện ra -> chọn tất cả & gửi 2 dòng
    expect(
      (
        await page.request.patch(`/api/data/sessions/${sid}/intents/${expenseNullAmount!.id}`, {
          data: {
            status: "confirmed",
            data: {
              amount_vnd: 120000,
              currency: "VND",
              payer: "Lan Anh",
              participants: [],
              category: "taxi",
              note: "Đi taxi",
              date: "2026-12-09",
            },
          },
        })
      ).status(),
    ).toBe(200);

    await page.reload();
    await expect(page.getByTestId("chiamoney-batch-bar")).toBeVisible({ timeout: 10000 });
    await page.evaluate(() => {
      const w = window as unknown as { __copiedTexts?: string[] };
      w.__copiedTexts = [];
      Object.defineProperty(navigator, "share", { configurable: true, value: undefined });
      Object.defineProperty(navigator, "canShare", { configurable: true, value: undefined });
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (txt: string) => {
            w.__copiedTexts?.push(txt);
          },
        },
      });
    });

    await page.getByTestId("chiamoney-select-all-btn").click();
    await page.getByTestId("chiamoney-batch-btn").click();
    const copiedBatch = await page.evaluate(
      () => (window as unknown as { __copiedTexts?: string[] }).__copiedTexts?.[0] ?? "",
    );
    const batchLines = copiedBatch.split("\n");
    expect(batchLines.length).toBe(2);
    expect(copiedBatch).toContain("09/12 Ăn lẩu 850.000 Nam trả");
    expect(copiedBatch).toContain("09/12 Đi taxi 120.000 Lan Anh trả");

    // 9. Nút "Sao chép dạng văn bản" trên thẻ POI (có tọa độ vì use_session_geo=true) & Incident
    const poiCard = page.locator(`[data-testid="intent-card"][data-intent-id="${poi1!.id}"]`);
    await poiCard.getByTestId("intent-copy-text-btn").click();
    const copiedPoi = await page.evaluate(() => {
      const arr = (window as unknown as { __copiedTexts?: string[] }).__copiedTexts ?? [];
      return arr[arr.length - 1] ?? "";
    });
    expect(copiedPoi).toContain("Bến tàu Gia Luận");
    expect(copiedPoi).toContain("20.80123, 107.01234");

    const incCard = page.locator(`[data-testid="intent-card"][data-intent-id="${incident1!.id}"]`);
    await incCard.getByTestId("intent-copy-text-btn").click();
    const copiedInc = await page.evaluate(() => {
      const arr = (window as unknown as { __copiedTexts?: string[] }).__copiedTexts ?? [];
      return arr[arr.length - 1] ?? "";
    });
    expect(copiedInc).toContain("Ngập nước sâu");
    expect(copiedInc).toContain("Ngã tư Hàng Xanh");

    await expectNoOverflow(page);
  });
});

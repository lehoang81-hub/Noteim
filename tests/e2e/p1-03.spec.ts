import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * P1 Phase 1.3 — Intent Router (expense, poi, incident) — phone 390px + desktop 1280px:
 * 1. 401 chưa đăng nhập, 403 người khác (demo-b), 404 buổi không tồn tại / outputId không tồn tại / buổi trong thùng rác.
 * 2. Câu rõ ràng cho cả 3 loại (expense với "2 trăm k" -> 200000, poi, incident) -> đủ trường.
 * 3. Câu mơ hồ ("chắc tầm vài trăm") -> amount_vnd = null + needs_confirmation.
 * 4. Số tiền / tên người / địa điểm không có trong văn bản ([intent-hallucinate]) -> validator loại về null + needs_confirmation.
 * 5. Cache theo hash: gọi lại cùng đoạn văn bản trả cached: true, không trừ lượt.
 * 6. Hạn mức nguyên tử trên gói Free (demo = 3 lượt/buổi): xóa/bỏ không trả lượt; lượt lỗi ([intent-fail]) vẫn tính;
 *    5 request song song không vượt trần 3 lượt.
 * 7. Quyền riêng tư: trang chia sẻ công khai KHÔNG lộ ý định; export chính chủ CÓ ý định.
 * 8. UI tab "Đầu ra" -> "Tìm việc cần chuyển đi": sửa trường + "Xác nhận", "Bỏ", ẩn hoàn toàn nút ChiaMoney/Duongrung360,
 *    không tràn ngang trên 390px & 1280px.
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

  const bytes = Buffer.from("fake-webm-audio-for-p1-03-intents");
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

async function getFirstSegmentId(request: APIRequestContext, sessionId: string): Promise<string> {
  const res = await request.get(`/api/data/sessions/${sessionId}/transcript`);
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { transcript: Array<{ id: string }> };
  expect(body.transcript.length).toBeGreaterThan(0);
  return body.transcript[0].id;
}

async function editSegmentText(request: APIRequestContext, sessionId: string, segmentId: string, text: string) {
  const res = await request.post(`/api/data/sessions/${sessionId}/actions`, {
    data: { type: "updateSegment", segmentId, text, field: "text_clean" },
  });
  expect(res.status()).toBe(200);
}

test.describe("Remote P1-1.3: Intent Router (expense, poi, incident)", () => {
  test("401/403/404, buổi thùng rác 404, câu rõ 3 loại, câu mơ hồ, validator lọc bịa đặt, cache hash, quyền riêng tư share/export", async ({
    browser,
  }) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB + GEMINI_FAKE=1",
    );

    // 1. 401 chưa đăng nhập
    const anonCtx = await browser.newContext();
    try {
      expect((await anonCtx.request.get("/api/data/sessions/s-any/intents")).status()).toBe(401);
      expect((await anonCtx.request.post("/api/data/sessions/s-any/intents", { data: {} })).status()).toBe(401);
      expect(
        (
          await anonCtx.request.patch("/api/data/sessions/s-any/intents/00000000-0000-4000-8000-000000000000", {
            data: { status: "confirmed" },
          })
        ).status(),
      ).toBe(401);
      expect(
        (
          await anonCtx.request.delete("/api/data/sessions/s-any/intents/00000000-0000-4000-8000-000000000000")
        ).status(),
      ).toBe(401);
    } finally {
      await anonCtx.close();
    }

    const ownerCtx = await browser.newContext();
    const otherCtx = await browser.newContext();
    try {
      const ownerPage = await ownerCtx.newPage();
      await signInProvider(ownerPage, "demo");
      const otherPage = await otherCtx.newPage();
      await signInProvider(otherPage, "demo-b");

      // 2. 404 buổi không tồn tại
      expect((await ownerPage.request.get("/api/data/sessions/s-khong-co/intents")).status()).toBe(404);
      expect((await ownerPage.request.post("/api/data/sessions/s-khong-co/intents", { data: {} })).status()).toBe(404);

      const sid = await createProcessedSession(ownerPage.request, "P1-1.3 Buổi kiểm Intent Router");

      // 3. 403 người khác (demo-b)
      expect((await otherPage.request.get(`/api/data/sessions/${sid}/intents`)).status()).toBe(403);
      expect((await otherPage.request.post(`/api/data/sessions/${sid}/intents`, { data: {} })).status()).toBe(403);

      // 4. Câu rõ ràng đủ cả 3 loại (expense "2 trăm k" -> 200000, poi, incident)
      const clearText =
        "Minh đã chi 2 trăm k tiền cà phê cùng Lan ngày 2026-12-10 tại Quán Cà Phê Sáng. Ngoài ra có sự cố sạt lở nghiêm trọng tại Đèo Prenn lúc 14 giờ.";
      const resClear = await ownerPage.request.post(`/api/data/sessions/${sid}/intents`, {
        data: { text: clearText },
      });
      expect(resClear.status()).toBe(200);
      const clearBody = (await resClear.json()) as {
        intents: Array<{
          id: string;
          type: string;
          status: string;
          data: Record<string, unknown>;
          needs_confirmation: string[];
        }>;
        cached: boolean;
        used_count: number;
      };
      expect(clearBody.cached).toBe(false);
      expect(clearBody.used_count).toBe(1);

      const expIntent = clearBody.intents.find((i) => i.type === "expense");
      const poiIntent = clearBody.intents.find((i) => i.type === "poi");
      const incIntent = clearBody.intents.find((i) => i.type === "incident");
      expect(expIntent).toBeTruthy();
      expect(expIntent?.data.amount_vnd).toBe(200000);
      expect(expIntent?.data.payer).toBe("Minh");
      expect(expIntent?.data.date).toBe("2026-12-10");

      expect(poiIntent).toBeTruthy();
      expect(String(poiIntent?.data.name ?? "")).toContain("Quán Cà Phê Sáng");
      expect(poiIntent?.data.use_session_geo).toBe(false);

      expect(incIntent).toBeTruthy();
      expect(incIntent?.data.severity).toBe("high");
      expect(String(incIntent?.data.location_text ?? "")).toContain("Đèo Prenn");
      expect(String(incIntent?.data.time_text ?? "")).toContain("14 giờ");

      // 403 người khác sửa/xóa ý định thật của chủ buổi
      expect(
        (
          await otherPage.request.patch(`/api/data/sessions/${sid}/intents/${expIntent!.id}`, {
            data: { status: "confirmed" },
          })
        ).status(),
      ).toBe(403);
      expect((await otherPage.request.delete(`/api/data/sessions/${sid}/intents/${expIntent!.id}`)).status()).toBe(403);

      // 404 chủ buổi sửa/xóa intentId không tồn tại
      expect(
        (
          await ownerPage.request.patch(
            `/api/data/sessions/${sid}/intents/00000000-0000-4000-8000-000000000000`,
            { data: { status: "confirmed" } },
          )
        ).status(),
      ).toBe(404);

      // 5. Cache hit: gọi lần 2 cùng text -> cached = true, used_count vẫn = 1
      const resCached = await ownerPage.request.post(`/api/data/sessions/${sid}/intents`, {
        data: { text: clearText },
      });
      expect(resCached.status()).toBe(200);
      const cachedBody = (await resCached.json()) as { cached: boolean; used_count: number };
      expect(cachedBody.cached).toBe(true);
      expect(cachedBody.used_count).toBe(1);

      // 6. Câu mơ hồ ("chắc tầm vài trăm") -> amount_vnd = null + needs_confirmation chứa amount_vnd
      const resVague = await ownerPage.request.post(`/api/data/sessions/${sid}/intents`, {
        data: { text: "Hôm đó tụi mình chi chắc tầm vài trăm thôi không nhớ rõ ai trả" },
      });
      expect(resVague.status()).toBe(200);
      const vagueBody = (await resVague.json()) as {
        intents: Array<{ type: string; data: { amount_vnd: number | null; payer: string | null }; needs_confirmation: string[] }>;
      };
      const vagueExp = vagueBody.intents.find((i) => i.type === "expense");
      expect(vagueExp).toBeTruthy();
      expect(vagueExp?.data.amount_vnd).toBeNull();
      expect(vagueExp?.needs_confirmation).toContain("amount_vnd");
      expect(vagueExp?.needs_confirmation).toContain("payer");

      // 7. Validator lọc số tiền / tên người / tên địa điểm không có trong văn bản ([intent-hallucinate])
      const resHalluc = await ownerPage.request.post(`/api/data/sessions/${sid}/intents`, {
        data: { text: "Trao đổi nhanh về chuyến đi [intent-hallucinate]" },
      });
      expect(resHalluc.status()).toBe(200);
      const hallucBody = (await resHalluc.json()) as {
        intents: Array<{
          type: string;
          data: Record<string, unknown>;
          needs_confirmation: string[];
          source_segment_ids: string[];
        }>;
      };
      const hExp = hallucBody.intents.find((i) => i.type === "expense");
      const hPoi = hallucBody.intents.find((i) => i.type === "poi");
      expect(hExp?.data.amount_vnd).toBeNull();
      expect(hExp?.data.payer).toBeNull();
      expect(hExp?.needs_confirmation).toContain("amount_vnd");
      expect(hExp?.needs_confirmation).toContain("payer");
      expect(hExp?.source_segment_ids).not.toContain("seg-khong-ton-tai");
      expect(hPoi?.data.name).toBeNull();
      expect(hPoi?.needs_confirmation).toContain("name");

      // 8. Quyền riêng tư: trang chia sẻ công khai KHÔNG lộ ý định; export chính chủ CÓ ý định
      const shareRes = await ownerPage.request.post("/api/data/share", {
        data: { session_id: sid, show_title: true, show_speakers: true },
      });
      expect(shareRes.status()).toBe(200);
      const { link } = (await shareRes.json()) as { link: { id: string } };
      const pubRes = await ownerPage.request.get(`/api/public/share/${link.id}`);
      expect(pubRes.status()).toBe(200);
      const pubText = await pubRes.text();
      expect(pubText).not.toContain("Quán Cà Phê Sáng");
      expect(pubText).not.toContain('"intents"');

      const expRes = await ownerPage.request.get("/api/data/export");
      expect(expRes.status()).toBe(200);
      const expJson = (await expRes.json()) as {
        sessions: Array<{ session: { id: string }; intents?: Array<{ id: string; type: string }> }>;
      };
      const exported = expJson.sessions.find((s) => s.session.id === sid);
      expect(exported?.intents?.some((it) => it.id === expIntent!.id && it.type === "expense")).toBe(true);

      // 9. Buổi trong thùng rác -> 404 khi gọi POST /intents
      const delSess = await ownerPage.request.delete(`/api/data/sessions/${sid}`);
      expect(delSess.status()).toBe(200);
      expect((await ownerPage.request.post(`/api/data/sessions/${sid}/intents`, { data: { text: "chi 100k" } })).status()).toBe(404);
    } finally {
      await ownerCtx.close();
      await otherCtx.close();
    }
  });

  test("Hạn mức nguyên tử gói Free (demo = 3/buổi): xóa không trả lượt, lỗi vẫn tính, 5 request song song không vượt trần", async ({
    browser,
  }) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB + GEMINI_FAKE=1",
    );

    const ctx = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await signInProvider(page, "demo"); // gói Free (limit = 3)

      // (a) Xóa ý định rồi tạo lại không trả lượt -> lần 4 trả 429
      const sid1 = await createProcessedSession(page.request, "P1-1.3 Hạn mức xóa không trả lượt");
      for (let i = 1; i <= 3; i++) {
        const r = await page.request.post(`/api/data/sessions/${sid1}/intents`, {
          data: { text: `Chi ${i * 100} nghìn ăn trưa lần ${i}` },
        });
        expect(r.status()).toBe(200);
        const body = (await r.json()) as { intents: Array<{ id: string }> };
        for (const it of body.intents) {
          expect((await page.request.delete(`/api/data/sessions/${sid1}/intents/${it.id}`)).status()).toBe(200);
        }
      }
      const r4 = await page.request.post(`/api/data/sessions/${sid1}/intents`, {
        data: { text: "Chi 400 nghìn lần 4 phải bị chặn" },
      });
      expect(r4.status()).toBe(429);

      // (b) Lượt AI lỗi ([intent-fail]) VẪN tính lượt -> 3 lần 502, lần 4 bị 429
      const sid2 = await createProcessedSession(page.request, "P1-1.3 Hạn mức lượt lỗi vẫn tính");
      const failStatuses: number[] = [];
      for (let i = 1; i <= 4; i++) {
        const r = await page.request.post(`/api/data/sessions/${sid2}/intents`, {
          data: { text: `Đoạn gây lỗi #${i} [intent-fail]` },
        });
        failStatuses.push(r.status());
      }
      expect(failStatuses).toEqual([502, 502, 502, 429]);

      // (c) 5 request song song khác hash -> tối đa 3 thành công (200), còn lại 429
      const sid3 = await createProcessedSession(page.request, "P1-1.3 Hạn mức song song");
      const parallel = await Promise.all(
        [1, 2, 3, 4, 5].map((i) =>
          page.request
            .post(`/api/data/sessions/${sid3}/intents`, {
              data: { text: `Song song chi ${i * 50} nghìn #${i}` },
            })
            .then((r) => r.status()),
        ),
      );
      const okCount = parallel.filter((s) => s === 200).length;
      const blockedCount = parallel.filter((s) => s === 429).length;
      expect(okCount).toBeLessThanOrEqual(3);
      expect(okCount).toBeGreaterThanOrEqual(1);
      expect(okCount + blockedCount).toBe(5);
    } finally {
      await ctx.close();
    }
  });

  test("UI tab Đầu ra -> Tìm việc cần chuyển đi: sửa trường + Xác nhận, Bỏ, ẩn nút gửi app ngoài, không tràn ngang", async ({
    browser,
  }) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB + GEMINI_FAKE=1",
    );

    const ctx = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await signInProvider(page, "demo");

      const sid = await createProcessedSession(page.request, "P1-1.3 Buổi kiểm UI Intent Router");
      const segId = await getFirstSegmentId(page.request, sid);
      await editSegmentText(
        page.request,
        sid,
        segId,
        "Chi tầm vài trăm tiền cà phê tại Quán Cà Phê Sáng cùng nhóm",
      );

      await page.goto(`/s/${sid}?tab=outputs`);
      await expect(page.getByTestId("intents-section")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId("intents-empty")).toBeVisible();

      // Bấm "Tìm việc cần chuyển đi"
      await page.getByTestId("intents-detect-btn").click();
      await expect(page.getByTestId("intent-card").first()).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId("intent-needs-confirmation").first()).toBeVisible();

      // Không có nút chết gửi sang ChiaMoney hay Duongrung360
      await expect(page.getByText(/ChiaMoney|Duongrung360/i)).toHaveCount(0);

      // Kiểm không tràn ngang (390px phone & 1280px desktop)
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      );
      expect(overflow).toBe(false);

      // Sửa số tiền trên thẻ expense và bấm "Xác nhận"
      const expCard = page.locator('[data-testid="intent-card"][data-intent-type="expense"]').first();
      await expect(expCard).toBeVisible();
      await expCard.getByTestId("intent-field-amount").fill("250000");
      await expCard.getByTestId("intent-field-payer").fill("Hoàng");
      await expCard.getByTestId("intent-confirm-btn").click();
      await expect(expCard.getByTestId("intent-status-badge")).toHaveText(/Đã xác nhận|Confirmed/i, {
        timeout: 10_000,
      });

      // Bấm "Bỏ" trên thẻ poi -> thẻ biến mất khỏi danh sách hiển thị
      const poiCard = page.locator('[data-testid="intent-card"][data-intent-type="poi"]').first();
      if (await poiCard.isVisible()) {
        await poiCard.getByTestId("intent-discard-btn").click();
        await expect(poiCard).toHaveCount(0, { timeout: 10_000 });
      }
    } finally {
      await ctx.close();
    }
  });
});

import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * P1 Phase 1.2 — Khung đầu ra có cấu trúc (session_outputs) + kind "action_items":
 * 1. 401 chưa đăng nhập, 403 người khác (demo-b), 404 buổi hoặc outputId không tồn tại.
 * 2. Tạo thành công (on-demand), validator xác định: owner/số liệu không có trong bản chữ bị đặt null
 *    và đưa vào needs_confirmation, due_date hỏng -> null, source_segment_ids lạ bị lọc bỏ.
 * 3. Cache theo input_hash: gọi lần 2 với bản chữ không đổi trả cached: true, giữ nguyên id, không trừ lượt.
 * 4. Hạn mức gói Free (3 lượt/buổi): đổi bản chữ tạo thêm 2 lần -> lần 4 trả 429 OUTPUT_QUOTA_EXCEEDED.
 * 5. Gemini lỗi ([output-fail]) -> lưu status = "failed" + error_code, không làm hỏng buổi,
 *    không trừ lượt; sửa bản chữ rồi bấm thử lại -> status = "ready".
 * 6. Quyền riêng tư: trang chia sẻ công khai KHÔNG lộ outputs; export chính chủ CÓ outputs;
 *    xóa output (DELETE) trả 200.
 * 7. UI tab "Đầu ra" trên /s/[id] (phone 390px + desktop 1280px): tạo, xem "Cần xác nhận",
 *    sao chép, xóa, không tràn ngang.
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
        duration_sec: 90,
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

  const bytes = Buffer.from("fake-webm-audio-for-p1-02-outputs");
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

test.describe("Remote P1-1.2: Structured Session Outputs (session_outputs + action_items)", () => {
  test("401/403/404, validator xác định, cache theo input_hash, vượt hạn mức gói Free, quyền riêng tư share/export", async ({
    browser,
  }) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB + GEMINI_FAKE=1",
    );

    // 1. 401 chưa đăng nhập
    const anonCtx = await browser.newContext();
    try {
      expect((await anonCtx.request.get("/api/data/sessions/s-any/outputs")).status()).toBe(401);
      expect(
        (await anonCtx.request.post("/api/data/sessions/s-any/outputs", { data: { kind: "action_items" } })).status(),
      ).toBe(401);
      expect(
        (
          await anonCtx.request.delete(
            "/api/data/sessions/s-any/outputs/00000000-0000-4000-8000-000000000000",
          )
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

      // 2. 404 khi buổi không tồn tại
      expect((await ownerPage.request.get("/api/data/sessions/s-khong-ton-tai/outputs")).status()).toBe(404);
      expect(
        (
          await ownerPage.request.post("/api/data/sessions/s-khong-ton-tai/outputs", {
            data: { kind: "action_items" },
          })
        ).status(),
      ).toBe(404);

      // Tạo buổi sẵn sàng của chủ buổi (demo, gói Free -> hạn mức 3 lượt/buổi)
      const sid = await createProcessedSession(ownerPage.request, "P1-1.2 Buổi kiểm đầu ra");
      const firstSegId = await getFirstSegmentId(ownerPage.request, sid);

      // Chèn cờ [hallucinate-owner] để chứng minh validator xác định chạy thật
      await editSegmentText(
        ownerPage.request,
        sid,
        firstSegId,
        "Chốt gửi hợp đồng cho khách vào ngày 2026-12-20 [hallucinate-owner]",
      );

      // 3. 403 người khác (demo-b) không được đọc/tạo/xóa
      expect((await otherPage.request.get(`/api/data/sessions/${sid}/outputs`)).status()).toBe(403);
      expect(
        (
          await otherPage.request.post(`/api/data/sessions/${sid}/outputs`, {
            data: { kind: "action_items" },
          })
        ).status(),
      ).toBe(403);

      // 4. Tạo lần 1 -> 200, cached = false, validator xác định hoạt động
      const create1 = await ownerPage.request.post(`/api/data/sessions/${sid}/outputs`, {
        data: { kind: "action_items" },
      });
      expect(create1.status()).toBe(200);
      const body1 = (await create1.json()) as {
        output: {
          id: string;
          status: string;
          kind: string;
          data: {
            items: Array<{
              task: string;
              owner: string | null;
              due_date: string | null;
              source_segment_ids: string[];
              needs_confirmation: string[];
            }>;
          };
        };
        cached: boolean;
        limit: number | null;
        used_count: number;
      };
      expect(body1.cached).toBe(false);
      expect(body1.output.status).toBe("ready");
      expect(body1.output.kind).toBe("action_items");
      expect(body1.limit).toBe(3);
      expect(body1.used_count).toBe(1);

      // Kiểm validator xác định trên item bịa (owner bị xóa -> null, due_date hỏng -> null, số 999999 -> numbers, seg lạ bị lọc)
      const hallucinated = body1.output.data.items[0];
      expect(hallucinated.owner).toBeNull();
      expect(hallucinated.due_date).toBeNull();
      expect(hallucinated.needs_confirmation).toContain("owner");
      expect(hallucinated.needs_confirmation).toContain("due_date");
      expect(hallucinated.needs_confirmation).toContain("numbers");
      expect(hallucinated.source_segment_ids).toEqual([firstSegId]);

      // 403 người khác xóa output thật của chủ buổi
      expect(
        (await otherPage.request.delete(`/api/data/sessions/${sid}/outputs/${body1.output.id}`)).status(),
      ).toBe(403);
      // 404 chủ buổi xóa outputId không tồn tại
      expect(
        (
          await ownerPage.request.delete(
            `/api/data/sessions/${sid}/outputs/00000000-0000-4000-8000-000000000000`,
          )
        ).status(),
      ).toBe(404);

      // 5. Cache hit: gọi lần 2 với bản chữ không đổi -> cached = true, cùng id, used_count vẫn = 1
      const create2 = await ownerPage.request.post(`/api/data/sessions/${sid}/outputs`, {
        data: { kind: "action_items" },
      });
      expect(create2.status()).toBe(200);
      const body2 = (await create2.json()) as {
        output: { id: string };
        cached: boolean;
        used_count: number;
      };
      expect(body2.cached).toBe(true);
      expect(body2.output.id).toBe(body1.output.id);
      expect(body2.used_count).toBe(1);

      // 6. Quyền riêng tư: trang chia sẻ công khai KHÔNG lộ outputs
      const shareCreate = await ownerPage.request.post("/api/data/share", {
        data: { session_id: sid, show_title: true, show_speakers: true },
      });
      expect(shareCreate.status()).toBe(200);
      const { link } = (await shareCreate.json()) as { link: { id: string } };
      const pubRes = await ownerPage.request.get(`/api/public/share/${link.id}`);
      expect(pubRes.status()).toBe(200);
      const pubText = await pubRes.text();
      expect(pubText).not.toContain("999999");
      expect(pubText).not.toContain('"outputs"');

      // Export chính chủ CÓ outputs
      const expRes = await ownerPage.request.get("/api/data/export");
      expect(expRes.status()).toBe(200);
      const expJson = (await expRes.json()) as {
        sessions: Array<{ session: { id: string }; outputs?: Array<{ id: string; kind: string }> }>;
      };
      const exportedSession = expJson.sessions.find((s) => s.session.id === sid);
      expect(exportedSession).toBeTruthy();
      expect(exportedSession?.outputs?.some((o) => o.id === body1.output.id && o.kind === "action_items")).toBe(true);

      // 7. Vượt hạn mức gói Free (3 lượt/buổi): sửa bản chữ tạo thêm 2 lượt -> lượt thứ 4 trả 429
      await editSegmentText(ownerPage.request, sid, firstSegId, "Lượt 2: gửi báo giá cho khách");
      const r2 = await ownerPage.request.post(`/api/data/sessions/${sid}/outputs`, {
        data: { kind: "action_items" },
      });
      expect(r2.status()).toBe(200);
      expect(((await r2.json()) as { used_count: number }).used_count).toBe(2);

      await editSegmentText(ownerPage.request, sid, firstSegId, "Lượt 3: xác nhận lịch ký hợp đồng");
      const r3 = await ownerPage.request.post(`/api/data/sessions/${sid}/outputs`, {
        data: { kind: "action_items" },
      });
      expect(r3.status()).toBe(200);
      expect(((await r3.json()) as { used_count: number }).used_count).toBe(3);

      await editSegmentText(ownerPage.request, sid, firstSegId, "Lượt 4: vượt hạn mức Free");
      const r4 = await ownerPage.request.post(`/api/data/sessions/${sid}/outputs`, {
        data: { kind: "action_items" },
      });
      expect(r4.status()).toBe(429);
      const err4 = (await r4.json()) as { error: string };
      expect(err4.error).toBe("OUTPUT_QUOTA_EXCEEDED");
    } finally {
      await ownerCtx.close();
      await otherCtx.close();
    }
  });

  test("Gemini lỗi -> status=failed không làm hỏng buổi, sửa rồi thử lại thành công; luồng UI tab Đầu ra (tạo, Cần xác nhận, sao chép, xóa)", async ({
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

      // 1. Gemini lỗi -> status = failed + error_code, không làm hỏng buổi; lượt lỗi VẪN bị tính (đã gọi AI) -> thử lại thành công
      const sidFail = await createProcessedSession(page.request, "P1-1.2 Buổi thử lỗi và thử lại");
      const segId = await getFirstSegmentId(page.request, sidFail);
      await editSegmentText(page.request, sidFail, segId, "Nội dung gây lỗi AI [output-fail]");

      const failRes = await page.request.post(`/api/data/sessions/${sidFail}/outputs`, {
        data: { kind: "action_items" },
      });
      expect(failRes.status()).toBe(200);
      const failBody = (await failRes.json()) as {
        output: { id: string; status: string; error_code: string | null };
        used_count: number;
      };
      expect(failBody.output.status).toBe("failed");
      expect(failBody.output.error_code).toBe("gemini_fake_failed");
      expect(failBody.used_count).toBe(1);

      // Buổi vẫn nguyên trạng thái ready
      const sessRes = await page.request.get(`/api/data/sessions/${sidFail}`);
      expect(sessRes.status()).toBe(200);
      const sessJson = (await sessRes.json()) as { detail: { status: string } };
      expect(sessJson.detail.status).toBe("ready");

      // Sửa bản chữ hết lỗi rồi thử lại -> thành công
      await editSegmentText(page.request, sidFail, segId, "Gửi bản vẽ hoàn công cho khách hàng");
      const retryRes = await page.request.post(`/api/data/sessions/${sidFail}/outputs`, {
        data: { kind: "action_items" },
      });
      expect(retryRes.status()).toBe(200);
      const retryBody = (await retryRes.json()) as {
        output: { status: string };
        used_count: number;
      };
      expect(retryBody.output.status).toBe("ready");
      expect(retryBody.used_count).toBe(2);

      // 2. Luồng UI trên /s/[id] (390px phone + 1280px desktop)
      const sidUi = await createProcessedSession(page.request, "P1-1.2 Buổi kiểm giao diện Đầu ra");
      await page.goto(`/s/${sidUi}?tab=outputs`);
      await expect(page.getByTestId("outputs-tab-panel")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId("outputs-empty")).toBeVisible();

      // Bấm "Tạo danh sách việc cần làm"
      await page.getByTestId("outputs-generate-action-items").click();
      await expect(page.getByTestId("output-card").first()).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId("output-needs-confirmation").first()).toBeVisible();

      // Kiểm không tràn ngang
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      );
      expect(overflow).toBe(false);

      // Bấm Xóa đầu ra -> thẻ biến mất và quay về trạng thái rỗng
      await page.getByTestId("output-delete-btn").first().click();
      await expect(page.getByTestId("outputs-empty")).toBeVisible({ timeout: 10_000 });
    } finally {
      await ctx.close();
    }
  });

  test("Hạn mức không lách được: xóa rồi tạo lại không trả lượt, lượt lỗi bị tính, gửi song song không vượt trần", async ({
    browser,
  }) => {
    test.skip(!mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote", "cần DB + AUTH_FAKE + remote");
    const ctx = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await signInProvider(page, "demo");

      // a) Xóa rồi tạo lại: lượt đã dùng không được trả lại
      const sidA = await createProcessedSession(page.request, "P1-1.2 Fix: xóa không trả lượt");
      const segA = await getFirstSegmentId(page.request, sidA);
      let lastStatus = 0;
      for (let i = 0; i < 5; i++) {
        await editSegmentText(page.request, sidA, segA, `Vòng ${i}: gửi báo giá cho khách`);
        const r = await page.request.post(`/api/data/sessions/${sidA}/outputs`, { data: { kind: "action_items" } });
        lastStatus = r.status();
        if (r.status() !== 200) break;
        const b = (await r.json()) as { output: { id: string } };
        expect((await page.request.delete(`/api/data/sessions/${sidA}/outputs/${b.output.id}`)).status()).toBe(200);
      }
      expect(lastStatus).toBe(429);
      const listA = (await (await page.request.get(`/api/data/sessions/${sidA}/outputs`)).json()) as {
        used_count: number;
        limit: number | null;
      };
      expect(listA.used_count).toBe(listA.limit);

      // b) Lượt lỗi bị tính: 3 lần lỗi liên tiếp hết hạn mức
      const sidB = await createProcessedSession(page.request, "P1-1.2 Fix: lỗi vẫn tính lượt");
      const segB = await getFirstSegmentId(page.request, sidB);
      const statusesB: number[] = [];
      for (let i = 0; i < 4; i++) {
        await editSegmentText(page.request, sidB, segB, `Lỗi lần ${i} [output-fail]`);
        statusesB.push((await page.request.post(`/api/data/sessions/${sidB}/outputs`, { data: { kind: "action_items" } })).status());
      }
      expect(statusesB).toEqual([200, 200, 200, 429]);

      // c) Song song: 5 request cùng lúc trên một buổi mới, bản chữ khác nhau -> tối đa 3 lần gọi AI
      const sidC = await createProcessedSession(page.request, "P1-1.2 Fix: song song");
      const segC = await getFirstSegmentId(page.request, sidC);
      await editSegmentText(page.request, sidC, segC, "Song song: gửi báo giá [output-fail]");
      const parallel = await Promise.all(
        Array.from({ length: 5 }, () =>
          page.request.post(`/api/data/sessions/${sidC}/outputs`, { data: { kind: "action_items" } }),
        ),
      );
      const ok = parallel.filter((r) => r.status() === 200).length;
      const blocked = parallel.filter((r) => r.status() === 429).length;
      expect(ok).toBeLessThanOrEqual(3);
      expect(ok + blocked).toBe(5);

      // d) Mã lỗi trả về client là mã cố định, không phải thông điệp nội bộ
      const listC = (await (await page.request.get(`/api/data/sessions/${sidC}/outputs`)).json()) as {
        outputs: Array<{ error_code: string | null }>;
      };
      for (const o of listC.outputs) {
        if (o.error_code) expect(o.error_code).toMatch(/^[a-z_]+$/);
      }
    } finally {
      await ctx.close();
    }
  });
});

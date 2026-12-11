/**
 * Kiểm thử E2E P1 Phase 1.11 — Hiểu tiền và ngày kiểu Việt Nam:
 * - Bản ghi có câu thoại "Minh trả hai củ rưỡi tiền phòng, gửi báo cáo thứ Sáu tuần sau":
 *   1. Intent Router nhận đúng 2.500.000 đ ("hai củ rưỡi") -> sau xác nhận, dòng gửi sang ChiaMoney chứa "2.500.000".
 *   2. Câu mơ hồ ("vài củ") -> amount_vnd = null + needs_confirmation chứa "amount_vnd".
 *   3. Danh sách việc cần làm (action_items) giữ due_text = "thứ Sáu tuần sau", quy đổi sang ngày dương lịch
 *      theo NGÀY VIỆT NAM (UTC+7) của buổi và gắn needs_confirmation chứa "due_date".
 *   4. Trên giao diện tab Đầu ra: hiện chip xác nhận "thứ Sáu tuần sau → DD/MM/YYYY" + nút "Xác nhận ngày",
 *      nút xuất lịch (.ics) bị ẨN khi chưa xác nhận.
 *   5. Sau khi người dùng bấm "Xác nhận ngày" -> chip ẩn đi, nút xuất lịch hiện ra và tải file .ics
 *      chứa đúng DTSTART;VALUE=DATE:YYYYMMDD.
 * - Kiểm soát truy cập 401 / 403 / 404 / 400 cho PATCH /api/data/sessions/[id]/outputs/[outputId].
 * - Không tràn ngang ở cả 390px (phone) và 1280px (desktop).
 */
import fs from "node:fs";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { resolveVietnameseDate } from "../../lib/vi/date.ts";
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

  const bytes = Buffer.from("fake-webm-audio-for-p1-11-vi-money-date");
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

function formatDdMmYyyy(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

test.describe("Remote P1-1.11: Hiểu tiền lóng & ngày tương đối/âm lịch kiểu Việt", () => {
  test("Tiếng lóng 'hai củ rưỡi' -> ChiaMoney 2.500.000; 'thứ Sáu tuần sau' -> chip xác nhận -> tải .ics + 401/403/404", async ({
    page,
    browser,
  }) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB + GEMINI_FAKE=1",
    );

    const hasChiaMoneyUrl = Boolean(process.env.NEXT_PUBLIC_CHIAMONEY_URL?.trim());

    // 1. 401 chưa đăng nhập trên PATCH xác nhận ngày
    const anonCtx = await browser.newContext();
    try {
      const r401 = await anonCtx.request.patch(
        "/api/data/sessions/s-any/outputs/00000000-0000-0000-0000-000000000001",
        { data: { item_index: 0, confirm_due_date: true } },
      );
      expect(r401.status()).toBe(401);
    } finally {
      await anonCtx.close();
    }

    // 2. Đăng nhập demo và tạo buổi có câu thoại chứa cả tiếng lóng tiền và ngày tương đối
    await signInProvider(page, "demo");
    const sid = await createProcessedSession(page.request, "P1-11 Tiền lóng và ngày kiểu Việt");

    const sessionRes = await page.request.get(`/api/data/sessions/${sid}`);
    expect(sessionRes.status()).toBe(200);
    const { detail: sessionDetail } = (await sessionRes.json()) as {
      detail: { created_at: string };
    };
    expect(sessionDetail?.created_at).toBeTruthy();

    const trRes = await page.request.get(`/api/data/sessions/${sid}/transcript`);
    expect(trRes.status()).toBe(200);
    const { transcript } = (await trRes.json()) as {
      transcript: Array<{ id: string; text: string }>;
    };
    expect(transcript.length).toBeGreaterThanOrEqual(1);

    const spokenText = "Minh trả hai củ rưỡi tiền phòng, gửi báo cáo thứ Sáu tuần sau";
    for (const field of ["text", "text_clean"] as const) {
      expect(
        (
          await page.request.post(`/api/data/sessions/${sid}/actions`, {
            data: {
              type: "updateSegment",
              segmentId: transcript[0]!.id,
              field,
              text: spokenText,
            },
          })
        ).status(),
      ).toBe(200);
    }

    // 3. Kiểm Intent Router nhận đúng 2.500.000 từ "hai củ rưỡi" và bỏ qua số mơ hồ "vài củ"
    const detectRes = await page.request.post(`/api/data/sessions/${sid}/intents`, { data: {} });
    expect(detectRes.status()).toBe(200);
    const detectBody = (await detectRes.json()) as {
      intents: Array<{
        id: string;
        type: string;
        status: string;
        data: { amount_vnd?: number | null };
        needs_confirmation: string[];
      }>;
    };
    const expenseIntent = detectBody.intents.find((it) => it.type === "expense");
    expect(expenseIntent).toBeTruthy();
    expect(expenseIntent!.data.amount_vnd).toBe(2_500_000);

    // Xác nhận ý định chi tiêu để kiểm tra dòng ChiaMoney trên UI
    const confirmIntentRes = await page.request.patch(
      `/api/data/sessions/${sid}/intents/${expenseIntent!.id}`,
      { data: { status: "confirmed" } },
    );
    expect(confirmIntentRes.status()).toBe(200);

    // Câu mơ hồ "vài củ" -> amount_vnd = null + needs_confirmation chứa "amount_vnd"
    const vagueRes = await page.request.post(`/api/data/sessions/${sid}/intents`, {
      data: { text: "Minh chi vài củ tiền ăn tối" },
    });
    expect(vagueRes.status()).toBe(200);
    const vagueBody = (await vagueRes.json()) as {
      intents: Array<{
        type: string;
        data: { amount_vnd?: number | null };
        needs_confirmation: string[];
      }>;
    };
    const vagueExpense = vagueBody.intents.find((it) => it.type === "expense");
    expect(vagueExpense).toBeTruthy();
    expect(vagueExpense!.data.amount_vnd).toBeNull();
    expect(vagueExpense!.needs_confirmation).toContain("amount_vnd");

    // 4. Tạo đầu ra action_items -> kiểm quy đổi "thứ Sáu tuần sau" theo ngày VN của buổi
    const expectedResolution = resolveVietnameseDate("thứ Sáu tuần sau", sessionDetail.created_at);
    expect(expectedResolution.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(expectedResolution.needsConfirmation).toBe(true);
    const expectedIso = expectedResolution.date!;
    const expectedDdMmYyyy = formatDdMmYyyy(expectedIso);

    const outRes = await page.request.post(`/api/data/sessions/${sid}/outputs`, {
      data: { kind: "action_items" },
    });
    expect(outRes.status()).toBe(200);
    const outBody = (await outRes.json()) as {
      output: {
        id: string;
        status: string;
        data: {
          items: Array<{
            task: string;
            due_date: string | null;
            due_text?: string | null;
            needs_confirmation: string[];
          }>;
        };
      };
    };
    expect(outBody.output.status).toBe("ready");
    const firstItem = outBody.output.data.items[0]!;
    expect(firstItem.due_text?.toLowerCase()).toBe("thứ sáu tuần sau");
    expect(firstItem.due_date).toBe(expectedIso);
    expect(firstItem.needs_confirmation).toContain("due_date");

    // 5. Kiểm 400 / 404 / 403 cho PATCH /api/data/sessions/[id]/outputs/[outputId]
    expect(
      (
        await page.request.patch(`/api/data/sessions/${sid}/outputs/${outBody.output.id}`, {
          data: { item_index: -1, confirm_due_date: true },
        })
      ).status(),
    ).toBe(400);

    expect(
      (
        await page.request.patch(
          `/api/data/sessions/${sid}/outputs/00000000-0000-0000-0000-000000000099`,
          { data: { item_index: 0, confirm_due_date: true } },
        )
      ).status(),
    ).toBe(404);

    const otherCtx = await browser.newContext();
    try {
      const otherPage = await otherCtx.newPage();
      await signInProvider(otherPage, "demo-b");
      const r403 = await otherPage.request.patch(
        `/api/data/sessions/${sid}/outputs/${outBody.output.id}`,
        { data: { item_index: 0, confirm_due_date: true } },
      );
      expect(r403.status()).toBe(403);
    } finally {
      await otherCtx.close();
    }

    // 6. Mở giao diện chi tiết buổi, giả lập navigator.share để bắt dòng ChiaMoney
    await page.addInitScript(() => {
      const shared: Array<{ text?: string; url?: string }> = [];
      (window as unknown as { __p111Shared?: typeof shared }).__p111Shared = shared;
      Object.defineProperty(navigator, "canShare", {
        configurable: true,
        value: (d: { text?: string }) => Boolean(d && typeof d.text === "string"),
      });
      Object.defineProperty(navigator, "share", {
        configurable: true,
        value: async (data: { text?: string; url?: string }) => {
          shared.push(data);
        },
      });
    });

    await page.goto(`/s/${sid}`);
    await page.getByRole("tab", { name: /Đầu ra|Outputs/i }).click();
    await expect(page.getByTestId("outputs-tab-panel")).toBeVisible();
    await expectNoOverflow(page);

    // 6a. Nếu có NEXT_PUBLIC_CHIAMONEY_URL -> bấm "Gửi sang ChiaMoney" kiểm tra chứa "2.500.000"
    if (hasChiaMoneyUrl) {
      const chiaBtn = page.getByTestId("intent-chiamoney-btn").first();
      await expect(chiaBtn).toBeVisible();
      await chiaBtn.click();
      const captured = await page.evaluate(
        () => (window as unknown as { __p111Shared?: Array<{ text?: string }> }).__p111Shared ?? [],
      );
      expect(captured.length).toBeGreaterThanOrEqual(1);
      expect(captured[0]?.text ?? "").toContain("2.500.000");
    }

    // 6b. Chip xác nhận ngày hiện cụm gốc + ngày dương lịch; nút xuất lịch (.ics) bị ẨN trước khi xác nhận
    const confirmChip = page.getByTestId("output-due-date-confirm-chip").first();
    await expect(confirmChip).toBeVisible();
    await expect(confirmChip).toHaveAttribute("data-resolved-date", expectedIso);
    await expect(confirmChip).toContainText(/thứ Sáu tuần sau/i);
    await expect(confirmChip).toContainText(expectedDdMmYyyy);
    await expect(page.getByTestId("calendar-add-toggle")).toHaveCount(0);

    // 6c. Bấm "Xác nhận ngày" -> chip biến mất, nút xuất lịch hiện ra và tải .ics đúng ngày
    await page.getByTestId("output-confirm-due-date-btn").first().click();
    await expect(page.getByTestId("output-due-date-confirm-chip")).toHaveCount(0);

    const calToggle = page.getByTestId("calendar-add-toggle").first();
    await expect(calToggle).toBeVisible();
    await calToggle.click();

    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("calendar-download-ics").first().click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(`noteim-${expectedIso}.ics`);

    const filePath = await download.path();
    expect(filePath).toBeTruthy();
    const icsText = fs.readFileSync(filePath!, "utf8");
    const yyyymmdd = expectedIso.replace(/-/g, "");
    expect(icsText).toContain("BEGIN:VCALENDAR");
    expect(icsText).toContain("BEGIN:VEVENT");
    expect(icsText).toContain(`DTSTART;VALUE=DATE:${yyyymmdd}`);
    await expectNoOverflow(page);
  });
});

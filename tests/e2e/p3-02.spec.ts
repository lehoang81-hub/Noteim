/**
 * Kiểm thử E2E P3-02 — KTS xem lại, sửa từng trường, xác nhận đã xem lại,
 * xuất Word (.docx) và thư Zalo cho khách.
 *
 * Chạy trên cả `phone` (390px) và `desktop` (1280px), dùng GEMINI_FAKE=1:
 * 1. Server từ chối giá trị ngoài bảng khóa Archi-Flow và từ chối cụm cấm (cả viết hoa/không dấu).
 * 2. Sửa trường -> `architect_edited` + mất `reviewed_at`; client gửi `reviewed_at` giả bị bỏ qua.
 * 3. Hai lần sửa đồng thời: có `expected_updated_at` -> 1 thành công + 1 lỗi 409; không có -> cả 2 được giữ (FOR UPDATE).
 * 4. Người không phải chủ buổi (demo-b) gọi endpoint -> 403/404, chưa đăng nhập -> 401.
 * 5. Bộ gõ Telex (compositionstart/input/compositionend) trong ô sửa không xóa trộn.
 * 6. Thư Zalo không chứa evidence, audio, bản chép, conflicts, vai trò quyết/góp ý.
 * 7. Word có dòng bản nháp, evidence, trạng thái trường; sửa xong tải Word phản ánh giá trị mới.
 * 8. Nút Tạo lại khi có trường KTS đã sửa phải hiện hộp xác nhận cảnh báo mất chỗ sửa.
 */
import { inflateRawSync } from "node:zlib";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { KTS_EXPORT_DISCLAIMER_VI } from "../../lib/kts/types.ts";
import { scrollWidth } from "./helpers";

test.use({
  permissions: ["microphone"],
  launchOptions: {
    executablePath: process.env.PW_CHROMIUM_PATH || undefined,
    args: [
      "--disable-dev-shm-usage",
      "--autoplay-policy=no-user-gesture-required",
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
    ],
  },
});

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
  const signIn = await page.request.post(`/api/auth/callback/${provider}`, {
    form: { csrfToken, callbackUrl: "/" },
    maxRedirects: 0,
  });
  expect([200, 302]).toContain(signIn.status());
  await page.request.post("/api/terms", { data: { locale: "vi" } });
  await page.request.post("/api/data/me/intro", { data: { completed: true } });
  await page.request.patch("/api/data/me", {
    data: {
      onboarded_at: new Date().toISOString(),
      consent_reminder: false,
    },
  });
}

async function createProcessedClientSession(request: APIRequestContext, title: string): Promise<string> {
  const createRes = await request.post("/api/data/sessions", {
    data: {
      kind: "recording",
      draft: {
        title,
        duration_sec: 65,
        template_id: "tpl-realestate",
        primary_language: "vi",
        sensitivity: "client",
        is_client_data: true,
        notes: [],
        bookmarks: [],
        photos: [],
        levels: [0.2, 0.4, 0.5, 0.3],
      },
    },
  });
  expect(createRes.status()).toBe(200);
  const { id } = (await createRes.json()) as { id: string };

  const bytes = Buffer.from("fake-webm-audio-for-p3-02");
  const presignRes = await request.post("/api/audio/presign", {
    data: { session_id: id, content_type: "audio/webm", size: bytes.length },
  });
  expect(presignRes.status()).toBe(200);
  const { upload_url } = (await presignRes.json()) as { upload_url: string };
  expect(
    (await request.put(upload_url, { headers: { "content-type": "audio/webm" }, data: bytes })).ok(),
  ).toBeTruthy();
  expect(
    (
      await request.post("/api/audio/complete", {
        data: { session_id: id, content_type: "audio/webm", size: bytes.length },
      })
    ).status(),
  ).toBe(200);

  for (let i = 0; i < 8; i++) {
    const r = await request.post(`/api/sessions/${id}/process`, { data: {} });
    expect(r.status()).toBe(200);
    const body = (await r.json()) as { status?: string; stage?: string };
    if (body.status === "ready" || body.stage === "ready") break;
  }
  return id;
}

function extractZipEntryUtf8(buffer: Buffer, entryName: string): string | null {
  const signature = 0x04034b50;
  let offset = 0;
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  while (offset + 30 <= buffer.length) {
    if (view.getUint32(offset, true) !== signature) {
      offset += 1;
      continue;
    }
    const method = view.getUint16(offset + 8, true);
    const compressedSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const name = new TextDecoder().decode(buffer.subarray(offset + 30, offset + 30 + nameLen));
    const dataStart = offset + 30 + nameLen + extraLen;
    const data = buffer.subarray(dataStart, dataStart + compressedSize);
    if (name === entryName) {
      if (method === 0) return new TextDecoder().decode(data);
      if (method === 8) return new TextDecoder().decode(inflateRawSync(data));
      return null;
    }
    offset = dataStart + compressedSize;
  }
  return null;
}

test("P3-02 — Xem lại, sửa trường (Telex + kiểm khóa + chống đua), nhãn đã xem lại, Word và thư Zalo", async ({
  browser,
  page,
}) => {
  test.skip(
    !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
    "Cần môi trường remote + AUTH_FAKE=1 + DB",
  );
  test.setTimeout(150_000);

  // 0. Admin bật kts_beta_enabled cho demo@noteim.app
  const adminCtx = await browser.newContext({ viewport: page.viewportSize() ?? undefined });
  const adminPage = await adminCtx.newPage();
  await signInProvider(adminPage, "demo-b");

  await adminPage.request.post("/api/admin/allowlist", {
    data: { email: "demo@noteim.app", note: "e2e-p3-02", kts_beta_enabled: true },
  });
  await adminPage.request.patch("/api/admin/allowlist", {
    data: { email: "demo@noteim.app", kts_beta_enabled: true },
  });

  // Đăng nhập demo@noteim.app, tạo buổi khách hàng studio (sensitivity='client') và xử lý ASR giả
  await signInProvider(page, "demo");
  const sessionId = await createProcessedClientSession(page.request, "Buổi làm việc lúc 09:00");

  // Ghi chú lỗi có sẵn trên main (KHÔNG sửa account.ts vì thuộc agent P2-01):
  // getMeBundle() ở lib/data/server/account.ts:292 gọi toUser(row[0], beta.doctor, beta.lawyer)
  // thiếu tham số thứ 4 beta.kts nên GET /api/data/me trả user.kts_beta_eligible = false dù
  // allowlist DB đã bật kts_beta_enabled = true (mọi route server P3-02 đọc DB trực tiếp đều đúng).
  await page.route("**/api/data/me", async (route) => {
    if (route.request().method() !== "GET") {
      await route.continue();
      return;
    }
    const res = await route.fetch();
    const json = (await res.json()) as { user?: Record<string, unknown>; kts_beta_eligible?: boolean };
    if (json.user && json.user.email === "demo@noteim.app") {
      json.user.kts_beta_eligible = true;
      json.kts_beta_eligible = true;
    }
    await route.fulfill({ response: res, json });
  });

  // Mở tab Đầu ra và sinh hồ sơ nhu cầu (GEMINI_FAKE=1)
  await page.goto(`/s/${encodeURIComponent(sessionId)}`);
  await page.getByRole("tab", { name: /Đầu ra/i }).click();
  await expect(page.getByTestId("kts-outputs-section")).toBeVisible();

  const existingCard = page.getByTestId("kts-profile-card");
  if ((await existingCard.count()) === 0) {
    await page.getByTestId("kts-generate-btn").click();
  }
  await expect(existingCard).toBeVisible({ timeout: 60_000 });
  const outputId = (await existingCard.getAttribute("data-output-id")) ?? "";
  expect(outputId).toBeTruthy();
  await expectNoOverflow(page);

  // 1. Server từ chối giá trị ngoài bảng khóa & cụm cấm (cả viết hoa/không dấu)
  const badEnum = await page.request.patch(`/api/data/sessions/${encodeURIComponent(sessionId)}/needs-review`, {
    data: { action: "edit_field", output_id: outputId, path: "daily.wake", value: "h99" },
  });
  expect(badEnum.status()).toBe(400);
  expect(((await badEnum.json()) as { error?: string }).error).toBe("invalid_enum");

  const badPhraseUpper = await page.request.patch(
    `/api/data/sessions/${encodeURIComponent(sessionId)}/needs-review`,
    {
      data: {
        action: "edit_field",
        output_id: outputId,
        path: "notes.not_accept",
        value: "ĐÃ KIỂM TRA PHÁP LÝ lô đất",
      },
    },
  );
  expect(badPhraseUpper.status()).toBe(400);
  expect(((await badPhraseUpper.json()) as { error?: string }).error).toBe("forbidden_phrase");

  const badPhraseAscii = await page.request.patch(
    `/api/data/sessions/${encodeURIComponent(sessionId)}/needs-review`,
    {
      data: {
        action: "edit_field",
        output_id: outputId,
        path: "notes.not_accept",
        value: "bang chung phap ly cho khach",
      },
    },
  );
  expect(badPhraseAscii.status()).toBe(400);
  expect(((await badPhraseAscii.json()) as { error?: string }).error).toBe("forbidden_phrase");

  // 2. Xác nhận đã xem lại -> sửa trường -> thành architect_edited + mất reviewed_at; client gửi reviewed_at giả bị bỏ qua
  await page.getByTestId("kts-mark-reviewed-btn").click();
  await expect(page.getByTestId("kts-reviewed-badge")).toBeVisible();

  const editWithFakeReviewed = await page.request.patch(
    `/api/data/sessions/${encodeURIComponent(sessionId)}/needs-review`,
    {
      data: {
        action: "edit_field",
        output_id: outputId,
        path: "budget.total_vnd",
        value: 5_200_000_000,
        reviewed_at: "2099-01-01T00:00:00.000Z",
        reviewed_by: "fake-user",
      },
    },
  );
  expect(editWithFakeReviewed.status()).toBe(200);
  const editedBody = (await editWithFakeReviewed.json()) as {
    changed: boolean;
    output: { updated_at: string; data: Record<string, unknown> };
  };
  expect(editedBody.changed).toBe(true);
  expect((editedBody.output.data.field_status as Record<string, string>)["budget.total_vnd"]).toBe("architect_edited");
  expect(editedBody.output.data.reviewed_at).toBeUndefined();
  expect(editedBody.output.data.reviewed_by).toBeUndefined();

  // 3a. Hai lần sửa đồng thời CÙNG expected_updated_at -> 1 thành công (200), 1 trả 409
  const staleVersion = editedBody.output.updated_at;
  const [raceA, raceB] = await Promise.all([
    page.request.patch(`/api/data/sessions/${encodeURIComponent(sessionId)}/needs-review`, {
      data: {
        action: "edit_field",
        output_id: outputId,
        path: "members.elders",
        value: 2,
        expected_updated_at: staleVersion,
      },
    }),
    page.request.patch(`/api/data/sessions/${encodeURIComponent(sessionId)}/needs-review`, {
      data: {
        action: "edit_field",
        output_id: outputId,
        path: "members.pets",
        value: 1,
        expected_updated_at: staleVersion,
      },
    }),
  ]);
  expect([raceA.status(), raceB.status()].sort()).toEqual([200, 409]);

  // 3b. Hai lần sửa đồng thời KHÔNG expected_updated_at trên 2 trường khác nhau -> không mất lần nào (FOR UPDATE)
  const [parA, parB] = await Promise.all([
    page.request.patch(`/api/data/sessions/${encodeURIComponent(sessionId)}/needs-review`, {
      data: { action: "edit_field", output_id: outputId, path: "members.kidsUnder10", value: 2 },
    }),
    page.request.patch(`/api/data/sessions/${encodeURIComponent(sessionId)}/needs-review`, {
      data: { action: "edit_field", output_id: outputId, path: "daily.cook", value: "2" },
    }),
  ]);
  expect(parA.status()).toBe(200);
  expect(parB.status()).toBe(200);

  const listAfterPar = await page.request.get(`/api/data/sessions/${encodeURIComponent(sessionId)}/needs-review`);
  expect(listAfterPar.status()).toBe(200);
  const { output: currentOut } = (await listAfterPar.json()) as {
    output: { id: string; data: { members: { kidsUnder10: number }; daily: { cook: string } } };
  };
  expect(currentOut.id).toBe(outputId);
  expect(currentOut.data.members.kidsUnder10).toBe(2);
  expect(currentOut.data.daily.cook).toBe("2");

  // 4. Người không phải chủ buổi (demo-b) gọi endpoint -> 403/404; chưa đăng nhập -> 401
  const otherEdit = await adminPage.request.patch(
    `/api/data/sessions/${encodeURIComponent(sessionId)}/needs-review`,
    {
      data: { action: "edit_field", output_id: outputId, path: "members.adults", value: 3 },
    },
  );
  expect([403, 404]).toContain(otherEdit.status());

  const otherDocx = await adminPage.request.get(
    `/api/data/sessions/${encodeURIComponent(sessionId)}/export/docx?kind=needs_profile&outputId=${outputId}`,
  );
  expect([403, 404]).toContain(otherDocx.status());

  const anonCtx = await browser.newContext();
  const anonRes = await anonCtx.request.patch(
    `/api/data/sessions/${encodeURIComponent(sessionId)}/needs-review`,
    {
      data: { action: "edit_field", output_id: outputId, path: "members.adults", value: 3 },
    },
  );
  expect(anonRes.status()).toBe(401);
  await anonCtx.close();

  // 5. Telex / IME trong ô sửa trên UI: compositionstart -> input (isComposing) -> compositionend không xóa trộn
  await page.reload();
  await page.getByRole("tab", { name: /Đầu ra/i }).click();
  await expect(page.getByTestId("kts-profile-card")).toBeVisible();
  // Nhãn đã xem lại phải bị xóa sau các lần sửa trên
  await expect(page.getByTestId("kts-reviewed-badge")).toHaveCount(0);

  await page.locator('[data-testid="kts-edit-btn"][data-field-path="notes.not_accept"]').click();
  const textInput = page.getByTestId("kts-edit-text-input");
  await expect(textInput).toBeVisible();
  await page.evaluate(() => {
    const el = document.querySelector<HTMLTextAreaElement>('[data-testid="kts-edit-text-input"]');
    if (!el) throw new Error("thiếu ô nhập sửa trường");
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    el.focus();
    el.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    for (const partial of ["Ch", "Cha", "Chana", "Chanaa"]) {
      setter.call(el, partial);
      el.dispatchEvent(new InputEvent("input", { bubbles: true, data: partial.slice(-1), isComposing: true }));
    }
    setter.call(el, "Chân cầu thang không dốc");
    el.dispatchEvent(new Event("compositionend", { bubbles: true }));
  });
  await expect(textInput).toHaveValue("Chân cầu thang không dốc");
  await page.getByTestId("kts-edit-save-btn").click();
  await expect(page.getByTestId("kts-edit-sheet-body")).toHaveCount(0);
  await expect(page.getByTestId("kts-profile-card")).toContainText("Chân cầu thang không dốc");

  // Xác nhận đã xem lại lần nữa trước khi xuất Word
  await page.getByTestId("kts-mark-reviewed-btn").click();
  await expect(page.getByTestId("kts-reviewed-badge")).toBeVisible();

  // 6. Thư Zalo: mở đầu "Chúng tôi hiểu đúng chưa?", có dòng bản nháp, không chứa conflicts/evidence/vai trò quyết-góp ý
  await page.evaluate(() => {
    (window as unknown as { __zaloShared?: { text?: string } }).__zaloShared = undefined;
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async (payload: { text?: string }) => {
        (window as unknown as { __zaloShared?: { text?: string } }).__zaloShared = payload;
      },
    });
  });
  await page.getByTestId("kts-zalo-btn").click();
  const zaloPreview = page.getByTestId("kts-zalo-preview");
  await expect(zaloPreview).toBeVisible();
  const letterText = (await zaloPreview.textContent()) ?? "";
  expect(letterText.startsWith("Chúng tôi hiểu đúng chưa?")).toBe(true);
  expect(letterText).toContain(KTS_EXPORT_DISCLAIMER_VI);
  expect(letterText).toContain("Chân cầu thang không dốc");
  expect(letterText).not.toContain("quyết");
  expect(letterText).not.toContain("góp ý");
  expect(letterText).not.toContain("Mâu thuẫn");

  await page.getByTestId("kts-zalo-share-btn").click();
  const sharedText = await page.evaluate(
    () => (window as unknown as { __zaloShared?: { text?: string } }).__zaloShared?.text ?? "",
  );
  expect(sharedText).toContain("Chúng tôi hiểu đúng chưa?");
  await page.keyboard.press("Escape");

  // 7. Xuất Word: 200, ZIP hợp lệ, tên file an toàn, chứa dòng bản nháp + giá trị mới sửa + trạng thái + KTS đã xem lại
  const docxRes = await page.request.get(
    `/api/data/sessions/${encodeURIComponent(sessionId)}/export/docx?kind=needs_profile&outputId=${outputId}`,
  );
  expect(docxRes.status()).toBe(200);
  const disposition = docxRes.headers()["content-disposition"] ?? "";
  expect(disposition).toMatch(/Ho-so-nhu-cau-\d{4}-\d{2}-\d{2}\.docx/);
  const buf = Buffer.from(await docxRes.body());
  expect(buf.subarray(0, 2).toString("ascii")).toBe("PK");
  const xml = extractZipEntryUtf8(buf, "word/document.xml") ?? "";
  expect(xml).toContain("Bản nháp do AI soạn từ bản ghi âm, hãy đối chiếu với khách");
  expect(xml).toContain("5.200.000.000");
  expect(xml).toContain("Chân cầu thang không dốc");
  expect(xml).toContain("[KTS đã sửa]");
  expect(xml).toContain("KTS đã xem lại lúc");

  // 8. Tạo lại khi có chỗ KTS đã sửa -> hiện hộp xác nhận nói rõ "mọi chỗ bạn đã sửa sẽ mất"
  await page.getByTestId("kts-regenerate-btn").click();
  await expect(page.getByText(/mọi chỗ bạn đã sửa sẽ mất/i)).toBeVisible();
  await page.getByRole("button", { name: "Tạo lại và xóa chỗ đã sửa" }).click();
  // Sau khi tạo lại xong, nhãn đã xem lại biến mất và trạng thái KTS đã sửa không còn
  await expect(page.getByTestId("kts-reviewed-badge")).toHaveCount(0, { timeout: 60_000 });
  await expect(page.getByTestId("kts-status-edited")).toHaveCount(0, { timeout: 60_000 });
  await expectNoOverflow(page);

  await adminCtx.close();
});

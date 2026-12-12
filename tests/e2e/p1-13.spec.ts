/**
 * Kiểm thử E2E P1 Phase 1.13 — Lời hứa đúng người, đúng chỗ (nhiều người nói chồng nhau).
 *
 * Bao phủ đầy đủ 4 việc trên cả `phone` (390px) và `desktop` (1280px):
 * 1. Việc 1 (validator người nhận): lời gốc "cho em" nhưng AI giả viết "cho mọi người" ->
 *    cả action_items tóm tắt lẫn Đầu ra `action_items` đều bỏ "cho mọi người" (Đầu ra gắn `recipient` vào `needs_confirmation`).
 * 2. Việc 2 & 4 (MCP qua SDK chính thức):
 *    - Buổi sạch: `speaker_reliability === "ok"`, KHÔNG có `speaker_unstable`, `speaker_notice` vắng mặt, `owner` của `c-me` có nhãn chủ tài khoản.
 *    - Buổi nhiễu (`[overlap-noisy]`, ~20 đoạn xen kẽ 3 người trong 10s + mảnh "C" + "ó thể đầu tư"):
 *      + `get_transcript`: gộp thành "Có thể đầu tư thêm đợt này", gắn `speaker_unstable: true` + `speaker_notice` (không chứa nội dung người dùng), phân trang nhiều trang không mất/không lặp.
 *      + `search_notes`: hit transcript mang `speaker_unstable: true`.
 *      + `get_session`: `speaker_reliability === "low"`, `owner` cho `c-me` không rỗng.
 *      + `list_action_items`: có `source_quote`, `timestamp_sec`, `speaker_unstable: true`, `owner` cho `c-me`.
 * 3. Việc 3 (App UI):
 *    - Buổi sạch: KHÔNG có banner chồng tiếng, KHÔNG có nhãn "Cần xác nhận người làm".
 *    - Buổi nhiễu: hiện banner 1 dòng (tắt được và nhớ sau reload); tab Việc hiện nhãn "Cần xác nhận người làm" -> bấm mở bảng sửa việc sẵn có -> bấm Lưu -> nhãn biến mất và giữ sau reload.
 */
import { createHash, randomBytes } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { MCP_CONTENT_NOTICE, MCP_MAX_RESPONSE_CHARS } from "../../lib/mcp/security.ts";
import { MCP_SPEAKER_UNSTABLE_NOTICE } from "../../lib/transcript/stability.ts";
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

async function signInDemo(page: Page) {
  const csrfRes = await page.request.get("/api/auth/csrf");
  expect(csrfRes.ok()).toBeTruthy();
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
  const res = await page.request.post("/api/auth/callback/demo", {
    form: { csrfToken, callbackUrl: "/" },
    maxRedirects: 0,
  });
  expect([200, 302]).toContain(res.status());
  await page.request.post("/api/terms", { data: { locale: "vi" } });
  await page.request.patch("/api/data/me", {
    data: {
      display_name: "Hoàng",
      onboarded_at: new Date().toISOString(),
      consent_reminder: false,
    },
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

  const bytes = Buffer.from("fake-webm-audio-for-p1-13");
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

  for (let i = 0; i < 6; i++) {
    const r = await request.post(`/api/sessions/${id}/process`, { data: {} });
    expect(r.status()).toBe(200);
    const body = (await r.json()) as { status?: string; stage?: string };
    if (body.status === "ready" || body.stage === "ready") break;
  }
  return id;
}

async function obtainMcpToken(page: Page, origin: string): Promise<string> {
  const redirectUri = "http://127.0.0.1:49153/callback";
  const regRes = await page.request.post("/api/oauth/register", {
    data: { client_name: "Claude P1-13 E2E", redirect_uris: [redirectUri] },
  });
  expect(regRes.status()).toBe(201);
  const { client_id } = (await regRes.json()) as { client_id: string };

  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier, "ascii").digest("base64url");
  const state = `st_${randomBytes(8).toString("hex")}`;
  const resource = `${origin}/api/mcp`;

  let capturedRedirect = "";
  await page.route("http://127.0.0.1:49153/**", async (route) => {
    capturedRedirect = route.request().url();
    await route.fulfill({ status: 200, contentType: "text/plain", body: "ok" });
  });

  await page.goto(
    `/authorize?response_type=code&client_id=${encodeURIComponent(client_id)}` +
      `&redirect_uri=${encodeURIComponent(redirectUri)}` +
      `&state=${encodeURIComponent(state)}` +
      `&code_challenge=${encodeURIComponent(challenge)}` +
      `&code_challenge_method=S256&scope=notes%3Aread&resource=${encodeURIComponent(resource)}`,
  );
  await page.getByTestId("mcp-authorize-approve").click();
  await expect.poll(() => capturedRedirect, { timeout: 10000 }).toContain("code=");
  await page.unroute("http://127.0.0.1:49153/**");

  const code = new URL(capturedRedirect).searchParams.get("code")!;
  const tokRes = await page.request.post("/api/oauth/token", {
    form: {
      grant_type: "authorization_code",
      code,
      client_id,
      redirect_uri: redirectUri,
      code_verifier: verifier,
      resource,
    },
  });
  expect(tokRes.status()).toBe(200);
  const { access_token } = (await tokRes.json()) as { access_token: string };
  return access_token;
}

function parseToolJson(result: Awaited<ReturnType<Client["callTool"]>>): Record<string, unknown> {
  const content = (result as { content?: Array<{ type: string; text?: string }> }).content ?? [];
  const text = content[0]?.text ?? "{}";
  expect(text.length).toBeLessThanOrEqual(MCP_MAX_RESPONSE_CHARS);
  return JSON.parse(text) as Record<string, unknown>;
}

test.describe("Remote P1-1.13: Lời hứa đúng người, đúng chỗ (nhiều người nói chồng nhau)", () => {
  test("Buổi sạch vs buổi chồng tiếng: validator người nhận, gộp mảnh & bất ổn MCP, owner c-me, banner & nhãn xác nhận người làm", async ({
    page,
    baseURL,
  }) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB",
    );
    const origin = (baseURL ?? "http://localhost:3100").replace(/\/+$/, "");

    await signInDemo(page);

    // Tạo 1 buổi sạch + 1 buổi nhiều người nói chồng nhau ([overlap-noisy] fixture trong SONIOX_FAKE=1)
    const cleanSid = await createProcessedSession(page.request, "Buổi sạch trao đổi căn hộ P1-13");
    const noisySid = await createProcessedSession(page.request, "Họp nhóm buổi sáng [overlap-noisy] P1-13");

    // 1. Việc 1: kiểm Đầu ra action_items cắt "cho mọi người" và gắn `recipient` vào `needs_confirmation`
    const outRes = await page.request.post(`/api/data/sessions/${noisySid}/outputs`, {
      data: { kind: "action_items" },
    });
    expect(outRes.status()).toBe(200);
    const outJson = (await outRes.json()) as {
      output: { data: { items: Array<{ task: string; needs_confirmation: string[] }> } };
    };
    const deAnOutput = outJson.output.data.items.find((it) => it.task.includes("đề án"));
    expect(deAnOutput).toBeTruthy();
    expect(deAnOutput!.task.toLowerCase()).not.toContain("cho mọi người");
    expect(deAnOutput!.needs_confirmation).toContain("recipient");

    // 2. Việc 2 & 4: kiểm MCP qua SDK chính thức trên cả buổi sạch và buổi nhiễu
    const token = await obtainMcpToken(page, origin);
    const sdk = new Client({ name: "noteim-p1-13-e2e", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(`${origin}/api/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    await sdk.connect(transport);

    try {
      // Buổi sạch: speaker_reliability = "ok", KHÔNG có speaker_unstable, KHÔNG có speaker_notice
      const cleanSession = parseToolJson(
        await sdk.callTool({ name: "get_session", arguments: { session_id: cleanSid } }),
      );
      expect(cleanSession.speaker_reliability).toBe("ok");
      const cleanActions = (cleanSession.action_items as Array<{ owner: string | null; speaker_unstable: boolean | null }>) ?? [];
      expect(cleanActions[0]!.owner).toBe("Hoàng (chủ tài khoản Noteim)");
      expect(cleanActions[0]!.speaker_unstable).toBe(false);

      const cleanTr = parseToolJson(
        await sdk.callTool({ name: "get_transcript", arguments: { session_id: cleanSid } }),
      );
      expect(cleanTr.content_notice).toBe(MCP_CONTENT_NOTICE);
      expect(cleanTr).not.toHaveProperty("speaker_notice");
      const cleanSegs = (cleanTr.segments as Array<{ speaker_unstable?: boolean }>) ?? [];
      expect(cleanSegs.some((s) => s.speaker_unstable === true)).toBe(false);

      // Buổi nhiễu: speaker_reliability = "low", action_items không còn "cho mọi người", owner c-me = "Hoàng (chủ tài khoản Noteim)"
      const noisySession = parseToolJson(
        await sdk.callTool({ name: "get_session", arguments: { session_id: noisySid } }),
      );
      expect(noisySession.speaker_reliability).toBe("low");
      const noisyActions =
        (noisySession.action_items as Array<{
          text: string;
          owner: string | null;
          source_quote: string | null;
          timestamp_sec: number | null;
          speaker_unstable: boolean | null;
        }>) ?? [];
      const deAnTask = noisyActions.find((a) => a.text.includes("đề án"));
      expect(deAnTask).toBeTruthy();
      expect(deAnTask!.text.toLowerCase()).not.toContain("cho mọi người");
      expect(deAnTask!.owner).toBe("Hoàng (chủ tài khoản Noteim)");
      expect(deAnTask!.speaker_unstable).toBe(true);
      expect(deAnTask!.timestamp_sec).toBe(4);
      expect(deAnTask!.source_quote).toContain("cho em");

      // get_transcript buổi nhiễu: phân trang nhiều trang không mất/không lặp, gộp "C" + "ó thể" -> "Có thể", có speaker_notice
      const allNoisySegs: Array<{ speaker: string; start_sec: number; text: string; speaker_unstable?: boolean }> = [];
      let offset = 0;
      let pages = 0;
      let totalExpected = -1;
      while (true) {
        const pageData = parseToolJson(
          await sdk.callTool({
            name: "get_transcript",
            arguments: { session_id: noisySid, offset, limit_chars: 350 },
          }),
        );
        expect(pageData.content_notice).toBe(MCP_CONTENT_NOTICE);
        if (totalExpected < 0) totalExpected = pageData.total_segments as number;
        else expect(pageData.total_segments).toBe(totalExpected);

        const segs =
          (pageData.segments as Array<{ speaker: string; start_sec: number; text: string; speaker_unstable?: boolean }>) ??
          [];
        if (segs.some((s) => s.speaker_unstable === true)) {
          expect(pageData.speaker_notice).toBe(MCP_SPEAKER_UNSTABLE_NOTICE);
          // Rà bảo mật: speaker_notice là chuỗi tĩnh do code sinh, không chứa nội dung người dùng
          expect(String(pageData.speaker_notice)).not.toContain("đề án");
        }
        allNoisySegs.push(...segs);
        pages += 1;
        if (pageData.next_offset === null) break;
        offset = pageData.next_offset as number;
        expect(pages).toBeLessThan(30);
      }
      expect(pages).toBeGreaterThanOrEqual(2);
      expect(allNoisySegs.length).toBe(totalExpected);
      // Mảnh "C" + "ó thể đầu tư thêm đợt này" đã được gộp thành 1 đoạn nguyên vẹn
      expect(allNoisySegs.some((s) => s.text.includes("Có thể đầu tư thêm đợt này"))).toBe(true);
      expect(allNoisySegs.some((s) => s.speaker_unstable === true)).toBe(true);

      // search_notes trên buổi nhiễu -> hit transcript có speaker_unstable: true
      const searchNoisy = parseToolJson(
        await sdk.callTool({ name: "search_notes", arguments: { query: "đề án", limit: 10 } }),
      );
      const noisyHits =
        (searchNoisy.matches as Array<{ kind: string; session_id: string; speaker_unstable?: boolean }>) ?? [];
      expect(noisyHits.some((h) => h.kind === "transcript" && h.session_id === noisySid && h.speaker_unstable === true)).toBe(
        true,
      );

      // list_action_items: có cả mục buổi sạch (speaker_unstable: false) & buổi nhiễu (speaker_unstable: true) kèm owner c-me
      const listedActions = parseToolJson(
        await sdk.callTool({ name: "list_action_items", arguments: { status: "all" } }),
      );
      const listItems =
        (listedActions.items as Array<{
          session_id: string;
          text: string;
          owner: string | null;
          source_quote: string | null;
          timestamp_sec: number | null;
          speaker_unstable: boolean | null;
        }>) ?? [];
      const noisyListItem = listItems.find((i) => i.session_id === noisySid && i.text.includes("đề án"));
      expect(noisyListItem).toBeTruthy();
      expect(noisyListItem!.owner).toBe("Hoàng (chủ tài khoản Noteim)");
      expect(noisyListItem!.speaker_unstable).toBe(true);
      expect(noisyListItem!.timestamp_sec).toBe(4);
      expect(noisyListItem!.source_quote).toContain("cho em");

      const cleanListItem = listItems.find((i) => i.session_id === cleanSid);
      expect(cleanListItem).toBeTruthy();
      expect(cleanListItem!.owner).toBe("Hoàng (chủ tài khoản Noteim)");
      expect(cleanListItem!.speaker_unstable).toBe(false);
    } finally {
      await sdk.close().catch(() => undefined);
    }

    // 3. Việc 3 (App UI): buổi sạch không hiện banner / không hiện nhãn xác nhận người làm
    await page.goto(`/s/${cleanSid}`);
    await expect(page.getByRole("heading", { name: /Buổi sạch trao đổi căn hộ P1-13/ })).toBeVisible();
    await expect(page.getByTestId("speaker-overlap-banner")).toHaveCount(0);
    await page.getByRole("tab", { name: /Việc|Tasks/i }).click();
    await expect(page.getByTestId("task-assignee-uncertain")).toHaveCount(0);
    await expectNoOverflow(page);

    // Buổi nhiễu: hiện banner 1 dòng, tắt được & giữ trạng thái sau reload; tab Việc hiện "Cần xác nhận người làm"
    await page.goto(`/s/${noisySid}`);
    const overlapBanner = page.getByTestId("speaker-overlap-banner");
    await expect(overlapBanner).toBeVisible();
    await expect(overlapBanner).toContainText("nhiều người nói chồng nhau");
    await expectNoOverflow(page);

    await page.getByTestId("speaker-overlap-banner-dismiss").click();
    await expect(overlapBanner).toHaveCount(0);

    // Reload: banner vẫn đã tắt cho riêng buổi này
    await page.reload();
    await expect(page.getByRole("heading", { name: /Họp nhóm buổi sáng/ })).toBeVisible();
    await expect(page.getByTestId("speaker-overlap-banner")).toHaveCount(0);

    // Sang tab Việc: thấy nhãn "Cần xác nhận người làm" -> bấm mở TaskSheet -> bấm Lưu -> nhãn biến mất
    await page.getByRole("tab", { name: /Việc|Tasks/i }).click();
    const uncertainBadge = page.getByTestId("task-assignee-uncertain").first();
    await expect(uncertainBadge).toBeVisible();
    await expect(uncertainBadge).toContainText(/Cần xác nhận người làm|Confirm assignee/);
    const countBeforeSave = await page.getByTestId("task-assignee-uncertain").count();
    expect(countBeforeSave).toBeGreaterThanOrEqual(1);
    await expectNoOverflow(page);

    await uncertainBadge.click();
    // Bảng sửa việc sẵn có mở ra
    const saveBtn = page.getByRole("button", { name: /^Lưu$|^Save$/ });
    await expect(saveBtn).toBeVisible();
    await saveBtn.click();

    // Sau khi xác nhận/lưu, nhãn ở việc vừa xác nhận biến mất ngay và vẫn biến mất sau reload
    await expect(page.getByTestId("task-assignee-uncertain")).toHaveCount(countBeforeSave - 1);
    await page.reload();
    await page.getByRole("tab", { name: /Việc|Tasks/i }).click();
    await expect(page.getByTestId("task-assignee-uncertain")).toHaveCount(countBeforeSave - 1);
  });
});

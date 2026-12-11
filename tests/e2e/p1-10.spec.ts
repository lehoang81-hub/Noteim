/**
 * Kiểm thử E2E P1 Phase 1.10 — Biên bản họp mẫu Việt Nam (3 mẫu) + Xuất Word (.docx):
 * 1. Tạo biên bản 3 mẫu (agency, neighborhood, parents) -> tải Word -> giải nén ZIP kiểm word/document.xml hợp lệ;
 *    kiểm thêm tải Word chung cho summary & transcript + giao diện mobile/desktop không tràn ngang.
 * 2. Người khác gọi route tải -> 404 (chưa đăng nhập -> 401).
 * 3. Phiên đã xóa mềm -> 404.
 * 4. Hạn mức không lách được trên tài khoản demo (Free): tạo vượt trần -> 429 OUTPUT_QUOTA_EXCEEDED;
 *    xóa rồi tạo lại vẫn 429; 8 request song song trên buổi mới không vượt trần 3.
 * 5. Chạy song song 8 lần tạo biên bản giống hệt nhau trên demo-b (Pro): KHÔNG có 502 giả.
 */
import zlib from "node:zlib";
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
  await page.request.post("/api/data/me/intro", { data: { completed: true } });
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

  const bytes = Buffer.from("fake-webm-audio-for-p1-10");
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

  for (let i = 0; i < 6; i += 1) {
    const r = await request.post(`/api/sessions/${id}/process`, { data: {} });
    expect(r.status()).toBe(200);
    const body = (await r.json()) as { status?: string; stage?: string };
    if (body.status === "ready" || body.stage === "ready") break;
  }
  return id;
}

function extractDocumentXmlFromDocx(zipBuf: Buffer): string {
  let eocdOffset = -1;
  for (let i = zipBuf.length - 22; i >= Math.max(0, zipBuf.length - 65557); i -= 1) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  expect(eocdOffset).toBeGreaterThanOrEqual(0);
  const cdEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  let pos = zipBuf.readUInt32LE(eocdOffset + 16);

  for (let idx = 0; idx < cdEntries; idx += 1) {
    const method = zipBuf.readUInt16LE(pos + 10);
    const compSize = zipBuf.readUInt32LE(pos + 20);
    const nameLen = zipBuf.readUInt16LE(pos + 28);
    const extraLen = zipBuf.readUInt16LE(pos + 30);
    const commentLen = zipBuf.readUInt16LE(pos + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(pos + 42);
    const name = zipBuf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    if (name === "word/document.xml") {
      const lNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
      const lExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
      const compData = zipBuf.subarray(dataStart, dataStart + compSize);
      return method === 0 ? compData.toString("utf8") : zlib.inflateRawSync(compData).toString("utf8");
    }
    pos += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error("word/document.xml not found in docx");
}

test.describe("Remote P1-1.10: Biên bản họp mẫu Việt Nam & Xuất Word (.docx)", () => {
  test("1-3: Tạo biên bản 3 mẫu + tải Word (minutes/summary/transcript) + kiểm ZIP/XML + 401/404 người khác & phiên đã xóa + UI", async ({
    page,
    browser,
  }) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB + GEMINI_FAKE=1",
    );

    // 401 khi chưa đăng nhập
    const unauthCtx = await browser.newContext();
    expect(
      (await unauthCtx.request.get("/api/data/sessions/s-any/export/docx?kind=summary")).status(),
    ).toBe(401);
    await unauthCtx.close();

    // Dùng demo-b (Pro) để tạo đủ cả 3 mẫu trên cùng 1 buổi và kiểm UI
    await signInProvider(page, "demo-b");
    const sessionId = await createProcessedSession(page.request, `Họp giao ban quý III ${Date.now()}`);

    const templates = [
      { tpl: "agency" as const, marker: "BIÊN BẢN HỌP", extraUnit: "" },
      { tpl: "neighborhood" as const, marker: "Tổ dân phố số 05", extraUnit: "05" },
      { tpl: "parents" as const, marker: "BIÊN BẢN HỌP PHỤ HUYNH LỚP 5A", extraUnit: "5A" },
    ];

    for (const item of templates) {
      const createOut = await page.request.post(`/api/data/sessions/${sessionId}/outputs`, {
        data: {
          kind: "meeting_minutes",
          template: item.tpl,
          meta: {
            governing_body: "UBND QUẬN HỒNG BÀNG",
            organization: "UBND PHƯỜNG HOÀNG VĂN THỤ",
            document_number: "12/BB-UBND",
            locality: "Hải Phòng",
            extra_unit: item.extraUnit || null,
            school_year: item.tpl === "parents" ? "2026 - 2027" : null,
          },
        },
      });
      expect(createOut.status()).toBe(200);
      const created = (await createOut.json()) as { output: { id: string; status: string } };
      expect(created.output.status).toBe("ready");

      // Tải file Word biên bản
      const dl = await page.request.get(
        `/api/data/sessions/${sessionId}/export/docx?kind=minutes&outputId=${created.output.id}`,
      );
      expect(dl.status()).toBe(200);
      expect(dl.headers()["content-type"]).toContain(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      );
      expect(dl.headers()["cache-control"]).toContain("no-store");
      const cd = dl.headers()["content-disposition"] ?? "";
      expect(cd).toContain('filename="');
      expect(cd).toContain("filename*=UTF-8''");

      const xml = extractDocumentXmlFromDocx(await dl.body());
      expect(xml).toContain("CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM");
      expect(xml).toContain("Độc lập – Tự do – Hạnh phúc");
      expect(xml).toContain("THƯ KÝ");
      expect(xml).toContain(item.marker);
      expect(xml).not.toMatch(/\bnull\b/i);
      expect(xml).not.toMatch(/\bundefined\b/i);
    }

    // Tải Word chung cho summary & transcript
    for (const kind of ["summary", "transcript"] as const) {
      const dl = await page.request.get(`/api/data/sessions/${sessionId}/export/docx?kind=${kind}`);
      expect(dl.status()).toBe(200);
      const xml = extractDocumentXmlFromDocx(await dl.body());
      expect(xml).toContain("<w:document");
      expect(xml).toContain("Họp giao ban quý III");
    }

    // Kiểm UI tab Đầu ra + Tóm tắt + Lời không tràn ngang (390px & 1280px)
    await page.goto(`/s/${sessionId}`);
    await expect(page.getByTestId("summary-download-docx")).toBeVisible();
    await expectNoOverflow(page);

    await page.getByRole("tab", { name: "Đầu ra" }).click();
    await expect(page.getByTestId("minutes-section")).toBeVisible();
    await expect(page.getByTestId("minutes-output-card").first()).toBeVisible();
    await expect(page.getByTestId("minutes-ai-disclaimer").first()).toBeVisible();
    await expectNoOverflow(page);

    // 2. Người khác (demo) gọi route tải -> 404 (không lộ phiên tồn tại)
    const otherCtx = await browser.newContext();
    const otherPage = await otherCtx.newPage();
    await signInProvider(otherPage, "demo");
    expect(
      (await otherPage.request.get(`/api/data/sessions/${sessionId}/export/docx?kind=minutes`)).status(),
    ).toBe(404);
    expect(
      (await otherPage.request.get(`/api/data/sessions/${sessionId}/export/docx?kind=summary`)).status(),
    ).toBe(404);
    await otherCtx.close();

    // 3. Phiên đã xóa mềm -> 404
    expect((await page.request.delete(`/api/data/sessions/${sessionId}`)).status()).toBe(200);
    expect(
      (await page.request.get(`/api/data/sessions/${sessionId}/export/docx?kind=minutes`)).status(),
    ).toBe(404);
    expect(
      (await page.request.get(`/api/data/sessions/${sessionId}/export/docx?kind=transcript`)).status(),
    ).toBe(404);
  });

  test("4-5: Hạn mức Free không lách được (xóa-tạo lại & 8 song song) + 8 request song song giống nhau không có 502 giả", async ({
    page,
    browser,
  }) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB + GEMINI_FAKE=1",
    );

    // 4a. Tài khoản demo (Free, outputsPerSession = 3): tạo 3 lần khác mẫu -> lần 4 bị 429; xóa rồi tạo lại vẫn 429
    await signInProvider(page, "demo");
    const sQuota = await createProcessedSession(page.request, `Buổi kiểm hạn mức Free ${Date.now()}`);

    const r1 = await page.request.post(`/api/data/sessions/${sQuota}/outputs`, {
      data: { kind: "meeting_minutes", template: "agency" },
    });
    expect(r1.status()).toBe(200);
    const id1 = ((await r1.json()) as { output: { id: string } }).output.id;

    const r2 = await page.request.post(`/api/data/sessions/${sQuota}/outputs`, {
      data: { kind: "meeting_minutes", template: "neighborhood" },
    });
    expect(r2.status()).toBe(200);

    const r3 = await page.request.post(`/api/data/sessions/${sQuota}/outputs`, {
      data: { kind: "meeting_minutes", template: "parents" },
    });
    expect(r3.status()).toBe(200);

    // Lần 4 (kind khác để không dính cache) -> 429 OUTPUT_QUOTA_EXCEEDED
    const r4 = await page.request.post(`/api/data/sessions/${sQuota}/outputs`, {
      data: { kind: "action_items" },
    });
    expect(r4.status()).toBe(429);
    expect(((await r4.json()) as { error?: string }).error).toBe("OUTPUT_QUOTA_EXCEEDED");

    // Xóa đầu ra 1 rồi tạo lại -> KHÔNG lách được hạn mức, vẫn 429
    expect((await page.request.delete(`/api/data/sessions/${sQuota}/outputs/${id1}`)).status()).toBe(200);
    const rAfterDel = await page.request.post(`/api/data/sessions/${sQuota}/outputs`, {
      data: { kind: "meeting_minutes", template: "agency" },
    });
    expect(rAfterDel.status()).toBe(429);
    expect(((await rAfterDel.json()) as { error?: string }).error).toBe("OUTPUT_QUOTA_EXCEEDED");

    // 4b. 8 yêu cầu song song trên buổi mới của demo (Free): số lần gọi AI thật (cached=false) không bao giờ vượt trần 3
    const sRaceFree = await createProcessedSession(page.request, `Buổi đua Free ${Date.now()}`);
    const raceFree = await Promise.all(
      Array.from({ length: 8 }, () =>
        page.request.post(`/api/data/sessions/${sRaceFree}/outputs`, {
          data: { kind: "meeting_minutes", template: "agency" },
        }),
      ),
    );
    const freeStatuses = raceFree.map((r) => r.status());
    expect(freeStatuses.every((s) => s === 200 || s === 429)).toBeTruthy();
    const freeBodies = await Promise.all(
      raceFree.map((r) => r.json() as Promise<{ cached?: boolean; error?: string }>),
    );
    const nonCachedAiCalls = freeBodies.filter((b, i) => freeStatuses[i] === 200 && b.cached === false).length;
    expect(nonCachedAiCalls).toBeGreaterThanOrEqual(1);
    expect(nonCachedAiCalls).toBeLessThanOrEqual(3);

    // 5. 8 yêu cầu song song GIỐNG HỆT NHAU trên demo-b (Pro): KHÔNG có 502 giả
    const proCtx = await browser.newContext();
    const proPage = await proCtx.newPage();
    await signInProvider(proPage, "demo-b");
    const sRacePro = await createProcessedSession(proPage.request, `Buổi đua Pro ${Date.now()}`);

    const racePro = await Promise.all(
      Array.from({ length: 8 }, () =>
        proPage.request.post(`/api/data/sessions/${sRacePro}/outputs`, {
          data: { kind: "meeting_minutes", template: "agency" },
        }),
      ),
    );
    const proStatuses = racePro.map((r) => r.status());
    expect(proStatuses.filter((s) => s === 502).length).toBe(0);
    expect(proStatuses.every((s) => s === 200)).toBeTruthy();
    await proCtx.close();
  });
});

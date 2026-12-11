/**
 * Kiểm thử E2E P1 Phase 1.9 — Hỏi AI thư mục, Tìm kiếm gom & Thông báo Web Push (M5):
 * - A: folderAsk đếm nguyên tử (Free 429, Pro lỗi [fail] vẫn tính, 6 câu song song không 502
 *      và không vượt trần giờ, buổi trong thùng rác bị loại khỏi ngữ cảnh & danh sách thư mục).
 * - B: searchAll (< 2 ký tự trả rỗng, tìm hợp lệ khớp kết quả, trần 60 lần/phút -> 429).
 * - C: Web Push M5 (401/403/404, chống SSRF danh sách trắng, tối đa 5 thiết bị, gửi thật tới
 *      máy push giả cục bộ khi buổi done & failed, giải mã AES-128-GCM kiểm payload trung tính
 *      không lộ tiêu đề, phản hồi 410 tự xóa đăng ký, cài đặt /settings/thong-bao + ghi chú iOS 16.4,
 *      đăng xuất xóa đăng ký trên máy chủ).
 */
import crypto from "node:crypto";
import http from "node:http";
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

async function createAndProcessSession(
  request: APIRequestContext,
  title: string,
): Promise<{ id: string; status: string }> {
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

  const bytes = Buffer.from("fake-webm-audio-for-p1-09");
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

  let finalStatus = "processing";
  for (let i = 0; i < 6; i += 1) {
    const r = await request.post(`/api/sessions/${id}/process`, { data: {} });
    expect(r.status()).toBe(200);
    const body = (await r.json()) as { status?: string; stage?: string };
    finalStatus = body.status ?? body.stage ?? finalStatus;
    if (finalStatus === "ready" || finalStatus === "failed") break;
  }
  return { id, status: finalStatus };
}

/**
 * Giải mã payload Web Push chuẩn RFC 8291 (aes128gcm) để kiểm chứng nội dung
 * máy chủ thực sự gửi ra ngoài (không chứa tiêu đề buổi).
 */
function decryptAes128GcmPush(
  body: Buffer,
  uaPrivateKey: Buffer,
  uaPublicKey: Buffer,
  authSecret: Buffer,
): string {
  const salt = body.subarray(0, 16);
  const idLen = body.readUInt8(20);
  const asPublicKey = body.subarray(21, 21 + idLen);
  const ciphertext = body.subarray(21 + idLen);

  const ecdh = crypto.createECDH("prime256v1");
  ecdh.setPrivateKey(uaPrivateKey);
  const sharedSecret = ecdh.computeSecret(asPublicKey);

  const keyInfo = Buffer.concat([
    Buffer.from("WebPush: info\0", "utf8"),
    uaPublicKey,
    asPublicKey,
  ]);
  const ikm = Buffer.from(crypto.hkdfSync("sha256", sharedSecret, authSecret, keyInfo, 32));
  const cek = Buffer.from(
    crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0", "utf8"), 16),
  );
  const nonce = Buffer.from(
    crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0", "utf8"), 12),
  );

  const tag = ciphertext.subarray(ciphertext.length - 16);
  const enc = ciphertext.subarray(0, ciphertext.length - 16);
  const decipher = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(tag);
  const padded = Buffer.concat([decipher.update(enc), decipher.final()]);
  // Bỏ byte phân cách 0x02 và padding 0x00 ở cuối
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end -= 1;
  if (end >= 0 && padded[end] === 2) end -= 1;
  return padded.subarray(0, end + 1).toString("utf8");
}

test.describe("Remote P1-1.9: Hỏi AI thư mục, Tìm kiếm gom & Web Push M5", () => {
  test("A: folderAsk đếm nguyên tử (Free 429, lỗi vẫn tính, 6 câu song song không 502, loại buổi trong thùng rác)", async ({
    page,
    browser,
  }, testInfo) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB + GEMINI_FAKE=1",
    );

    // 401 khi chưa đăng nhập
    const unauthCtx = await browser.newContext();
    const unauthRes = await unauthCtx.request.post("/api/data/folders/f-none/chat", {
      data: { question: "Xin chào" },
    });
    expect(unauthRes.status()).toBe(401);
    await unauthCtx.close();

    // 1. Tài khoản Free ("demo") bị chặn bằng mã cố định
    await signInProvider(page, "demo");
    const freeFolderRes = await page.request.post("/api/data/folders", {
      data: { kind: "project", name: `Thư mục Free ${Date.now()}` },
    });
    expect(freeFolderRes.status()).toBe(200);
    const { folder: freeFolder } = (await freeFolderRes.json()) as { folder: { id: string } };
    const freeAsk = await page.request.post(`/api/data/folders/${freeFolder.id}/chat`, {
      data: { question: "Tổng hợp giúp tôi" },
    });
    expect(freeAsk.status()).toBe(429);
    const freeAskBody = (await freeAsk.json()) as { error?: string };
    expect(freeAskBody.error).toBe("quota_exceeded");

    // 2. Tài khoản Pro ("demo-b"): loại buổi thùng rác, lỗi vẫn tính, 6 câu song song không 502
    const proCtx = await browser.newContext();
    const proPage = await proCtx.newPage();
    await signInProvider(proPage, "demo-b");

    const sActive = await createAndProcessSession(proPage.request, `Buổi hoạt động ${Date.now()}`);
    const sTrashed = await createAndProcessSession(proPage.request, `Buổi thùng rác ${Date.now()}`);
    expect(sActive.status).toBe("ready");
    expect(sTrashed.status).toBe("ready");

    const folderRes = await proPage.request.post("/api/data/folders", {
      data: { kind: "project", name: `Dự án P19 ${Date.now()}`, session_ids: [sActive.id, sTrashed.id] },
    });
    expect(folderRes.status()).toBe(200);
    const { folder } = (await folderRes.json()) as { folder: { id: string } };

    // Chuyển sTrashed vào thùng rác
    expect((await proPage.request.delete(`/api/data/sessions/${sTrashed.id}`)).status()).toBe(200);

    // Danh sách buổi của thư mục không còn sTrashed
    const foldersListRes = await proPage.request.get("/api/data/folders");
    expect(foldersListRes.status()).toBe(200);
    const { folders: foldersList } = (await foldersListRes.json()) as {
      folders: Array<{ id: string; session_ids: string[] }>;
    };
    const currentFolder = foldersList.find((f) => f.id === folder.id);
    expect(currentFolder?.session_ids).toContain(sActive.id);
    expect(currentFolder?.session_ids).not.toContain(sTrashed.id);

    // Ngữ cảnh AI không chứa buổi trong thùng rác
    const inspectRes = await proPage.request.post(`/api/data/folders/${folder.id}/chat`, {
      data: { question: "[inspect-context] kiểm tra ngữ cảnh" },
    });
    expect(inspectRes.status()).toBe(200);
    const inspectBody = (await inspectRes.json()) as { message?: { text?: string } };
    expect(inspectBody.message?.text).toContain(sActive.id);
    expect(inspectBody.message?.text).not.toContain(sTrashed.id);

    // Câu hỏi lỗi AI ([fail]) trả 502 ai_failed và vẫn tính vào bộ đếm
    const failRes = await proPage.request.post(`/api/data/folders/${folder.id}/chat`, {
      data: { question: "[fail] mô phỏng lỗi AI" },
    });
    expect(failRes.status()).toBe(502);
    const failBody = (await failRes.json()) as { error?: string };
    expect(failBody.error).toBe("ai_unavailable");

    // 6 câu hỏi giống hệt nhau gửi SONG SONG: KHÔNG câu nào thành 502 (onConflictDoNothing)
    const concurrent6 = await Promise.all(
      Array.from({ length: 6 }, () =>
        proPage.request.post(`/api/data/folders/${folder.id}/chat`, {
          data: { question: "Tóm tắt chung của thư mục này?" },
        }),
      ),
    );
    const statuses6 = concurrent6.map((r) => r.status());
    expect(statuses6.every((s) => s === 200)).toBeTruthy();

    // Trên project desktop (chạy sau phone), bắn thêm 12 câu song song để kiểm chứng trần giờ Pro (20/giờ) không bị vượt
    if (testInfo.project.name === "desktop") {
      const burst = await Promise.all(
        Array.from({ length: 12 }, (_, idx) =>
          proPage.request.post(`/api/data/folders/${folder.id}/chat`, {
            data: { question: `Câu hỏi vượt trần ${idx}` },
          }),
        ),
      );
      const burstStatuses = burst.map((r) => r.status());
      const okCount = burstStatuses.filter((s) => s === 200).length;
      const limitedCount = burstStatuses.filter((s) => s === 429).length;
      // Tổng trước đó (phone 8 + desktop 8 = 16) -> chỉ tối đa 4 câu được qua trong tổng 20/giờ
      expect(okCount).toBeLessThanOrEqual(4);
      expect(limitedCount).toBeGreaterThanOrEqual(8);
    }

    await proCtx.close();
  });

  test("B: searchAll (< 2 ký tự trả rỗng, tìm kiếm hợp lệ, trần 60 lần/phút)", async ({
    page,
    browser,
  }, testInfo) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB",
    );

    // 401 chưa đăng nhập
    const unauthCtx = await browser.newContext();
    expect((await unauthCtx.request.get("/api/data/search?q=chung")).status()).toBe(401);
    await unauthCtx.close();

    await signInProvider(page, "demo");

    // < 2 ký tự trả rỗng ngay
    const shortRes = await page.request.get("/api/data/search?q=a");
    expect(shortRes.status()).toBe(200);
    const shortBody = (await shortRes.json()) as {
      sessions: unknown[];
      segments: unknown[];
      tasks: unknown[];
      has_more?: boolean;
    };
    expect(shortBody.sessions).toEqual([]);
    expect(shortBody.segments).toEqual([]);
    expect(shortBody.tasks).toEqual([]);
    expect(shortBody.has_more).toBe(false);

    // Tìm kiếm hợp lệ
    const validRes = await page.request.get("/api/data/search?q=chung");
    expect(validRes.status()).toBe(200);
    const validBody = (await validRes.json()) as {
      sessions: unknown[];
      segments: unknown[];
      tasks: unknown[];
    };
    expect(Array.isArray(validBody.sessions)).toBeTruthy();

    // Trần 60 lần/phút (kiểm trên desktop để không ảnh hưởng phone)
    if (testInfo.project.name === "desktop") {
      let got429 = false;
      for (let i = 0; i < 65; i += 1) {
        const r = await page.request.get(`/api/data/search?q=test${i}`);
        if (r.status() === 429) {
          const b = (await r.json()) as { error?: string };
          expect(b.error).toBe("rate_limited");
          got429 = true;
          break;
        }
        expect(r.status()).toBe(200);
      }
      expect(got429).toBeTruthy();
    }
  });

  test("C: Web Push M5 (401/403/404, SSRF, 5 thiết bị, gửi thật done/failed, payload trung tính, 410 xóa, UI & đăng xuất)", async ({
    page,
    browser,
  }) => {
    test.skip(
      !mode.databaseConfigured || !mode.authFake || mode.dataSource !== "remote",
      "Chạy ở chế độ remote + AUTH_FAKE + DB + VAPID",
    );

    // 401 chưa đăng nhập
    const unauthCtx = await browser.newContext();
    expect((await unauthCtx.request.get("/api/data/push-subscriptions")).status()).toBe(401);
    expect(
      (
        await unauthCtx.request.post("/api/data/push-subscriptions", {
          data: {
            endpoint: "https://fcm.googleapis.com/fcm/send/unauth",
            keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQ", auth: "tBHItJI5svbpez7KI4CCXg" },
          },
        })
      ).status(),
    ).toBe(401);
    expect(
      (
        await unauthCtx.request.delete(
          "/api/data/push-subscriptions/00000000-0000-4000-8000-000000000001",
        )
      ).status(),
    ).toBe(401);
    await unauthCtx.close();

    // Khởi chạy máy chủ push giả cục bộ
    const received: Array<{ path: string; body: Buffer }> = [];
    const pushServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(Buffer.from(c)));
      req.on("end", () => {
        const pathname = req.url ?? "/";
        received.push({ path: pathname, body: Buffer.concat(chunks) });
        if (pathname.includes("gone-410")) {
          res.writeHead(410);
          res.end("Gone");
          return;
        }
        res.writeHead(201);
        res.end("Created");
      });
    });
    await new Promise<void>((resolve) => pushServer.listen(0, "127.0.0.1", () => resolve()));
    const addr = pushServer.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    expect(port).toBeGreaterThan(0);

    try {
      await signInProvider(page, "demo");
      // Dọn đăng ký cũ của demo trước khi kiểm
      await page.request.delete("/api/data/push-subscriptions", { data: { all: true } });

      // Kiểm VAPID đang bật
      const initGet = await page.request.get("/api/data/push-subscriptions");
      expect(initGet.status()).toBe(200);
      const initData = (await initGet.json()) as { vapid_public_key: string; max_devices: number };
      expect(initData.vapid_public_key.length).toBeGreaterThan(20);
      expect(initData.max_devices).toBe(5);

      // Tạo cặp khóa P-256 thật cho trình duyệt giả
      const uaEcdh = crypto.createECDH("prime256v1");
      uaEcdh.generateKeys();
      const uaPub = uaEcdh.getPublicKey();
      const uaPriv = uaEcdh.getPrivateKey();
      const authSecret = crypto.randomBytes(16);
      const p256dhB64 = uaPub.toString("base64url");
      const authB64 = authSecret.toString("base64url");

      // 1. Chống SSRF: từ chối host ngoài danh sách trắng
      const blockedEndpoints = [
        "https://evil.example.com/push/1",
        "http://fcm.googleapis.com/fcm/send/http-not-allowed",
        "https://169.254.169.254/latest/meta-data/",
        "https://fcm.googleapis.com.evil.com/push",
      ];
      for (const badEp of blockedEndpoints) {
        const r = await page.request.post("/api/data/push-subscriptions", {
          data: { endpoint: badEp, keys: { p256dh: p256dhB64, auth: authB64 } },
        });
        expect(r.status()).toBe(400);
        const b = (await r.json()) as { error?: string };
        expect(b.error).toBe("endpoint_not_allowed");
      }

      // 2. Giới hạn 5 thiết bị + 403 người khác + 404 không tồn tại
      const createdIds: string[] = [];
      for (let i = 1; i <= 5; i += 1) {
        const r = await page.request.post("/api/data/push-subscriptions", {
          data: {
            endpoint: `https://fcm.googleapis.com/fcm/send/p19-cap-${Date.now()}-${i}`,
            keys: { p256dh: p256dhB64, auth: authB64 },
          },
        });
        expect(r.status()).toBe(201);
        const b = (await r.json()) as { subscription: { id: string } };
        createdIds.push(b.subscription.id);
      }
      // Thiết bị thứ 6 -> 409 push_limit_reached
      const sixth = await page.request.post("/api/data/push-subscriptions", {
        data: {
          endpoint: `https://fcm.googleapis.com/fcm/send/p19-cap-${Date.now()}-6`,
          keys: { p256dh: p256dhB64, auth: authB64 },
        },
      });
      expect(sixth.status()).toBe(409);
      expect(((await sixth.json()) as { error?: string }).error).toBe("push_limit_reached");

      // 403 khi demo-b cố xóa đăng ký của demo; 404 khi id không tồn tại
      const otherCtx = await browser.newContext();
      const otherPage = await otherCtx.newPage();
      await signInProvider(otherPage, "demo-b");
      expect(
        (await otherPage.request.delete(`/api/data/push-subscriptions/${createdIds[0]}`)).status(),
      ).toBe(403);
      expect(
        (
          await otherPage.request.delete(
            "/api/data/push-subscriptions/00000000-0000-4000-8000-000000000099",
          )
        ).status(),
      ).toBe(404);
      await otherCtx.close();

      // Dọn 5 thiết bị giả để đăng ký 2 thiết bị trỏ vào máy push cục bộ (ok + gone-410)
      await page.request.delete("/api/data/push-subscriptions", { data: { all: true } });

      const okEndpoint = `http://127.0.0.1:${port}/push/ok-1`;
      const goneEndpoint = `http://127.0.0.1:${port}/push/gone-410`;
      expect(
        (
          await page.request.post("/api/data/push-subscriptions", {
            data: { endpoint: okEndpoint, keys: { p256dh: p256dhB64, auth: authB64 } },
          })
        ).status(),
      ).toBe(201);
      expect(
        (
          await page.request.post("/api/data/push-subscriptions", {
            data: { endpoint: goneEndpoint, keys: { p256dh: p256dhB64, auth: authB64 } },
          })
        ).status(),
      ).toBe(201);

      // 3. Xử lý buổi thành công (done) -> gửi push trung tính KHÔNG lộ tiêu đề + tự xóa gone-410
      const secretTitleDone = `BI-MAT-TIEU-DE-DONE-${Date.now()}`;
      const doneSession = await createAndProcessSession(page.request, secretTitleDone);
      expect(doneSession.status).toBe("ready");

      const okDoneReq = received.find((r) => r.path === "/push/ok-1");
      expect(okDoneReq).toBeTruthy();
      const decryptedDone = decryptAes128GcmPush(okDoneReq!.body, uaPriv, uaPub, authSecret);
      const parsedDone = JSON.parse(decryptedDone) as { title: string; body: string; url: string };
      expect(parsedDone.body).toContain("Buổi ghi âm đã xử lý xong");
      expect(parsedDone.url).toBe(`/s/${doneSession.id}`);
      expect(decryptedDone).not.toContain(secretTitleDone);

      // Kiểm đăng ký 410 đã tự bị xóa khỏi DB
      const afterGoneRes = await page.request.get("/api/data/push-subscriptions");
      const afterGone = (await afterGoneRes.json()) as { subscriptions: Array<{ endpoint: string }> };
      expect(afterGone.subscriptions.map((s) => s.endpoint)).toEqual([okEndpoint]);

      // 4. Xử lý buổi thất bại (failed) -> gửi push trung tính báo lỗi, KHÔNG lộ tiêu đề
      received.length = 0;
      const secretTitleFail = `BI-MAT-FAIL-${Date.now()} [failrun]`;
      const failSession = await createAndProcessSession(page.request, secretTitleFail);
      expect(failSession.status).toBe("failed");

      const okFailReq = received.find((r) => r.path === "/push/ok-1");
      expect(okFailReq).toBeTruthy();
      const decryptedFail = decryptAes128GcmPush(okFailReq!.body, uaPriv, uaPub, authSecret);
      const parsedFail = JSON.parse(decryptedFail) as { title: string; body: string; url: string };
      expect(parsedFail.body).toContain("Buổi ghi âm xử lý lỗi");
      expect(parsedFail.url).toBe(`/s/${failSession.id}`);
      expect(decryptedFail).not.toContain("BI-MAT-FAIL");

      // 5. Giao diện Cài đặt > Thông báo + ghi chú iPhone (iOS 16.4+) + không tràn ngang
      await page.goto("/settings/thong-bao");
      await expect(page.getByTestId("push-settings").filter({ visible: true })).toBeVisible();
      await expect(page.getByTestId("push-ios-note").filter({ visible: true })).toContainText("iOS 16.4");
      await expectNoOverflow(page);

      // 6. Đăng xuất xóa đăng ký trên máy chủ
      await page.evaluate((ep) => {
        window.localStorage.setItem("noteim-push-endpoint", ep);
      }, okEndpoint);
      await page.goto("/settings/tai-khoan");
      await page.getByRole("button", { name: "Đăng xuất" }).filter({ visible: true }).click();
      await page.waitForTimeout(800);

      // Đăng nhập lại kiểm danh sách đã rỗng
      await signInProvider(page, "demo");
      const afterSignOut = (await (
        await page.request.get("/api/data/push-subscriptions")
      ).json()) as { subscriptions: Array<{ endpoint: string }> };
      expect(afterSignOut.subscriptions.some((s) => s.endpoint === okEndpoint)).toBe(false);
    } finally {
      pushServer.close();
    }
  });
});

import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { onboard, setDebugFlags } from "./helpers";

/*
 * P0 Phase 0.1 — Nền:
 * 1. Font tự host (@fontsource): không gọi ra fonts.googleapis.com / fonts.gstatic.com.
 * 2. Cài đặt gói: cảnh báo ở 80% và 100% hạn mức phút tháng.
 * 3. Màn ghi âm khi hết hạn mức tháng: hiện cảnh báo rõ nhưng VẪN cho ghi
 *    (chặn ở bước xử lý AI, không chặn lúc ghi để không mất bản ghi).
 * 4. Modal đồng ý điều khoản bắt buộc (không đóng được bằng Escape, phải tick
 *    xác nhận mới bấm đồng ý được).
 * 5. Chế độ remote (khi có DB + AUTH_FAKE + R2_FAKE + SONIOX_FAKE + GEMINI_FAKE):
 *    - Tài khoản mới (demo-new) bắt buộc đồng ý điều khoản qua API thật; tải
 *      lại trang không hiện lại.
 *    - Hạn mức phút tháng phía máy chủ: đủ → qua, vượt → 429 MONTHLY_QUOTA_EXCEEDED
 *      kèm { usedMinutes, limitMinutes, resetAt }, 2 request đồng thời không vượt trần.
 */

type Mode = {
  dataSource: string;
  databaseConfigured: boolean;
  authFake: boolean;
  r2: boolean;
  r2Fake: boolean;
  sonioxFake: boolean;
  geminiFake: boolean;
};

test.use({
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

let mode: Mode;

test.beforeAll(async ({ request }) => {
  const res = await request.get("/api/data/mode");
  mode = (await res.json()) as Mode;
});

function canRunRemote(): boolean {
  return (
    mode.dataSource === "remote" &&
    mode.databaseConfigured &&
    mode.authFake &&
    mode.r2 &&
    mode.sonioxFake &&
    mode.geminiFake
  );
}

test("Font tự host: mở trang không gửi request tới Google Fonts", async ({ page }) => {
  const googleFontReqs: string[] = [];
  page.on("request", (req) => {
    const url = req.url();
    if (url.includes("fonts.googleapis.com") || url.includes("fonts.gstatic.com")) {
      googleFontReqs.push(url);
    }
  });
  await onboard(page);
  expect(googleFontReqs).toEqual([]);
});

test("Cài đặt gói: hiện thanh hạn mức và cảnh báo ở 80% và 100%", async ({ page }) => {
  await onboard(page);
  await page.goto("/settings/goi-dich-vu");
  await expect(page.locator('[role="progressbar"]:visible')).toBeVisible();

  await setDebugFlags(page, { quotaNear80: true, quotaOut: false });
  await expect(page.locator("p:visible", { hasText: /85% hạn mức phút tháng này/ })).toBeVisible();

  await setDebugFlags(page, { quotaNear80: false, quotaOut: true });
  await expect(page.locator("p:visible", { hasText: /đã dùng hết hạn mức phút tháng này/i })).toBeVisible();
});

test("Màn ghi âm khi hết hạn mức tháng: hiện cảnh báo rõ nhưng không chặn ghi", async ({ page }) => {
  await onboard(page);
  await setDebugFlags(page, { quotaOut: true });
  await page.goto("/record");
  await expect(page.getByText(/hết hạn mức phút tháng này/i)).toBeVisible();
  // Không hiện sheet chặn ghi cũ ("Đã hết hạn mức tháng này")
  await expect(page.getByRole("heading", { name: "Đã hết hạn mức tháng này" })).toHaveCount(0);
});

test("Modal đồng ý điều khoản: chặn thoát bằng Escape, chỉ bấm được sau khi tick", async ({ page }) => {
  await onboard(page);
  await setDebugFlags(page, { termsRequired: true });

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Điều khoản sử dụng và quyền riêng tư")).toBeVisible();

  // Bấm Escape không đóng được modal
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();

  const acceptBtn = dialog.getByRole("button", { name: "Tôi đồng ý và tiếp tục" });
  await expect(acceptBtn).toBeDisabled();

  await dialog.getByRole("checkbox").check();
  await expect(acceptBtn).toBeEnabled();
  await acceptBtn.click();
  await expect(dialog).toBeHidden();
});

/* ---------- Nhóm remote: kiểm API thật trên DB + khóa hàng đồng thời ---------- */

async function signInProvider(page: Page, providerId: "demo" | "demo-new") {
  const csrfRes = await page.request.get("/api/auth/csrf");
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
  const res = await page.request.post(`/api/auth/callback/${providerId}`, {
    form: { csrfToken, json: "true", callbackUrl: "/" },
  });
  expect(res.ok()).toBeTruthy();
}

async function createAndUploadAudio(
  request: APIRequestContext,
  title: string,
  durationSec: number,
): Promise<string> {
  const createRes = await request.post("/api/data/sessions", {
    data: {
      kind: "recording",
      draft: {
        title,
        template_id: "tpl-realestate",
        primary_language: "vi",
        duration_sec: durationSec,
        notes: [],
        bookmarks: [],
        photos: [],
        levels: [0.2, 0.4, 0.3, 0.5],
      },
    },
  });
  expect(createRes.status()).toBe(200);
  const { id: sid } = (await createRes.json()) as { id: string };

  const bytes = Buffer.from("fake-audio-bytes-for-p0-01");
  const presignRes = await request.post("/api/audio/presign", {
    data: { session_id: sid, content_type: "audio/webm", size: bytes.length },
  });
  expect(presignRes.status()).toBe(200);
  const { upload_url } = (await presignRes.json()) as { upload_url: string };

  const putRes = await request.put(upload_url, {
    headers: { "content-type": "audio/webm" },
    data: bytes,
  });
  expect(putRes.ok()).toBeTruthy();

  const completeRes = await request.post("/api/audio/complete", {
    data: { session_id: sid, content_type: "audio/webm", size: bytes.length },
  });
  expect(completeRes.status()).toBe(200);
  return sid;
}

test.describe("Remote P0-0.1: đồng ý điều khoản + hạn mức phút tháng phía máy chủ", () => {
  test("Tài khoản mới bắt buộc đồng ý điều khoản qua API thật", async ({ page }) => {
    test.skip(!canRunRemote(), "Cần chế độ remote + DB + AUTH_FAKE");
    await signInProvider(page, "demo-new");

    const meBefore = (await (await page.request.get("/api/data/me")).json()) as {
      terms?: { accepted: boolean; terms_version: string; privacy_version: string };
    };
    // Nếu lần chạy trước chưa xóa demo-new, xóa tài khoản rồi đăng nhập lại để kiểm từ đầu
    if (meBefore.terms?.accepted) {
      await page.request.delete("/api/data/me");
      await signInProvider(page, "demo-new");
    }

    const meFresh = (await (await page.request.get("/api/data/me")).json()) as {
      terms?: { accepted: boolean };
    };
    expect(meFresh.terms?.accepted).toBe(false);

    await page.goto("/welcome");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: "Tôi đồng ý và tiếp tục" }).click();
    await expect(dialog).toBeHidden({ timeout: 10_000 });

    const meAfter = (await (await page.request.get("/api/data/me")).json()) as {
      terms?: { accepted: boolean; accepted_at: string | null };
    };
    expect(meAfter.terms?.accepted).toBe(true);
    expect(meAfter.terms?.accepted_at).toBeTruthy();

    // Tải lại trang không hiện lại modal
    await page.reload();
    await page.waitForTimeout(800);
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // Dọn tài khoản demo-new sau bài kiểm
    expect((await page.request.delete("/api/data/me")).status()).toBe(200);
  });

  test("Hạn mức phút tháng (Free 180p): vượt trả 429 MONTHLY_QUOTA_EXCEEDED và 2 request đồng thời không vượt trần", async ({
    page,
  }) => {
    test.skip(!canRunRemote(), "Cần chế độ remote + DB + AUTH_FAKE + R2_FAKE + SONIOX_FAKE + GEMINI_FAKE");
    await signInProvider(page, "demo");

    const created: string[] = [];
    try {
      // Tạo 2 buổi 75 phút (= 150 phút đã dùng trong tháng, còn 30 phút)
      for (const label of ["P0-01 buổi 75p A", "P0-01 buổi 75p B"]) {
        const res = await page.request.post("/api/data/sessions", {
          data: {
            kind: "recording",
            draft: {
              title: label,
              template_id: "tpl-realestate",
              primary_language: "vi",
              duration_sec: 75 * 60,
              notes: [],
              bookmarks: [],
              photos: [],
              levels: [0.2, 0.3],
            },
          },
        });
        expect(res.status()).toBe(200);
        const { id } = (await res.json()) as { id: string };
        created.push(id);
      }

      // Buổi 35 phút (150 + 35 = 185 > 180) → process phải trả 429 MONTHLY_QUOTA_EXCEEDED
      const overId = await createAndUploadAudio(page.request, "P0-01 vượt 35p", 35 * 60);
      created.push(overId);
      // Nếu complete đã tự đẩy sang failed, thử lại để kiểm thẳng mã 429 từ route process
      await page.request.post(`/api/data/sessions/${overId}/processing`, { data: { action: "retry" } });
      const overRes = await page.request.post(`/api/sessions/${overId}/process`, { data: {} });
      expect(overRes.status()).toBe(429);
      const overJson = (await overRes.json()) as {
        error: string;
        usedMinutes: number;
        limitMinutes: number;
        resetAt: string;
      };
      expect(overJson.error).toBe("MONTHLY_QUOTA_EXCEEDED");
      expect(overJson.limitMinutes).toBe(180);
      expect(overJson.usedMinutes).toBeGreaterThanOrEqual(150);
      expect(overJson.resetAt).toBeTruthy();

      // Dọn buổi vượt trước khi kiểm đồng thời
      await page.request.delete(`/api/data/sessions/${overId}`);
      created.pop();

      // 2 buổi 20 phút đồng thời khi còn 30 phút: tạo + tải băng trước
      const c1 = await createAndUploadAudio(page.request, "P0-01 đồng thời 20p A", 20 * 60);
      const c2 = await createAndUploadAudio(page.request, "P0-01 đồng thời 20p B", 20 * 60);
      created.push(c1, c2);
      // Đặt lại về queued nếu complete background chưa xong/đã chạy
      const [s1, s2] = await Promise.all([
        page.request.post(`/api/sessions/${c1}/process`, { data: {} }),
        page.request.post(`/api/sessions/${c2}/process`, { data: {} }),
      ]);
      const statuses = [s1.status(), s2.status()].sort((a, b) => a - b);
      // Tổng 2 buổi là 40p > 30p còn lại → không bao giờ cả 2 cùng qua (tối đa 1 cái 200)
      expect(statuses.filter((st) => st === 200).length).toBeLessThanOrEqual(1);
      // Kiểm tra hạn mức sau khi chạy không vượt 180 phút
      const meAfter = (await (await page.request.get("/api/data/me")).json()) as {
        quota: { minutes_used: number; minutes_limit: number };
      };
      expect(meAfter.quota.minutes_used).toBeLessThanOrEqual(meAfter.quota.minutes_limit);
    } finally {
      for (const sid of created) {
        await page.request.delete(`/api/data/sessions/${sid}`).catch(() => {});
      }
    }
  });
});

/**
 * fix/db-treo — e2e các trạng thái "dữ liệu chưa tải" không lỡ người dùng.
 * Chạy trên nguồn mock (không cần DB, không cần đăng nhập):
 *
 * A. Màn Nhập file: hạn mức chưa về (cờ slow, mỗi lần đọc mock chậm 3 giây)
 *    thì hiện "Đang tải hạn mức tháng…", KHÔNG hiện banner "còn 0 phút" cũ,
 *    nút Tóm tắt khóa tới khi có dữ liệu hạn mức thật.
 * B. Thư viện: lỗi tải (cờ failLoad) hiện lỗi + Thử lại thay vì khung xám mãi.
 *
 * Boot màn ghi (hạn chờ 8 giây) và hạn chờ 10 giây của thư viện không ép
 * được trên mock (cờ slow chỉ chậm 3 giây) — kiểm bằng unit + đọc tay, ghi
 * rõ trong báo cáo PR.
 */
import { expect, test } from "@playwright/test";

import { setDebugFlags } from "./helpers";

test.use({
  launchOptions: {
    executablePath: process.env.PW_CHROMIUM_PATH || undefined,
    args: ["--disable-dev-shm-usage", "--autoplay-policy=no-user-gesture-required"],
  },
});

/** WAV PCM 8 kHz mono 16-bit toàn im lặng, đủ metadata để thẻ audio đọc thời lượng. */
function wavBuffer(seconds: number): Buffer {
  const sampleRate = 8000;
  const bitsPerSample = 16;
  const channels = 1;
  const dataSize = sampleRate * seconds * channels * (bitsPerSample / 8);
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); // kích thước chunk fmt
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * channels * (bitsPerSample / 8), 28);
  buf.writeUInt16LE(channels * (bitsPerSample / 8), 32);
  buf.writeUInt16LE(bitsPerSample, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

test("Nhập file: hạn mức chưa tải thì hiện Đang tải, không hiện 0 phút, nút khóa", async ({ page }) => {
  await page.goto("/");
  await setDebugFlags(page, { slow: true });
  await page.goto("/import");

  await page.setInputFiles('input[type="file"]', {
    name: "buoi-treo-2s.wav",
    mimeType: "audio/wav",
    buffer: wavBuffer(2),
  });

  // Trong cửa sổ chậm (mỗi lần đọc mock chậm 3 giây): hạn mức chưa về
  await expect(page.getByTestId("import-quota-loading")).toBeVisible({ timeout: 3_000 });
  // Không bao giờ hiện banner "còn lại (0 phút)" — hành vi cũ sai khi hạn mức chưa tải
  await expect(page.getByText(/còn lại \(0 phút\)/)).toHaveCount(0);
  const startBtn = page.getByRole("button", { name: "Tóm tắt file này" });
  await expect(startBtn).toBeDisabled();

  // Hạn mức về rồi: chữ "Đang tải" biến mất, nút mở (mẫu mặc định đã chọn)
  await expect(page.getByTestId("import-quota-loading")).toBeHidden({ timeout: 15_000 });
  await expect(startBtn).toBeEnabled({ timeout: 15_000 });
  await expect(page.getByText(/còn lại \(0 phút\)/)).toHaveCount(0);
});

test("Thư viện: lỗi tải hiện lỗi + Thử lại thay vì khung xám mãi", async ({ page }) => {
  await page.goto("/");
  await setDebugFlags(page, { failLoad: true });
  await page.goto("/");
  await expect(page.getByText("Chưa tải được thư viện.")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Thử lại" }).first()).toBeVisible();
});

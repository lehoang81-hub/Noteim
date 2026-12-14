import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * P-IMP — nhập file ghi âm THẬT (thay thế bản nhập giả đã gây nhầm cho người
 * dùng thật ngày 14/12).
 *
 * Máy chủ phải chạy với R2_FAKE=1 + SONIOX_FAKE=1 + GEMINI_FAKE=1 + AUTH_FAKE
 * + NEXTAUTH_URL + DATABASE_URL (khuôn c1-audio/c1-asr). Kết quả chép lời/
 * tóm tắt là CỐ ĐỊNH (lib/data/server/soniox.ts FAKE_LINES + summarize.ts
 * fakeSummaryPlan) nên đối chiếu được: buổi nhập PHẢI có bản chép giả định +
 * tóm tắt giả định, tuyệt đối KHÔNG có nội dung mẫu buildSessionContent.
 *
 * Các bài:
 * 1. UI: chọn file wav thật trên màn /import → "Tóm tắt file này" → buổi chờ
 *    âm thanh (bước "Đã nhận file", băng "Đang tải lên" → "Đã lưu băng ghi an
 *    toàn" = presign + PUT + complete đã chạy thật). Phần luồng ASR đẩy tiếp
 *    bằng API như c1-asr (máy e2e yếu, PGlite tuần tự — màn processing tự dò
 *    có thể chậm hơn thời gian cho phép), rồi đối chiếu bản chép có mốc giây
 *    từng câu + tóm tắt giả định, không nội dung mẫu.
 * 2. API: buổi nhập KHÔNG tải file → sau quá 8 giây của luồng mockup cũ vẫn
 *    "processing" bước 1, awaiting_audio=true, tóm tắt RỖNG (c1-remote kiểm
 *    lại ý này; đây là bài đầy đủ kèm dọn buổi).
 */

type Mode = {
  dataSource: string;
  databaseConfigured: boolean;
  authFake: boolean;
  r2: boolean;
  r2Fake: boolean;
};

let mode: Mode;

test.beforeAll(async ({ request }) => {
  const res = await request.get("/api/data/mode");
  mode = (await res.json()) as Mode;
});

function canRun(): boolean {
  return mode.dataSource === "remote" && mode.databaseConfigured && mode.authFake && mode.r2;
}

async function dangNhapDemo(page: Page) {
  await page.goto("/login");
  const btn = page.getByRole("button", { name: /Đăng nhập thử/ }).first();
  await expect(btn).toBeVisible();
  await Promise.all([page.waitForURL((u) => u.pathname === "/"), btn.click()]);
  await page.goto("/welcome");
  const skip = page.getByRole("button", { name: /Bỏ qua|Skip|건너뛰기/ });
  await expect(skip).toBeVisible();
  await Promise.all([page.waitForURL((u) => u.pathname === "/"), skip.click()]);
}

/** WAV PCM 16-bit mono hợp lệ — trình duyệt đọc được thời lượng bằng thẻ audio. */
function taoWav(seconds: number, sampleRate = 8000): Buffer {
  const samples = Math.round(seconds * sampleRate);
  const dataSize = samples * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write("RIFF", 0, "ascii");
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8, "ascii");
  buffer.write("fmt ", 12, "ascii");
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36, "ascii");
  buffer.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < samples; i++) {
    buffer.writeInt16LE(Math.round(Math.sin((i * 2 * Math.PI * 440) / sampleRate) * 12000), 44 + i * 2);
  }
  return buffer;
}

type ProcessState = { status?: string; step?: number; asr_stage?: string | null; error?: string };

/** GET processing có thử lại: máy e2e yếu DB chậm, một lần gọi có thể lỗi giữa chừng. */
async function docTrangThai(request: APIRequestContext, sessionId: string): Promise<ProcessState> {
  let last: ProcessState = {};
  for (let i = 0; i < 8; i++) {
    const res = await request.get(`/api/data/sessions/${sessionId}/processing`);
    last = (await res.json()) as ProcessState;
    if (typeof last.status === "string") return last;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return last;
}

type DetailShape = {
  detail: {
    status: string;
    awaiting_audio?: boolean;
    executive_summary: string;
    topics: unknown[];
    audio_url: string | null;
    duration_sec: number;
  };
};

test.describe("P-IMP nhập file thật", () => {
  test.skip(() => !canRun(), "Cần server chạy với R2_FAKE=1 + SONIOX_FAKE=1 + GEMINI_FAKE=1 + AUTH_FAKE + DATABASE_URL");

  test("màn Nhập: file wav được tải lên thật và cho bản chép giả định, không nội dung mẫu", async ({ page }) => {
    test.setTimeout(300_000); // máy e2e yếu + PGlite tuần tự: từng bước ASR có thể chậm
    await dangNhapDemo(page);
    await page.goto("/import");

    await page.setInputFiles('input[type="file"]', {
      name: "hop-khach.wav",
      mimeType: "audio/wav",
      buffer: taoWav(3),
    });

    // Đủ điều kiện: thời lượng đọc xong + hạn mức về + mẫu mặc định đã chọn
    const startBtn = page.getByRole("button", { name: "Tóm tắt file này" });
    await expect(startBtn).toBeEnabled({ timeout: 30_000 });

    await Promise.all([page.waitForURL(/\/s\/s-new-[^/]+\/processing/), startBtn.click()]);
    const sessionId = /\/s\/([^/]+)\//.exec(page.url())?.[1] as string;

    // Nhãn bước của luồng NHẬP (không phải "Đã lưu bản ghi âm" của ghi âm)
    await expect(page.getByText("Đã nhận file").first()).toBeVisible();

    // Băng tải lên THẬT: presign → PUT → complete xong mới hiện "Đã lưu băng
    // ghi an toàn" (kho giả PUT tức thì; complete đi qua máy chủ có thể chậm)
    await expect(page.getByText("Đã lưu băng ghi an toàn")).toBeVisible({ timeout: 120_000 });

    // Rời màn processing để ngừng vòng dò 1,6 giây — PGlite e2e tuần tự hóa
    // một kết nối, vòng dò dồn hàng đợi làm truy vấn hạn mức chết chờ. Phần
    // sau đẩy luồng bằng API như c1-asr (cùng luồng C1-05 của buổi có băng).
    await page.goto("/");

    // Phần sau không phụ thuộc màn hình tự dò: đẩy luồng bằng API như c1-asr.
    // Buổi có băng thật nên driveProcess chạy đúng luồng C1-05 của ghi âm.
    // Máy e2e yếu DB chậm: một lượt đẩy có thể 500 tạm thời — thử lại tiếp,
    // chỉ kết luận khi hết số lượt hoặc gặp trạng thái cuối.
    let state: ProcessState = {};
    for (let i = 0; i < 60; i++) {
      const res = await page.request.post(`/api/sessions/${sessionId}/process`, { data: {} });
      if (res.status() === 200) {
        state = (await res.json()) as ProcessState;
        if (state.status !== "processing") break;
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
    expect(state.status).toBe("ready");

    // Qua API: có băng thật (presign + complete đã chạy), không còn chờ,
    // tóm tắt là bản GEMINI_FAKE cố định — KHÔNG phải nội dung mẫu
    const detail = (await (await page.request.get(`/api/data/sessions/${sessionId}`)).json()) as DetailShape;
    expect(detail.detail.status).toBe("ready");
    expect(detail.detail.awaiting_audio).toBeUndefined();
    expect(detail.detail.audio_url ?? "").toContain("/api/audio/");
    expect(detail.detail.duration_sec).toBeGreaterThanOrEqual(2);
    expect(detail.detail.executive_summary.startsWith("Khách cần vay 50% giá trị căn hộ")).toBe(true);

    // Bản chép Soniox giả định: từng câu có mốc thời gian (yêu cầu đo thật của chủ dự án)
    const transcript = (await (await page.request.get(`/api/data/sessions/${sessionId}/transcript`)).json()) as {
      transcript: Array<{ start_sec: number; end_sec: number; text: string; speaker: string }>;
    };
    expect(transcript.transcript.length).toBeGreaterThan(0);
    for (const seg of transcript.transcript) {
      expect(typeof seg.start_sec).toBe("number");
      expect(seg.text.length).toBeGreaterThan(0);
    }
    expect(
      transcript.transcript.some((s) =>
        s.text.includes("bảng tính vay 50% giá trị căn hộ"),
      ),
    ).toBe(true);
  });

  test("buổi nhập không tải file: quá 8 giây vẫn chờ, tóm tắt rỗng, không nội dung mẫu", async ({ page }) => {
    test.setTimeout(120_000);
    await dangNhapDemo(page);
    const res = await page.request.post("/api/data/sessions", {
      data: {
        kind: "import",
        input: { file_name: "cho-tai-len.m4a", duration_sec: 65, template_id: "tpl-realestate", language: "vi" },
      },
    });
    expect(res.status()).toBe(200);
    const { id } = (await res.json()) as { id: string };

    // Vượt quá 5 bước × 1,6 giây của luồng mockup cũ
    await page.waitForTimeout(10_000);
    const proc = await docTrangThai(page.request, id);
    expect(proc.status).toBe("processing");
    expect(proc.step).toBe(1);

    const detail = (await (await page.request.get(`/api/data/sessions/${id}`)).json()) as DetailShape;
    expect(detail.detail.status).toBe("processing");
    expect(detail.detail.awaiting_audio).toBe(true);
    expect(detail.detail.executive_summary).toBe("");
    expect(detail.detail.topics.length).toBe(0);
    expect(detail.detail.audio_url).toBeNull();

    // Dọn: không chiếm hạn mức tháng của các bài sau
    await page.request.delete(`/api/data/sessions/${id}`);
  });
});

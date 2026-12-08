import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { validateCleanSegment } from "../../lib/data/server/clean-validator";
import { buildMermaidFromTree, sanitizeMermaidLabel } from "../../lib/mindmap/tree";
import { onboard, setDebugFlags } from "./helpers";

/*
 * P0 Phase 0.2 — Bản gọn thật (P0-04) và sơ đồ tư duy theo yêu cầu (P0-05):
 * 1. Bộ kiểm tra xác định (clean-validator): mọi con số và tên riêng trong bản
 *    gọn phải xuất hiện trong bản gốc; sai một điểm → trả về bản gốc.
 * 2. Bộ dựng Mermaid bằng code xác định: làm sạch nhãn, không cho chèn lệnh.
 * 3. UI tab Lời: nút Sao chép, chuyển Gốc/Gọn rõ ràng, ghi chú AI ở Bản gọn.
 * 4. UI tab Hình: không tự nạp sơ đồ từ fixture; bấm nút Tạo sơ đồ tư duy → vẽ
 *    Mermaid + chuyển xem dạng dàn ý; khi lỗi hiện dàn ý dự phòng.
 * 5. Chế độ remote (DB + AUTH_FAKE + R2_FAKE + SONIOX_FAKE + GEMINI_FAKE):
 *    - Bản gọn sinh gộp trong bước tóm tắt (text_clean !== text), giữ nguyên
 *      đoạn người dùng đã sửa (edited = true).
 *    - Sơ đồ tư duy theo yêu cầu: tạo lần 1 (cached: false), gọi lại cùng nội
 *      dung (cached: true, không trừ lượt), đổi nội dung chạm trần gói Free
 *      (3 lượt) → 429 mindmap_quota_exceeded; [failmap] → 502 + dàn ý dự phòng.
 */

type Mode = {
  dataSource: string;
  databaseConfigured: boolean;
  authFake: boolean;
  r2: boolean;
  sonioxFake: boolean;
  geminiFake: boolean;
};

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

/* ---------- 1. Kiểm tra xác định (clean-validator & Mermaid builder) ---------- */

test("Validator bản gọn: chấp nhận câu gọn đúng số/tên riêng, từ chối khi sai số hoặc bịa tên riêng", () => {
  const orig = "Ừ em, anh thấy lãi suất 8% năm cao quá, ngân sách nhà anh tối đa 4,2 tỷ ở Imperia Lê Chân thôi.";
  const good = "Anh thấy lãi suất 8% năm cao quá, ngân sách tối đa 4,2 tỷ ở Imperia Lê Chân.";
  expect(validateCleanSegment(orig, good)).toEqual({ ok: true, text: good });

  // Tự sửa câu: bỏ số nhầm (3 tỷ), giữ số cuối (4,2 tỷ) → hợp lệ
  const selfCorr = validateCleanSegment(
    "Ngân sách khoảng 3 tỷ, à nhầm, 4,2 tỷ nhé.",
    "Ngân sách khoảng 4,2 tỷ.",
  );
  expect(selfCorr.ok).toBe(true);

  // Sai số liệu (4,2 → 4,5) → từ chối, trả bản gốc
  const badNum = validateCleanSegment(
    orig,
    "Anh thấy lãi suất 8% năm cao quá, ngân sách tối đa 4,5 tỷ ở Imperia Lê Chân.",
  );
  expect(badNum.ok).toBe(false);
  expect(badNum.text).toBe(orig);

  // Bịa tên riêng (Imperia → Vinhomes) → từ chối, trả bản gốc
  const badName = validateCleanSegment(
    orig,
    "Anh thấy lãi suất 8% năm cao quá, ngân sách tối đa 4,2 tỷ ở Vinhomes Lê Chân.",
  );
  expect(badName.ok).toBe(false);
  expect(badName.text).toBe(orig);

  // Rỗng → từ chối, trả bản gốc
  expect(validateCleanSegment(orig, "   ").ok).toBe(false);
});

test("Bộ dựng Mermaid bằng code: làm sạch ký tự phá cú pháp và sinh flowchart LR hợp lệ", () => {
  expect(sanitizeMermaidLabel('Chủ đề "A" --> [B] <script>alert(1)</script>')).not.toMatch(/["[\]<>]|-->/);
  const code = buildMermaidFromTree({
    root: "Họp dự án Imperia",
    branches: [
      { label: "Ngân sách 4,2 tỷ", children: [{ label: "Vay 50%" }, { label: "Lãi suất 7%" }] },
      { label: "Lịch hẹn", children: [{ label: "Đặt cọc 15/11" }] },
    ],
  });
  expect(code.startsWith("flowchart LR\n")).toBe(true);
  expect(code).toContain('R["Họp dự án Imperia"]');
  expect(code).toContain("R --> B1");
  expect(code).toContain("B1 --> B1_1");
});

/* ---------- 2. Giao diện tab Lời và tab Hình (phone + desktop) ---------- */

test("Tab Lời: có nút Sao chép, chuyển Gốc/Gọn rõ ràng và ghi chú bản gọn do AI soạn", async ({ page }) => {
  await onboard(page);
  await page.goto("/s/s-bds-lan");
  await page.getByRole("tab", { name: "Lời" }).click();

  // Mặc định Bản gọn: hiện ghi chú AI và nút Sao chép
  await expect(page.getByRole("button", { name: "Bản gọn" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Bản gọn do AI soạn, có thể đối chiếu với bản gốc.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sao chép toàn bộ bản lời đang xem" })).toBeVisible();

  // Chuyển sang Nguyên văn: ẩn ghi chú AI
  await page.getByRole("button", { name: "Nguyên văn" }).click();
  await expect(page.getByRole("button", { name: "Nguyên văn" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Bản gọn do AI soạn, có thể đối chiếu với bản gốc.")).toHaveCount(0);
});

test("Tab Hình: sơ đồ tư duy tạo theo yêu cầu (không tự nạp từ fixture) và có dàn ý dự phòng khi lỗi", async ({ page }) => {
  await onboard(page);
  await page.goto("/s/s-bds-lan");
  await page.getByRole("tab", { name: "Hình" }).click();

  // Chờ hết khung chờ 2s của tab Hình
  const genBtn = page.getByRole("button", { name: "Tạo sơ đồ tư duy" });
  await expect(genBtn).toBeVisible({ timeout: 10_000 });

  // Ép lỗi tạo sơ đồ → hiện dàn ý dự phòng
  await setDebugFlags(page, { mindmapFail: true });
  await page.getByRole("tab", { name: "Hình" }).click();
  await page.getByRole("button", { name: "Tạo sơ đồ tư duy" }).click();
  await expect(page.getByTestId("mindmap-outline")).toBeVisible({ timeout: 10_000 });

  // Tắt cờ lỗi → tạo sơ đồ thành công → vẽ Mermaid SVG và chuyển được sang dàn ý
  await setDebugFlags(page, { mindmapFail: false });
  await page.getByRole("tab", { name: "Hình" }).click();
  await page.getByRole("button", { name: "Tạo sơ đồ tư duy" }).click();
  await expect(page.getByRole("button", { name: "Xem dạng dàn ý" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Xem dạng dàn ý" }).click();
  await expect(page.getByTestId("mindmap-outline")).toBeVisible();
});

/* ---------- 3. Remote API: Bản gọn thật + Sơ đồ tư duy (cache + quota + fail) ---------- */

async function signInDemo(page: Page) {
  const csrfRes = await page.request.get("/api/auth/csrf");
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
  const res = await page.request.post("/api/auth/callback/demo", {
    form: { csrfToken, json: "true", callbackUrl: "/" },
  });
  expect(res.ok()).toBeTruthy();
}

async function createProcessedSession(request: APIRequestContext, title: string): Promise<string> {
  const createRes = await request.post("/api/data/sessions", {
    data: {
      kind: "recording",
      draft: {
        title,
        template_id: "tpl-realestate",
        primary_language: "vi",
        duration_sec: 40,
        notes: [],
        bookmarks: [],
        photos: [],
        levels: [0.2, 0.5, 0.4, 0.3],
      },
    },
  });
  expect(createRes.status()).toBe(200);
  const { id } = (await createRes.json()) as { id: string };

  const bytes = Buffer.from("fake-audio-for-p0-02");
  const presign = await request.post("/api/audio/presign", {
    data: { session_id: id, content_type: "audio/webm", size: bytes.length },
  });
  expect(presign.status()).toBe(200);
  const { upload_url } = (await presign.json()) as { upload_url: string };
  expect((await request.put(upload_url, { headers: { "content-type": "audio/webm" }, data: bytes })).ok()).toBeTruthy();
  expect(
    (await request.post("/api/audio/complete", { data: { session_id: id, content_type: "audio/webm", size: bytes.length } })).status(),
  ).toBe(200);

  // Đẩy tối đa 5 bước tới done
  for (let i = 0; i < 5; i++) {
    const p = await request.post(`/api/sessions/${id}/process`, { data: {} });
    expect(p.status()).toBe(200);
    const st = (await p.json()) as { status: string };
    if (st.status === "ready") break;
  }
  return id;
}

test.describe("Remote P0-0.2: bản gọn thật & sơ đồ tư duy theo yêu cầu", () => {
  test("Pipeline sinh text_clean thật khác bản gốc, giữ đoạn đã sửa, và sơ đồ tư duy cache + hạn mức 3 lần gói Free", async ({
    page,
  }) => {
    test.skip(!canRunRemote(), "Cần chế độ remote + DB + AUTH_FAKE + R2_FAKE + SONIOX_FAKE + GEMINI_FAKE");
    await signInDemo(page);

    const created: string[] = [];
    try {
      const sid = await createProcessedSession(page.request, "P0-02 buổi tư vấn Imperia");
      created.push(sid);

      // 1. Bản gọn thật (text_clean !== text) nhưng vẫn giữ đúng số liệu và tên riêng
      const trRes = await page.request.get(`/api/data/sessions/${sid}/transcript`);
      expect(trRes.status()).toBe(200);
      const { transcript: segments } = (await trRes.json()) as {
        transcript: Array<{ id: string; text: string; text_clean: string; edited: boolean }>;
      };
      expect(segments.length).toBeGreaterThan(0);
      const cleanedDiff = segments.filter((s) => s.text_clean && s.text_clean !== s.text);
      expect(cleanedDiff.length).toBeGreaterThan(0);

      // Sửa tay đoạn đầu (edited = true) rồi tóm tắt lại → đoạn đã sửa KHÔNG bị ghi đè
      const editedText = "Đoạn người dùng tự sửa giữ nguyên 50% căn hộ.";
      expect(
        (
          await page.request.post(`/api/data/sessions/${sid}/actions`, {
            data: { type: "updateSegment", segmentId: segments[0].id, text: editedText, field: "text" },
          })
        ).status(),
      ).toBe(200);
      expect(
        (await page.request.post(`/api/data/sessions/${sid}/actions`, { data: { type: "resummarize" } })).status(),
      ).toBe(200);
      await page.request.post(`/api/sessions/${sid}/process`, { data: {} });
      const trAfter = (await (await page.request.get(`/api/data/sessions/${sid}/transcript`)).json()) as {
        transcript: Array<{ id: string; text: string; text_clean: string; edited: boolean }>;
      };
      expect(trAfter.transcript[0].text).toBe(editedText);
      expect(trAfter.transcript[0].edited).toBe(true);

      // 2. Sơ đồ tư duy chưa có sẵn từ fixture
      const v0 = (await (await page.request.get(`/api/data/sessions/${sid}/visuals`)).json()) as {
        visuals: { flow_mermaid?: string; mindmap_generated_count?: number; mindmap_limit?: number | null };
      };
      expect(v0.visuals.flow_mermaid).toBeUndefined();
      expect(v0.visuals.mindmap_limit).toBe(3);

      // Tạo lần 1 → cached: false, count: 1, Mermaid bắt đầu bằng flowchart LR
      const m1Res = await page.request.post(`/api/data/sessions/${sid}/visuals/mindmap`, { data: {} });
      expect(m1Res.status()).toBe(200);
      const m1 = (await m1Res.json()) as { flow_mermaid: string; cached: boolean; generated_count: number; limit: number | null };
      expect(m1.cached).toBe(false);
      expect(m1.generated_count).toBe(1);
      expect(m1.flow_mermaid.startsWith("flowchart LR\n")).toBe(true);

      // Gọi lại khi nội dung chưa đổi → cache hit, không trừ lượt (count vẫn 1)
      const m2Res = await page.request.post(`/api/data/sessions/${sid}/visuals/mindmap`, { data: {} });
      expect(m2Res.status()).toBe(200);
      const m2 = (await m2Res.json()) as { cached: boolean; generated_count: number };
      expect(m2.cached).toBe(true);
      expect(m2.generated_count).toBe(1);

      // Đổi tiêu đề (đổi hash) và tạo thêm 2 lần → count = 2, 3; lần thứ 4 phải trả 429
      for (const nextTitle of ["P0-02 đổi v2", "P0-02 đổi v3"]) {
        expect((await page.request.patch(`/api/data/sessions/${sid}`, { data: { title: nextTitle } })).status()).toBe(200);
        const r = await page.request.post(`/api/data/sessions/${sid}/visuals/mindmap`, { data: {} });
        expect(r.status()).toBe(200);
      }
      expect((await page.request.patch(`/api/data/sessions/${sid}`, { data: { title: "P0-02 vượt hạn mức v4" } })).status()).toBe(200);
      const overRes = await page.request.post(`/api/data/sessions/${sid}/visuals/mindmap`, { data: {} });
      expect(overRes.status()).toBe(429);

      // 3. Buổi đánh dấu [failmap] → trả 502
      const failSid = await createProcessedSession(page.request, "P0-02 lỗi sơ đồ [failmap]");
      created.push(failSid);
      const failRes = await page.request.post(`/api/data/sessions/${failSid}/visuals/mindmap`, { data: {} });
      expect(failRes.status()).toBe(502);
    } finally {
      for (const id of created) {
        await page.request.delete(`/api/data/sessions/${id}`).catch(() => {});
      }
    }
  });
});

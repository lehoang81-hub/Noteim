import { expect, test } from "@playwright/test";

/*
 * P0 Phase 0.4 (vá lỗi sau kiểm): hai đường ghi mở cho người ẩn danh (/api/feedback, /api/errors)
 * phải có giới hạn tốc độ và trần kích thước, tránh làm đầy DB.
 */
test("Góp ý/báo lỗi ẩn danh bị giới hạn tốc độ; meta quá lớn bị từ chối", async ({ request }) => {
  const mode = (await (await request.get("/api/data/mode")).json()) as { databaseConfigured: boolean };
  test.skip(!mode.databaseConfigured, "Cần DB");

  const tag = `rl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const codes: number[] = [];
  for (let i = 0; i < 6; i++) {
    const r = await request.post("/api/feedback", {
      headers: { "x-forwarded-for": `203.0.113.${(tag.length % 200) + 1}-${tag}` },
      data: { category: "general", message: `Thử giới hạn ${tag} #${i}` },
    });
    codes.push(r.status());
  }
  expect(codes.slice(0, 3)).toEqual([200, 200, 200]);
  expect(codes.slice(3).every((c) => c === 429)).toBe(true);

  const big = await request.post("/api/errors", {
    headers: { "x-forwarded-for": `198.51.100.9-${tag}` },
    data: { code: "BIG", message: "meta lớn", meta: { blob: "x".repeat(5000) } },
  });
  expect(big.status()).toBe(400);
});

/**
 * Việc 5 (sau #132) — Tổng quan (dashboard) trên dữ liệu thật.
 *
 * Hai môi trường server (đọc từ /api/data/mode, khuôn c1-remote):
 * - Lô mock (không DB): dashboard UI cá nhân + nhóm đã hồi quy đầy đủ trong
 *   m7-tong-quan (số đếm tay từ fixture MOCK_NOW 14/11/2026) — bài này bỏ qua
 *   và in lý do, không bịa kết quả.
 * - Lô remote (DATABASE_URL + AUTH_FAKE):
 *   1. Người mới: API trả khung DashboardData rỗng đúng, UI hiện hướng dẫn
 *      ghi buổi đầu tiên thay vì dãy số 0.
 *   2. Nhập hai buổi thật (kind import — giữ chờ âm thanh, không sinh nội
 *      dung mẫu) → số liệu khớp đếm: totals.sessions, minutes theo thời
 *      lượng khai, by_day có nhóm ngày Việt Nam; range month cũng khớp.
 *   3. Quyền team: không gian cá nhân gọi /dashboard/team → forbidden
 *      (tab Nhóm chỉ có trong không gian Nhóm với Chủ/Quản trị).
 */
import { expect, test, type Page } from "@playwright/test";

type Mode = { dataSource: string; databaseConfigured: boolean; authFake: boolean };

let mode: Mode;

test.beforeAll(async ({ request }) => {
  const res = await request.get("/api/data/mode");
  mode = (await res.json()) as Mode;
});

/** Điều hướng an toàn: redirect sau đăng xuất có thể chen ngang goto đầu tiên. */
async function moTrangAnToan(page: Page, path: string) {
  for (let i = 0; i < 3; i++) {
    try {
      await page.goto(path, { waitUntil: "load" });
      return;
    } catch {
      await page.waitForTimeout(300);
    }
  }
  await page.goto(path); // lần cuối để lỗi nổi lên đúng chỗ
}

/** Làm quen xong, chờ nút Đăng xuất hiện (phiên thật đã có — khuôn c1-remote). */
async function boQuanLamQuen(page: Page) {
  await page.goto("/welcome");
  const skip = page.getByRole("button", { name: /Bỏ qua|Skip|건너뛰기/ });
  await expect(skip).toBeVisible();
  await Promise.all([page.waitForURL((u) => u.pathname === "/"), skip.click()]);
  await expect(page.getByRole("button", { name: /Đăng xuất/ }).first()).toBeVisible();
}

/** Đăng nhập bằng tài khoản giả (AUTH_FAKE) rồi làm quen. */
async function dangNhapDemo(page: Page) {
  await moTrangAnToan(page, "/login");
  await expect(page.getByRole("button", { name: /Đăng nhập thử/ })).toBeVisible();
  await Promise.all([
    page.waitForURL((u) => u.pathname === "/"),
    page.getByRole("button", { name: /Đăng nhập thử/ }).click(),
  ]);
  await boQuanLamQuen(page);
}

/** Tạo một buổi nhập file thật (kind import — không sinh nội dung mẫu, P-IMP). */
async function taoBuoiImport(page: Page, fileName: string): Promise<string> {
  const res = await page.request.post("/api/data/sessions", {
    data: {
      kind: "import",
      input: { file_name: fileName, duration_sec: 150, template_id: "tpl-realestate", language: "vi" },
    },
  });
  expect(res.status()).toBe(200);
  const json = (await res.json()) as { id: string };
  return json.id;
}

/** Xóa hết buổi của người đang đăng nhập — lượt phone chạy trước đã tạo
 * buổi cho cùng người dùng nên lượt desktop không thể trông DB còn nguyên
 * như lúc mới (khuôn donBuoiCuaTaiKhoan của c1-remote). */
async function donBuoiCuaTaiKhoan(page: Page): Promise<void> {
  const list = (await (await page.request.get("/api/data/sessions")).json()) as {
    sessions: Array<{ id: string }>;
  };
  for (const s of list.sessions) {
    const del = await page.request.delete(`/api/data/sessions/${s.id}`);
    expect([200, 404]).toContain(del.status());
  }
}

type DashboardJson = {
  range: string;
  attention: Array<{ kind: string; target_id: string; label: string; href: string }>;
  totals: { sessions: number; minutes: number; decisions: number; tasks_done: number; tasks_total: number };
  by_day: Array<{ date: string; session_ids: string[]; minutes: number }>;
  decisions: Array<{ session_id: string; bullet_id: string; text: string; timestamp_sec: number }>;
  top_contacts: Array<{ contact_id: string; sessions: number; last_met_at: string }>;
  by_template: Array<{ template_id: string; minutes: number }>;
};

test("người mới: API rỗng đúng khung + UI hướng dẫn ghi buổi đầu", async ({ page }) => {
  test.skip(!mode.databaseConfigured, "Lô mock: UI tổng quan đã kiểm trong m7-tong-quan (fixture đếm tay)");
  await dangNhapDemo(page);
  await donBuoiCuaTaiKhoan(page); // lượt chạy trước có thể đã tạo buổi

  const res = await page.request.get("/api/data/dashboard?range=week");
  expect(res.status()).toBe(200);
  const data = (await res.json()) as { dashboard: DashboardJson };
  expect(data.dashboard.range).toBe("week");
  expect(data.dashboard.totals.sessions).toBe(0);
  expect(data.dashboard.totals.minutes).toBe(0);
  expect(data.dashboard.by_day).toEqual([]);
  expect(data.dashboard.decisions).toEqual([]);
  expect(data.dashboard.top_contacts).toEqual([]);
  expect(data.dashboard.by_template).toEqual([]);

  // Người mới (thư viện rỗng) thấy hướng dẫn ghi buổi đầu thay vì số 0
  await page.goto("/dashboard");
  await expect(page.getByText("Chào bạn đến Noteim")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Ghi buổi đầu tiên" })).toBeVisible();
});

test("nhập buổi thật → số liệu khớp đếm; month cũng khớp", async ({ page }) => {
  test.skip(!mode.databaseConfigured, "Lô mock: bỏ qua");
  await dangNhapDemo(page);
  await donBuoiCuaTaiKhoan(page);

  const id1 = await taoBuoiImport(page, "dashboard-e2e-1.m4a");
  const id2 = await taoBuoiImport(page, "dashboard-e2e-2.m4a");
  expect(id1).not.toBe(id2);

  const res = await page.request.get("/api/data/dashboard?range=week");
  expect(res.status()).toBe(200);
  const data = (await res.json()) as { dashboard: DashboardJson };
  expect(data.dashboard.totals.sessions).toBe(2);
  // Thời lượng khai 150 giây mỗi buổi → 300 giây = 5 phút
  expect(data.dashboard.totals.minutes).toBe(5);
  // Buổi nhập chưa có nội dung: không có quyết định, có nhóm ngày Việt Nam
  expect(data.dashboard.decisions).toEqual([]);
  expect(data.dashboard.by_day.length).toBeGreaterThan(0);
  for (const day of data.dashboard.by_day) {
    expect(day.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  }
  expect(data.dashboard.by_day.reduce((n, d) => n + d.session_ids.length, 0)).toBe(2);

  // Tháng này: cùng đếm
  const resMonth = await page.request.get("/api/data/dashboard?range=month");
  const month = (await resMonth.json()) as { dashboard: DashboardJson };
  expect(month.dashboard.range).toBe("month");
  expect(month.dashboard.totals.sessions).toBe(2);
  expect(month.dashboard.totals.minutes).toBe(5);
});

test("team sai vai trò trong không gian cá nhân → forbidden", async ({ page }) => {
  test.skip(!mode.databaseConfigured, "Lô mock: bỏ qua");
  await dangNhapDemo(page);
  const res = await page.request.get("/api/data/dashboard/team?range=week");
  expect(res.status()).toBe(403);
  const body = (await res.json()) as { error?: string };
  expect(body.error).toBe("forbidden");
});

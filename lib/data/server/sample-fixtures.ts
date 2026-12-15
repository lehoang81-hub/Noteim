/**
 * Đọc buổi mẫu từ fixture tĩnh phía máy chủ (C1-03b): dùng khi người dùng
 * mở trực tiếp một buổi mẫu chưa nhập vào tài khoản (`s-sample-*`) và khi
 * nhập buổi mẫu vào tài khoản mới. Nội dung demo tĩnh — không phải dữ liệu
 * người dùng; không ghi DB ở file này.
 */
import { SessionFixture } from "../types";

import type { SessionFixture as SessionFixtureShape } from "../types";

type LoadedSample = SessionFixtureShape & { id: string };

type SampleLoader = () => Promise<{ default: unknown }>;

const SAMPLES: Record<string, SampleLoader> = {
  "s-sample-realestate_sales": () => import("@/fixtures/samples/realestate_sales.json"),
  "s-sample-business_owner": () => import("@/fixtures/samples/business_owner.json"),
  "s-sample-doctor": () => import("@/fixtures/samples/doctor.json"),
  "s-sample-doctor-general": () => import("@/fixtures/samples/doctor_general.json"),
  "s-sample-doctor-chronic": () => import("@/fixtures/samples/doctor_chronic.json"),
  "s-sample-doctor-pediatric": () => import("@/fixtures/samples/doctor_pediatric.json"),
  "s-sample-lawyer": () => import("@/fixtures/samples/lawyer.json"),
  "s-sample-lawyer-lease": () => import("@/fixtures/samples/lawyer_lease.json"),
  "s-sample-lawyer-company": () => import("@/fixtures/samples/lawyer_company.json"),
  "s-sample-lawyer-inheritance": () => import("@/fixtures/samples/lawyer_inheritance.json"),
  "s-sample-architect": () => import("@/fixtures/samples/architect.json"),
  "s-sample-notary": () => import("@/fixtures/samples/notary.json"),
  "s-sample-kts-townhouse": () => import("@/fixtures/samples/kts_townhouse.json"),
  "s-sample-kts-kitchen": () => import("@/fixtures/samples/kts_kitchen.json"),
  "s-sample-kts-change": () => import("@/fixtures/samples/kts_change.json"),
  // P-DEMO: 4 buổi khách KTS mô phỏng tình huống biên (chỉ nạp qua importKtsDemo)
  "s-sample-kts-thieu-ngan-sach": () => import("@/fixtures/samples/kts_thieu_ngan_sach.json"),
  "s-sample-kts-ngat-quang-ben-ngoai": () => import("@/fixtures/samples/kts_ngat_quang_ben_ngoai.json"),
  "s-sample-kts-mau-thuan-vai-tro": () => import("@/fixtures/samples/kts_mau_thuan_vai_tro.json"),
  "s-sample-kts-nhac-phap-ly": () => import("@/fixtures/samples/kts_nhac_phap_ly.json"),
  // P2-01: 3 buổi học mô phỏng của Gói sinh viên (chỉ nạp qua importStudyDemo)
  "s-sample-study-economics": () => import("@/fixtures/samples/study_economics.json"),
  "s-sample-study-it": () => import("@/fixtures/samples/study_it.json"),
  "s-sample-study-assignment": () => import("@/fixtures/samples/study_assignment.json"),
  // P-DEMO: 4 buổi học mô phỏng tình huống biên (chỉ nạp qua importStudyDemo)
  "s-sample-study-phu-dinh": () => import("@/fixtures/samples/study_phu_dinh.json"),
  "s-sample-study-han-nop-mo-ho": () => import("@/fixtures/samples/study_han_nop_mo_ho.json"),
  "s-sample-study-han-nop-ro-moc": () => import("@/fixtures/samples/study_han_nop_ro_moc.json"),
  "s-sample-study-it-loi-chep": () => import("@/fixtures/samples/study_it_loi_chep.json"),
};

export function listSampleIds(): string[] {
  return Object.keys(SAMPLES);
}

const cache = new Map<string, LoadedSample | null>();

/** Đọc + kiểm cấu trúc một buổi mẫu; sai cấu trúc hoặc không có → null. */
export async function loadSampleFixture(id: string): Promise<LoadedSample | null> {
  const cached = cache.get(id);
  if (cached !== undefined) return cached;
  const loader = SAMPLES[id];
  if (!loader) {
    cache.set(id, null);
    return null;
  }
  try {
    const mod = await loader();
    const parsed = SessionFixture.safeParse(mod.default);
    if (!parsed.success) {
      // Không log nội dung fixture; chỉ log id và đường dẫn lỗi cấu trúc
      const paths = parsed.error.issues
        .slice(0, 8)
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.code}`)
        .join("; ");
      console.error(`[sample-fixture] cấu trúc không đúng: ${id} (${paths})`);
      cache.set(id, null);
      return null;
    }
    const value: LoadedSample = { ...parsed.data, id };
    cache.set(id, value);
    return value;
  } catch {
    cache.set(id, null);
    return null;
  }
}

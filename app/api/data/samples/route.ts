/**
 * Nhập buổi mẫu vào tài khoản mới (C1-03b, yêu cầu 4): người đăng nhập lần
 * đầu bấm "Mở buổi mẫu" thì fixture mẫu theo nghề được chép vào tài khoản
 * (is_sample=true, id riêng theo người dùng) — không lẫn với buổi thật và
 * KHÔNG nạp khi người dùng không yêu cầu. Mọi nơi liệt kê lọc is_sample ra
 * khỏi thư viện chính.
 */
import { z } from "zod";

import { routeHandler, requireContext } from "@/lib/data/server/context";
import { importClinicalDemo, importKtsDemo, importLawyerDemo, importSample, importStudyDemo } from "@/lib/data/server/sessions";
import { Profession } from "@/lib/data/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const postSchema = z.union([
  z.object({ profession: Profession }).strict(),
  z.object({ clinical_demo: z.enum(["general", "chronic", "pediatric"]) }).strict(),
  z.object({ lawyer_demo: z.enum(["lease", "company", "inheritance"]) }).strict(),
  z.object({ kts_demo: z.enum(["townhouse", "kitchen", "change"]) }).strict(),
  // P2-01: 3 buổi học mô phỏng của Gói sinh viên
  z.object({ study_demo: z.enum(["economics", "it", "assignment"]) }).strict(),
]);

export const POST = routeHandler(async (request: Request) => {
  const ctx = await requireContext();
  let body: z.infer<typeof postSchema>;
  try {
    body = postSchema.parse(await request.json());
  } catch {
    return Response.json({ error: "bad_request", message: "Cần profession hoặc clinical_demo" }, { status: 400 });
  }
  const result =
    "clinical_demo" in body
      ? await importClinicalDemo(ctx, body.clinical_demo)
      : "lawyer_demo" in body
        ? await importLawyerDemo(ctx, body.lawyer_demo)
        : "kts_demo" in body
        ? await importKtsDemo(ctx, body.kts_demo)
        : "study_demo" in body
          ? await importStudyDemo(ctx, body.study_demo)
        : await importSample(ctx, body.profession);
  return Response.json(result);
});

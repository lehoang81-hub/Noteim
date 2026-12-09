/**
 * GET / POST /api/terms — đọc trạng thái hoặc đồng ý Điều khoản & Chính sách riêng tư (P1.0 #2).
 * Miễn kiểm tra TERMS_REQUIRED để người dùng mới đọc và chấp nhận điều khoản.
 */
import { getTermsStatus } from "@/lib/data/server/account";
import { requireContext, routeHandler } from "@/lib/data/server/context";

export { POST } from "@/app/api/data/terms/accept/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = routeHandler(async () => {
  const ctx = await requireContext({ skipTermsCheck: true });
  const terms = await getTermsStatus(ctx);
  return Response.json({ terms });
});

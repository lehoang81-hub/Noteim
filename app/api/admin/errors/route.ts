import { ApiError, requireContext, routeHandler } from "@/lib/data/server/context";
import { isAdminEmail, listAppErrors, listUserFeedback } from "@/lib/data/server/beta";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = routeHandler(async () => {
  const ctx = await requireContext();
  if (!isAdminEmail(ctx.email)) {
    throw new ApiError(403, "forbidden", "Chỉ quản trị viên mới truy cập được mục này.");
  }
  const [errors, feedback] = await Promise.all([listAppErrors(100), listUserFeedback(50)]);
  return Response.json({ errors, feedback });
});

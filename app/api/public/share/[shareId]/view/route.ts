/**
 * POST /api/public/share/[shareId]/view — tăng lượt xem cho link công khai đang sống.
 * Không cần đăng nhập (đã miễn trừ trong proxy.ts).
 */
import { isDatabaseConfigured } from "@/lib/db";
import { incrementShareViewCount } from "@/lib/data/server/share";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ shareId: string }> },
): Promise<Response> {
  if (!isDatabaseConfigured()) {
    return Response.json({ ok: true });
  }
  const { shareId } = await params;
  await incrementShareViewCount(shareId);
  return Response.json({ ok: true });
}

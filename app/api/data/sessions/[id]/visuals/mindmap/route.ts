/**
 * POST /api/data/sessions/[id]/visuals/mindmap — tạo sơ đồ tư duy theo yêu cầu (P0-05).
 * Cache theo mã băm nội dung, giới hạn lượt theo gói, AI trả cây JSON và code dựng Mermaid.
 */
import { requireContext, routeHandler } from "@/lib/data/server/context";
import { generateSessionMindmap } from "@/lib/data/server/mindmap";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const POST = routeHandler(
  async (_request: Request, { params }: { params: Promise<{ id: string }> }) => {
    const ctx = await requireContext();
    const { id } = await params;
    const result = await generateSessionMindmap(ctx, id);
    return Response.json(result);
  },
);

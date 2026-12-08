/**
 * Sinh sơ đồ tư duy theo yêu cầu (P0-05):
 * - Mô hình AI chỉ trả cây JSON (`MindmapTreeSchema`, kiểm bằng Zod).
 * - Code dựng chuỗi Mermaid (`buildMermaidFromTree`) — không để AI viết Mermaid.
 * - Cache theo SHA-256 nội dung buổi (`session_details.mindmap_hash`): nội dung
 *   không đổi → trả cache ngay, không gọi AI và không trừ lượt.
 * - Giới hạn số lần tạo theo gói (`PLAN_LIMITS.*.mindmapPerSession`, Free = 3/buổi,
 *   Pro = không giới hạn).
 */
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { sessionDetails, sessions, transcriptSegments, users } from "@/lib/db/schema";
import {
  buildMermaidFromTree,
  fallbackTreeFromTopics,
  MindmapTreeSchema,
  type MindmapTree,
} from "@/lib/mindmap/tree";
import type { Topic } from "../types";

import { ApiError, type ServerContext } from "./context";
import { geminiJsonCall } from "./gemini";
import { planLimitsFor } from "./monthly-quota";
import { geminiFakeActive } from "./summarize";

const mindmapResponseSchema: Record<string, unknown> = {
  type: "object",
  properties: {
    root: {
      type: "string",
      description: "Chủ đề trung tâm ngắn gọn của buổi họp (tối đa 50 ký tự)",
    },
    branches: {
      type: "array",
      description: "3 đến 6 nhánh chính của buổi họp",
      items: {
        type: "object",
        properties: {
          label: { type: "string", description: "Tên nhánh chính ngắn gọn (tối đa 50 ký tự)" },
          children: {
            type: "array",
            description: "1 đến 4 ý con quan trọng thuộc nhánh này",
            items: {
              type: "object",
              properties: {
                label: { type: "string", description: "Ý con ngắn gọn, giữ đúng số liệu/tên riêng gốc" },
              },
              required: ["label"],
            },
          },
        },
        required: ["label", "children"],
      },
    },
  },
  required: ["root", "branches"],
};

/** Mã băm nội dung buổi để cache sơ đồ tư duy (SHA-256 cắt 24 ký tự hex). */
export function computeMindmapContentHash(opts: {
  title: string;
  executiveSummary: string;
  topics: Array<{ title: string; bullets?: Array<{ text: string }> }>;
  segmentTexts: string[];
}): string {
  const payload = JSON.stringify({
    t: opts.title,
    e: opts.executiveSummary,
    p: opts.topics.map((tp) => [tp.title, (tp.bullets ?? []).map((b) => b.text)]),
    s: opts.segmentTexts.slice(0, 120),
  });
  return createHash("sha256").update(payload).digest("hex").slice(0, 24);
}

export type MindmapGenerateResult = {
  flow_mermaid: string;
  mindmap_tree: MindmapTree;
  cached: boolean;
  generated_count: number;
  limit: number | null;
};

export async function generateSessionMindmap(
  ctx: ServerContext,
  sessionId: string,
): Promise<MindmapGenerateResult> {
  const db = getDb();
  const row = (await db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1))[0];
  if (!row) throw new ApiError(404, "not_found", "Không thấy buổi ghi");
  if (row.userId !== ctx.userId) throw new ApiError(403, "forbidden", "Không có quyền truy cập buổi này");

  const detail = (await db.select().from(sessionDetails).where(eq(sessionDetails.sessionId, sessionId)).limit(1))[0];
  if (!detail) throw new ApiError(404, "not_found", "Không thấy chi tiết buổi ghi");

  const segs = await db
    .select({ text: transcriptSegments.text, textClean: transcriptSegments.textClean })
    .from(transcriptSegments)
    .where(eq(transcriptSegments.sessionId, sessionId))
    .orderBy(transcriptSegments.startSec);

  const topics = (detail.topics as Topic[] | null) ?? [];
  const contentHash = computeMindmapContentHash({
    title: row.title,
    executiveSummary: detail.executiveSummary,
    topics,
    segmentTexts: segs.map((s) => s.textClean || s.text),
  });

  const planRow = (await db.select({ plan: users.plan }).from(users).where(eq(users.id, ctx.userId)).limit(1))[0];
  const limit = planLimitsFor(planRow?.plan ?? "free").mindmapPerSession;

  // Cache hit: nội dung chưa đổi → trả ngay, không gọi Gemini, không trừ lượt
  if (detail.mindmapHash === contentHash && detail.flowMermaid && detail.mindmapJson) {
    const parsedCached = MindmapTreeSchema.safeParse(detail.mindmapJson);
    if (parsedCached.success) {
      return {
        flow_mermaid: detail.flowMermaid,
        mindmap_tree: parsedCached.data,
        cached: true,
        generated_count: detail.mindmapGeneratedCount,
        limit,
      };
    }
  }

  // Kiểm hạn mức theo gói TRƯỚC khi gọi AI
  if (limit !== null && detail.mindmapGeneratedCount >= limit) {
    throw new ApiError(
      429,
      "mindmap_quota_exceeded",
      "Bạn đã dùng hết lượt tạo sơ đồ tư duy cho buổi này",
      { generated_count: detail.mindmapGeneratedCount, limit },
    );
  }

  let tree: MindmapTree;
  if (geminiFakeActive()) {
    if (row.title.includes("[failmap]")) {
      throw new ApiError(502, "mindmap_failed", "Chưa tạo được sơ đồ tư duy");
    }
    tree = MindmapTreeSchema.parse(fallbackTreeFromTopics(row.title, topics));
  } else {
    const reportLang = (row.originalReportLanguage || "vi").toUpperCase();
    const system = [
      `Bạn là trợ lý dựng cấu trúc sơ đồ tư duy cho ứng dụng Noteim. Viết bằng tiếng ${reportLang}.`,
      "CHỈ trả về cây JSON đúng schema (root + branches + children), KHÔNG viết mã Mermaid.",
      "TUYỆT ĐỐI KHÔNG BỊA: chỉ lấy ý, số liệu và tên riêng có trong tóm tắt/bản chữ dưới đây.",
      "Nhãn ngắn gọn (tối đa 50 ký tự), dễ đọc trên màn hình điện thoại.",
    ].join(" ");

    const topicsText = topics
      .map((tp) => `- ${tp.title}: ${(tp.bullets ?? []).map((b) => b.text).join("; ")}`)
      .join("\n");
    const transcriptExcerpt = segs
      .map((s) => s.textClean || s.text)
      .join("\n")
      .slice(0, 8000);

    const user = [
      `Tiêu đề buổi: ${row.title}`,
      detail.executiveSummary ? `Tóm tắt: ${detail.executiveSummary}` : "",
      topicsText ? `Các chủ đề:\n${topicsText}` : "",
      transcriptExcerpt ? `Trích bản chữ:\n${transcriptExcerpt}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    let raw: string;
    try {
      raw = await geminiJsonCall({
        system,
        user,
        responseSchema: mindmapResponseSchema,
        maxOutputTokens: 1600,
        logTag: "mindmap",
      });
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(502, "mindmap_failed", "Chưa tạo được sơ đồ tư duy");
    }

    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      throw new ApiError(502, "mindmap_parse_failed", "Kết quả sơ đồ không hợp lệ");
    }
    const parsed = MindmapTreeSchema.safeParse(json);
    if (!parsed.success) {
      throw new ApiError(502, "mindmap_parse_failed", "Cấu trúc sơ đồ không đúng định dạng");
    }
    tree = parsed.data;
  }

  // Code dựng Mermaid xác định từ cây JSON đã kiểm Zod
  const flowMermaid = buildMermaidFromTree(tree);
  const nextCount = detail.mindmapGeneratedCount + 1;

  await db
    .update(sessionDetails)
    .set({
      flowMermaid,
      mindmapJson: tree,
      mindmapHash: contentHash,
      mindmapGeneratedCount: nextCount,
    })
    .where(eq(sessionDetails.sessionId, sessionId));

  return {
    flow_mermaid: flowMermaid,
    mindmap_tree: tree,
    cached: false,
    generated_count: nextCount,
    limit,
  };
}

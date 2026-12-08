/**
 * Cây sơ đồ tư duy (JSON) + bộ dựng Mermaid bằng code xác định (P0-05).
 *
 * Nguyên tắc:
 * - Mô hình AI chỉ trả cây JSON (`MindmapTreeSchema`, kiểm bằng Zod), KHÔNG bao giờ
 *   tự viết cú pháp Mermaid.
 * - Code dựng Mermaid (`flowchart LR`) từ cây đã kiểm và làm sạch nhãn để không
 *   bao giờ phát sinh lỗi cú pháp hay chèn lệnh (`securityLevel: "strict"`).
 * - Có hàm chuyển cây (hoặc danh sách chủ đề) sang dàn ý (outline) làm phương án
 *   dự phòng khi tạo/vẽ sơ đồ lỗi.
 */
import { z } from "zod";

export const MindmapLeafSchema = z.object({
  label: z.string().trim().min(1).max(80),
});

export const MindmapBranchSchema = z.object({
  label: z.string().trim().min(1).max(80),
  children: z.array(MindmapLeafSchema).max(6).default([]),
});

export const MindmapTreeSchema = z.object({
  root: z.string().trim().min(1).max(80),
  branches: z.array(MindmapBranchSchema).min(1).max(8),
});

export type MindmapTree = z.infer<typeof MindmapTreeSchema>;

/** Làm sạch nhãn node Mermaid: bỏ ký tự phá cú pháp hoặc chèn lệnh. */
export function sanitizeMermaidLabel(raw: string, maxLen = 54): string {
  const cleaned = raw
    .normalize("NFC")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/["`[\](){}<>;\\]/g, "")
    .replace(/-->|---|==>|\.\.>|%%/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "…";
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

/** Dựng mã Mermaid `flowchart LR` hoàn toàn xác định từ cây JSON đã kiểm Zod. */
export function buildMermaidFromTree(tree: MindmapTree): string {
  const lines: string[] = ["flowchart LR"];
  lines.push(`  R["${sanitizeMermaidLabel(tree.root, 56)}"]`);
  tree.branches.slice(0, 8).forEach((branch, bi) => {
    const bId = `B${bi + 1}`;
    lines.push(`  R --> ${bId}["${sanitizeMermaidLabel(branch.label, 52)}"]`);
    branch.children.slice(0, 6).forEach((child, ci) => {
      const cId = `B${bi + 1}_${ci + 1}`;
      lines.push(`  ${bId} --> ${cId}["${sanitizeMermaidLabel(child.label, 52)}"]`);
    });
  });
  return lines.join("\n");
}

/** Chuyển cây sơ đồ sang văn bản dàn ý (dùng để Sao chép và hiển thị dự phòng). */
export function mindmapToOutlineText(tree: MindmapTree): string {
  const lines: string[] = [tree.root];
  for (const branch of tree.branches) {
    lines.push(`- ${branch.label}`);
    for (const child of branch.children) {
      lines.push(`  - ${child.label}`);
    }
  }
  return lines.join("\n");
}

/** Dựng cây dự phòng từ tiêu đề + danh sách chủ đề đã có của buổi (không gọi AI). */
export function fallbackTreeFromTopics(
  title: string,
  topics: Array<{ title: string; bullets?: Array<{ text: string }> }>,
): MindmapTree {
  const branches = topics.slice(0, 8).map((t) => ({
    label: t.title.slice(0, 80) || "Chủ đề",
    children: (t.bullets ?? []).slice(0, 4).map((b) => ({
      label: b.text.slice(0, 80),
    })),
  }));
  return {
    root: (title || "Tóm tắt buổi").slice(0, 80),
    branches: branches.length ? branches : [{ label: (title || "Nội dung buổi").slice(0, 80), children: [] }],
  };
}

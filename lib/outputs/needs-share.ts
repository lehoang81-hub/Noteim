/**
 * P3-02 — Định dạng thư tóm tắt gửi khách qua Zalo (văn bản thuần) từ hồ sơ nhu cầu
 * (`needs_profile`). Thuần JS, không đụng DB, không ném lỗi.
 *
 * LUẬT AN TOÀN BẮT BUỘC (P3-02 mục D & đặc tả P3 mục 11, 15):
 * - Mở đầu: "Chúng tôi hiểu đúng chưa?"
 * - Cuối thư: dòng bản nháp bắt buộc ("Bản nháp do AI soạn từ bản ghi âm, hãy đối chiếu với khách trước khi dùng.")
 * - KHÔNG BAO GIỜ chứa:
 *   1. Audio / đường dẫn âm thanh / bản chép đầy đủ
 *   2. Câu trích nguyên văn từ `evidence_index` (hoặc mốc giây, tên người nói)
 *   3. Khối `conflicts` (lập trường mâu thuẫn giữa các thành viên trong nhà)
 *   4. `member_roles` / vai trò quyết hay góp ý của từng người trong nhà
 *      (thư đi tới MỘT người qua Zalo; lộ lập trường/vai trò của người khác trong nhà là gây hại)
 *   5. Siêu dữ liệu nội bộ studio (`reviewed_at`, `reviewed_by`, `field_status`)
 *   6. Cụm cấm ("đã kiểm tra pháp lý", "bằng chứng pháp lý")
 */
import { KTS_EXPORT_DISCLAIMER_VI } from "../kts/types.ts";
import {
  CUT_FIRST_LABELS_VI,
  DAILY_FIELD_KEYS,
  DAILY_FIELD_LABELS_VI,
  DAILY_VALUE_LABELS_VI,
  MEMBER_FIELD_KEYS,
  MEMBER_LABELS_VI,
  SPACE_STANCE_LABELS_VI,
  formatVnd,
} from "../kts/review-types.ts";
import type { NeedsProfileOutputData } from "./types.ts";

export function formatNeedsZaloLetter(
  data: NeedsProfileOutputData | null | undefined,
  opts?: { disclaimer?: string },
): string {
  const disclaimer = opts?.disclaimer ?? KTS_EXPORT_DISCLAIMER_VI;
  const lines: string[] = [];

  lines.push("Chúng tôi hiểu đúng chưa?");
  lines.push("");
  lines.push("Cảm ơn anh/chị đã trao đổi cùng studio. Dưới đây là tóm tắt nhanh những nhu cầu gia đình mình đã chia sẻ:");

  if (!data) {
    lines.push("");
    lines.push("Hiện chưa có mục nhu cầu nào được ghi nhận.");
    lines.push("");
    lines.push(disclaimer);
    return lines.join("\n");
  }

  /* 1. Thành viên gia đình (chỉ số lượng, KHÔNG đưa member_roles / vai trò quyết-góp ý) */
  const memberParts = MEMBER_FIELD_KEYS.filter((k) => data.members[k] !== null).map(
    (k) => `${MEMBER_LABELS_VI[k]}: ${data.members[k]}`,
  );
  if (memberParts.length > 0) {
    lines.push("");
    lines.push(`1. Thành viên gia đình: ${memberParts.join(", ")}.`);
  }

  /* 2. Sinh hoạt hằng ngày */
  const dailyParts = DAILY_FIELD_KEYS.filter((k) => data.daily[k] !== null).map((k) => {
    const val = data.daily[k] as string;
    return `${DAILY_FIELD_LABELS_VI[k]}: ${DAILY_VALUE_LABELS_VI[val] ?? val}`;
  });
  if (dailyParts.length > 0) {
    lines.push("");
    lines.push(`2. Sinh hoạt hằng ngày: ${dailyParts.join("; ")}.`);
  }

  /* 3. Ưu tiên */
  if (data.priorities.length > 0) {
    lines.push("");
    lines.push("3. Ưu tiên chính:");
    data.priorities.forEach((p, idx) => {
      const label = p.label.trim();
      if (label) lines.push(`${idx + 1}. ${label}`);
    });
  }

  /* 4. Không gian */
  if (data.spaces.length > 0) {
    lines.push("");
    lines.push("4. Không gian mong muốn:");
    for (const sp of data.spaces) {
      const label = sp.label.trim();
      if (!label) continue;
      const stance = sp.stance ? ` (${SPACE_STANCE_LABELS_VI[sp.stance] ?? sp.stance})` : "";
      lines.push(`- ${label}${stance}`);
    }
  }

  /* 5. Ngân sách */
  const hasBudget =
    data.budget.total_vnd !== null ||
    data.budget.category_hints_vnd.length > 0 ||
    Boolean(data.budget.cut_first);
  if (hasBudget) {
    lines.push("");
    lines.push("5. Ngân sách dự kiến:");
    if (data.budget.total_vnd !== null) {
      lines.push(`- Tổng ngân sách: ${formatVnd(data.budget.total_vnd)}`);
    }
    for (const h of data.budget.category_hints_vnd) {
      const label = h.label.trim();
      if (!label) continue;
      const amt = h.amount_vnd !== null ? `: ${formatVnd(h.amount_vnd)}` : "";
      lines.push(`- ${label}${amt}`);
    }
    if (data.budget.cut_first) {
      lines.push(
        `- Nếu cần cân đối, có thể giảm trước: ${CUT_FIRST_LABELS_VI[data.budget.cut_first] ?? data.budget.cut_first}`,
      );
    }
  }

  /* 6. Ghi chú */
  if (data.notes.not_accept?.trim() || data.notes.current_home?.trim()) {
    lines.push("");
    lines.push("6. Lưu ý riêng của gia đình:");
    if (data.notes.not_accept?.trim()) {
      lines.push(`- Không mong muốn: ${data.notes.not_accept.trim()}`);
    }
    if (data.notes.current_home?.trim()) {
      lines.push(`- Nhà hiện tại: ${data.notes.current_home.trim()}`);
    }
  }

  /* 7. Lô đất (chỉ nêu lại thông tin gia đình chia sẻ, không khẳng định pháp lý) */
  if (data.site.stated_facts.length > 0) {
    lines.push("");
    lines.push("7. Thông tin lô đất gia đình đã chia sẻ:");
    for (const f of data.site.stated_facts) {
      if (f.text.trim()) lines.push(`- ${f.text.trim()}`);
    }
  }

  /* Danh sách cần bổ sung / xác nhận */
  const toConfirm: string[] = [];
  if (data.budget.total_vnd === null) {
    toConfirm.push("Tổng ngân sách dự kiến");
  }
  for (const item of data.site.needs_verification) {
    if (item.trim()) toConfirm.push(`Kiểm tra thêm: ${item.trim()}`);
  }
  const unmappedPriorities = data.priorities.filter((p) => p.key === null).map((p) => p.label.trim()).filter(Boolean);
  if (unmappedPriorities.length > 0) {
    toConfirm.push(`Làm rõ ưu tiên: ${unmappedPriorities.join(", ")}`);
  }
  const unmappedSpaces = data.spaces.filter((s) => s.key === null).map((s) => s.label.trim()).filter(Boolean);
  if (unmappedSpaces.length > 0) {
    toConfirm.push(`Làm rõ phong cách không gian: ${unmappedSpaces.join(", ")}`);
  }

  if (toConfirm.length > 0) {
    lines.push("");
    lines.push("Cần anh/chị bổ sung hoặc xác nhận thêm:");
    for (const item of toConfirm) {
      lines.push(`- ${item}`);
    }
  }

  lines.push("");
  lines.push("Nếu có điểm nào chưa đúng ý, anh/chị nhắn lại để studio chỉnh sửa ngay nhé.");
  lines.push("");
  lines.push(disclaimer);
  return lines.join("\n");
}

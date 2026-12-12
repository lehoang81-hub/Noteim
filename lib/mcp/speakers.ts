/**
 * Nhãn người nói cho MCP (P1 Phase 1.12 hotfix).
 * Dữ liệu `session_details.speakers` có dạng
 * { id, is_me, contact_id, color_index, display_name, talk_ratio_percent }.
 * Trước đây MCP đọc nhầm trường `name` (không tồn tại) nên luôn trả "SPK_01".
 * Hàm thuần, không chạm DB: dễ kiểm bằng unit test.
 */

export type McpSpeaker = {
  id: string;
  label: string;
  is_me: boolean;
  talk_ratio_percent: number | null;
};

const MAX_LABEL_CHARS = 80;
const ME_SUFFIX = "(chủ tài khoản Noteim)";

function cleanLabel(value: unknown): string {
  if (typeof value !== "string") return "";
  // Tên do người dùng đặt: một dòng, giới hạn độ dài.
  return value.replace(/[\r\n\t]+/g, " ").trim().slice(0, MAX_LABEL_CHARS);
}

export function resolveSpeakers(raw: unknown, contactNames?: Map<string, string>): McpSpeaker[] {
  if (!Array.isArray(raw)) return [];
  const out: McpSpeaker[] = [];
  raw.forEach((sp, index) => {
    if (!sp || typeof sp !== "object") return;
    const o = sp as Record<string, unknown>;
    if (typeof o.id !== "string" || !o.id) return;
    const isMe = o.is_me === true;
    const display = cleanLabel(o.display_name);
    const contactName =
      typeof o.contact_id === "string" ? cleanLabel(contactNames?.get(o.contact_id)) : "";
    const name = display || contactName;
    const numeric = /(\d+)$/.exec(o.id)?.[1];
    const ordinal = numeric ? String(Number(numeric)) : String(index + 1);

    let label: string;
    if (name) label = isMe ? `${name} ${ME_SUFFIX}` : name;
    else if (isMe) label = `Tôi ${ME_SUFFIX}`;
    else label = `Người nói ${ordinal}`;

    out.push({
      id: o.id,
      label,
      is_me: isMe,
      talk_ratio_percent:
        typeof o.talk_ratio_percent === "number" && Number.isFinite(o.talk_ratio_percent)
          ? Math.round(o.talk_ratio_percent)
          : null,
    });
  });
  return out;
}

export function speakerLabelMap(raw: unknown, contactNames?: Map<string, string>): Map<string, string> {
  return new Map(resolveSpeakers(raw, contactNames).map((s) => [s.id, s.label]));
}

/**
 * P1 Phase 1.10 — Làm sạch tên file tải về (.docx) và dựng header Content-Disposition
 * hỗ trợ cả filename (ASCII dự phòng) lẫn filename* (RFC 5987, UTF-8 có dấu tiếng Việt).
 */

const FORBIDDEN_CHARS_RE = /[/\\:*?"<>|&#\x00-\x1f\x7f]/g;
const ALLOWED_CHAR_RE = /[^\p{L}\p{N} ._-]/gu;

function foldToAscii(input: string): string {
  return input
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9 ._-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function sanitizeDocxFilename(rawName: string, fallback = "noteim-tai-lieu"): string {
  const withoutExt = rawName.replace(/\.docx$/i, "");
  const cleaned = withoutExt
    .replace(FORBIDDEN_CHARS_RE, " ")
    .replace(ALLOWED_CHAR_RE, " ")
    .replace(/\s+/g, " ")
    .replace(/^[._\s-]+|[._\s-]+$/g, "")
    .slice(0, 95)
    .trim();

  const base = cleaned || fallback;
  return `${base}.docx`;
}

/**
 * Mã hóa chuẩn RFC 5987 cho phần `filename*=UTF-8''...`.
 */
function encodeRfc5987(value: string): string {
  return encodeURIComponent(value).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

export function buildContentDisposition(rawName: string, fallback = "noteim-tai-lieu"): string {
  const utf8Name = sanitizeDocxFilename(rawName, fallback);
  const asciiBase = foldToAscii(utf8Name.replace(/\.docx$/i, "")) || fallback;
  const asciiName = `${asciiBase.slice(0, 95)}.docx`;
  return `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeRfc5987(utf8Name)}`;
}

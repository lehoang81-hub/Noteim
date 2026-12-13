"use client";

/**
 * Tải file Word (.docx) từ route `/api/data/sessions/[id]/export/docx` phía trình duyệt.
 * Trả về mã lỗi cố định nếu máy chủ từ chối (rate_limited, export_too_large, export_failed).
 */
export type DocxExportKind =
  | "summary"
  | "transcript"
  | "minutes"
  | "soap_note"
  | "patient_instructions"
  | "legal_minutes"
  | "client_letter";

function parseFilenameFromHeader(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const utf8Match = header.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim());
    } catch {
      // rơi về filename ASCII
    }
  }
  const asciiMatch = header.match(/filename="([^"]+)"/i);
  if (asciiMatch?.[1]) return asciiMatch[1].trim();
  return fallback;
}

export async function downloadSessionDocx(
  sessionId: string,
  kind: DocxExportKind,
  outputId?: string,
): Promise<void> {
  const qs = new URLSearchParams({ kind });
  if (outputId) qs.set("outputId", outputId);
  const url = `/api/data/sessions/${encodeURIComponent(sessionId)}/export/docx?${qs.toString()}`;

  const res = await fetch(url, {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
  });

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || "export_failed");
  }

  const blob = await res.blob();
  const filename = parseFilenameFromHeader(
    res.headers.get("content-disposition"),
    `noteim-${kind}.docx`,
  );
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
}

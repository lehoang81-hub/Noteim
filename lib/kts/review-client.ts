"use client";

/**
 * P3-02 — Gọi API phía trình duyệt cho luồng KTS xem lại, sửa từng trường,
 * xác nhận đã xem lại, tạo lại hồ sơ nhu cầu và tải Word `.docx`.
 *
 * Không sửa `lib/data/repository.ts`, `lib/data/remote/*` hay `lib/export/docx/download-client.ts`
 * (luật chống đè file với P2-01).
 */
import { DataError } from "@/lib/data/errors";
import type { NeedsReviewEditResult, NeedsReviewOutputResponse } from "./review-types";

export class NeedsReviewClientError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "NeedsReviewClientError";
    this.status = status;
    this.code = code;
  }
}

async function parseError(res: Response, fallbackMsg: string): Promise<NeedsReviewClientError> {
  const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  const code = typeof body.error === "string" && body.error ? body.error : "unknown";
  const msg = typeof body.message === "string" && body.message ? body.message : fallbackMsg;
  if (res.status === 401) {
    throw new DataError("forbidden", msg);
  }
  return new NeedsReviewClientError(res.status, code, msg);
}

export async function fetchNeedsProfile(
  sessionId: string,
): Promise<NeedsReviewOutputResponse | null> {
  const res = await fetch(`/api/data/sessions/${encodeURIComponent(sessionId)}/needs-review`, {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!res.ok) {
    throw await parseError(res, "Không thể tải hồ sơ nhu cầu lúc này.");
  }
  const json = (await res.json()) as { output: NeedsReviewOutputResponse | null };
  return json.output ?? null;
}

export async function editNeedsField(
  sessionId: string,
  input: {
    outputId: string;
    path: string;
    value: unknown;
    expectedUpdatedAt?: string | null;
  },
): Promise<NeedsReviewEditResult> {
  const res = await fetch(`/api/data/sessions/${encodeURIComponent(sessionId)}/needs-review`, {
    method: "PATCH",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "edit_field",
      output_id: input.outputId,
      path: input.path,
      value: input.value,
      expected_updated_at: input.expectedUpdatedAt ?? undefined,
    }),
  });
  if (!res.ok) {
    throw await parseError(res, "Không thể lưu thay đổi lúc này.");
  }
  return (await res.json()) as NeedsReviewEditResult;
}

export async function markNeedsReviewed(
  sessionId: string,
  input: {
    outputId: string;
    expectedUpdatedAt?: string | null;
  },
): Promise<NeedsReviewOutputResponse> {
  const res = await fetch(`/api/data/sessions/${encodeURIComponent(sessionId)}/needs-review`, {
    method: "PATCH",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "mark_reviewed",
      output_id: input.outputId,
      expected_updated_at: input.expectedUpdatedAt ?? undefined,
    }),
  });
  if (!res.ok) {
    throw await parseError(res, "Không thể xác nhận xem lại lúc này.");
  }
  const json = (await res.json()) as { output: NeedsReviewOutputResponse };
  return json.output;
}

export async function prepareRegenerateNeeds(
  sessionId: string,
  outputId: string,
): Promise<void> {
  const res = await fetch(`/api/data/sessions/${encodeURIComponent(sessionId)}/needs-review`, {
    method: "PATCH",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "prepare_regenerate",
      output_id: outputId,
    }),
  });
  if (!res.ok) {
    throw await parseError(res, "Không thể chuẩn bị tạo lại hồ sơ lúc này.");
  }
}

export function recordNeedsZaloShare(
  sessionId: string,
  outputId: string,
  method: "web_share" | "clipboard",
): void {
  void fetch(`/api/data/sessions/${encodeURIComponent(sessionId)}/needs-review`, {
    method: "PATCH",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "record_zalo_share",
      output_id: outputId,
      method,
    }),
  }).catch(() => undefined);
}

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

export async function downloadNeedsProfileDocx(
  sessionId: string,
  outputId?: string,
): Promise<void> {
  const qs = new URLSearchParams({ kind: "needs_profile" });
  if (outputId) qs.set("outputId", outputId);
  const url = `/api/data/sessions/${encodeURIComponent(sessionId)}/export/docx?${qs.toString()}`;

  const res = await fetch(url, {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!res.ok) {
    throw await parseError(res, "Không thể xuất file Word lúc này.");
  }
  const blob = await res.blob();
  const filename = parseFilenameFromHeader(
    res.headers.get("content-disposition"),
    "Ho-so-nhu-cau.docx",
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

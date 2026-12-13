/**
 * P1 Phase 1.7a — Định dạng văn bản thuần bản dặn dò bệnh nhân (gửi qua Zalo / Web Share / sao chép)
 * và tạo file lịch tái khám `.ics` khi ngày tái khám đã được xác nhận.
 *
 * Luật an toàn:
 * - Bản dặn dò KHÔNG chứa bản chữ đầy đủ và KHÔNG chứa tên bác sĩ nếu bác sĩ chưa điền.
 * - Luôn đính kèm dòng nhắc: "Bản nháp do AI soạn từ bản ghi âm. Cần bác sĩ kiểm tra và xác nhận trước khi dùng."
 * - File `.ics` chỉ tạo khi ngày tái khám hợp lệ VÀ đã xác nhận (`confirmed === true`, không còn `follow_up` trong `needs_confirmation`).
 * - Thuần, không đụng DB, không bao giờ ném lỗi.
 */
import { DOCTOR_DRAFT_DISCLAIMER_VI } from "../doctor/types.ts";
import { buildIcs } from "./calendar.ts";
import type { PatientFollowUp, PatientInstructionsOutputData } from "./types.ts";

function formatIsoDdMmYyyy(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function isFollowUpDateConfirmed(
  taiKham: PatientFollowUp | null | undefined,
): taiKham is PatientFollowUp & { date_iso: string } {
  if (!taiKham || !taiKham.date_iso) return false;
  if (!taiKham.confirmed) return false;
  if (Array.isArray(taiKham.needs_confirmation) && taiKham.needs_confirmation.includes("follow_up")) {
    return false;
  }
  return /^\d{4}-\d{2}-\d{2}$/.test(taiKham.date_iso);
}

/**
 * Tạo nội dung văn bản thuần dễ đọc gửi bệnh nhân qua Zalo / sao chép.
 * Không bao giờ chứa bản chép lời đầy đủ; chỉ kèm tên bác sĩ khi `doctorName` có giá trị.
 */
export function formatPatientInstructionsText(
  data: PatientInstructionsOutputData | null | undefined,
  opts?: { doctorName?: string | null; disclaimer?: string },
): string {
  const disclaimer = (opts?.disclaimer?.trim() || data?.disclaimer?.trim() || DOCTOR_DRAFT_DISCLAIMER_VI);
  if (!data || typeof data !== "object") {
    return `Bác sĩ dặn:\n\nLưu ý: ${disclaimer}`;
  }

  const lines: string[] = [];
  const cleanDoctor = typeof opts?.doctorName === "string" ? opts.doctorName.trim() : "";
  lines.push(cleanDoctor ? `Bác sĩ ${cleanDoctor} dặn:` : "Bác sĩ dặn:");

  if (Array.isArray(data.thuoc) && data.thuoc.length > 0) {
    lines.push("");
    lines.push("1. Thuốc và cách dùng:");
    for (const med of data.thuoc) {
      if (!med?.ten_thuoc) continue;
      const parts: string[] = [med.ten_thuoc];
      if (med.lieu_dung) parts.push(`Liều: ${med.lieu_dung}`);
      else parts.push("Liều: cần xác nhận lại với bác sĩ");
      if (med.cach_dung) parts.push(`Cách dùng: ${med.cach_dung}`);
      if (med.so_ngay) parts.push(`Thời gian: ${med.so_ngay}`);
      lines.push(`- ${parts.join(", ")}`);
    }
  }

  const validKieng = (Array.isArray(data.can_kieng) ? data.can_kieng : []).filter(
    (b) => b && typeof b.text === "string" && b.text.trim().length > 0,
  );
  if (validKieng.length > 0) {
    lines.push("");
    lines.push("2. Điều cần lưu ý / kiêng:");
    for (const b of validKieng) {
      lines.push(`- ${b.text!.trim()}`);
    }
  }

  const validWarnings = (
    Array.isArray(data.dau_hieu_can_di_kham_ngay) ? data.dau_hieu_can_di_kham_ngay : []
  ).filter((b) => b && typeof b.text === "string" && b.text.trim().length > 0);
  if (validWarnings.length > 0) {
    lines.push("");
    lines.push("3. Dấu hiệu cần quay lại khám sớm:");
    for (const b of validWarnings) {
      lines.push(`- ${b.text!.trim()}`);
    }
  }

  if (data.tai_kham && (data.tai_kham.date_iso || data.tai_kham.date_text || data.tai_kham.note)) {
    lines.push("");
    const datePart = data.tai_kham.date_iso
      ? formatIsoDdMmYyyy(data.tai_kham.date_iso)
      : data.tai_kham.date_text
        ? `${data.tai_kham.date_text} (cần xác nhận ngày cụ thể)`
        : "Cần xác nhận ngày cụ thể";
    const notePart = data.tai_kham.note ? ` (${data.tai_kham.note})` : "";
    lines.push(`Hẹn tái khám: ${datePart}${notePart}`);
  }

  lines.push("");
  lines.push(`Lưu ý: ${disclaimer}`);
  return lines.join("\n");
}

/**
 * Tạo nội dung file `.ics` cho ngày tái khám (CHỈ khi ngày đã được xác nhận).
 * Trả `null` nếu ngày chưa xác nhận hoặc không hợp lệ (không ném lỗi).
 */
export function buildFollowUpIcs(
  taiKham: PatientFollowUp | null | undefined,
  opts?: { doctorName?: string | null; uid?: string; dtstamp?: Date },
): string | null {
  if (!isFollowUpDateConfirmed(taiKham)) return null;
  try {
    return buildIcs(
      {
        task: "Lịch tái khám",
        owner: opts?.doctorName?.trim() || null,
        due_date: taiKham.date_iso,
      },
      { uid: opts?.uid, dtstamp: opts?.dtstamp },
    );
  } catch {
    return null;
  }
}

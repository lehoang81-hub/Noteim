/**
 * P1 Phase 1.7a — Validator xác định cho Gói bác sĩ (thuần, không đụng DB, không ném lỗi).
 *
 * Thực thi 5 luật cứng bằng code xác định (không để AI tự kiểm):
 * 1. Con số y khoa (liều, mg, ml, viên, lần/ngày, số ngày, huyết áp, đường huyết, nhiệt độ, cân nặng...)
 *    phải xuất hiện trong bản chữ gốc (có chuẩn hóa tiếng Việt nói "năm trăm" -> 500, "1,5" -> 1.5,
 *    "hai lần một ngày" -> 2, "nửa viên" -> 0.5). Lệch -> đặt `null` và thêm `"numbers"` vào `needs_confirmation`.
 * 2. Tên thuốc/hoạt chất phải xuất hiện trong bản chữ gốc (so khớp bỏ dấu). Không có -> xóa khỏi
 *    kết quả, lưu tên vào `removed_ungrounded_meds` và đánh dấu `"medication"` trong `needs_confirmation`.
 * 3. Dị ứng / chống chỉ định / tác dụng phụ: quét bản chữ bằng từ khóa xác định; nếu có nhắc mà AI bỏ sót
 *    thì tự động bổ sung trích dẫn nguyên văn đoạn đó vào khối `tien_su_di_ung` kèm `"allergy"`.
 * 4. Mỗi ý phải có `source_segment_ids` là mã đoạn thật trong bản chữ. Không có nguồn -> không hiện.
 * 5. Ngày tái khám dùng `resolveVietnameseDate` (`lib/vi/date.ts`, giờ Việt Nam UTC+7).
 *    Cụm mơ hồ ("tuần sau nữa", "vài tuần nữa"...) -> `date_iso = null`, `confirmed = false`, `"follow_up"`.
 */
import { DOCTOR_DRAFT_DISCLAIMER_VI } from "../doctor/types.ts";
import { MEDICAL_DRUG_NAMES } from "../vi/medical-terms.ts";
import { resolveVietnameseDate } from "../vi/date.ts";
import { normalizeForMatch } from "./recipient-validator.ts";
import type {
  ClinicalBullet,
  ConfirmationField,
  PatientFollowUp,
  PatientInstructionsOutputData,
  PatientMedicationEntry,
  SoapNoteOutputData,
} from "./types.ts";
import type { ClinicalTranscriptSegment } from "./clinical-prompt.ts";

/* ---------- 1. Chuẩn hóa & trích xuất con số y khoa tiếng Việt ---------- */

const VI_DIGITS: Record<string, number> = {
  khong: 0,
  linh: 0,
  le: 0,
  mot: 1,
  mo: 1,
  hai: 2,
  ba: 3,
  bon: 4,
  tu: 4,
  nam: 5,
  lam: 5,
  nham: 5,
  sau: 6,
  bay: 7,
  tam: 8,
  chin: 9,
};

function canonicalNumberKey(n: number): string {
  if (!Number.isFinite(n)) return "";
  // Làm tròn tới 4 chữ số thập phân để tránh sai số dấu phẩy động (1.5 -> "1.5", 500 -> "500")
  const rounded = Math.round(n * 10_000) / 10_000;
  return String(rounded);
}

/**
 * Chuyển chuỗi chữ số hoặc số đọc bằng chữ tiếng Việt thành tập các giá trị số chuẩn hóa.
 * Hỗ trợ: "500mg", "1,5 viên", "140/90", "38,5 độ", "năm trăm", "hai trăm rưỡi",
 * "một trăm tư", "một rưỡi", "nửa viên", "hai lần một ngày", "bảy phẩy hai", "ba mươi tám độ năm".
 * Không bao giờ ném lỗi.
 */
export function extractNormalizedMedicalNumbers(input: unknown): Set<string> {
  const out = new Set<string>();
  if (typeof input !== "string" || !input.trim()) return out;

  try {
    // 1) Các token dạng chữ số (kể cả số thập phân dùng dấu phẩy hoặc chấm, tỷ số 140/90)
    const digitMatches = input.match(/\d+(?:[.,]\d+)*/g) ?? [];
    for (const raw of digitMatches) {
      // Nếu là dạng phân tách hàng nghìn như 1.000 hoặc 1,000 (3 chữ số sau dấu)
      if (/^\d{1,3}(?:[.,]\d{3})+$/.test(raw)) {
        const asInt = Number(raw.replace(/[.,]/g, ""));
        if (Number.isFinite(asInt)) out.add(canonicalNumberKey(asInt));
      }
      // Dạng thập phân Việt (1,5 -> 1.5) hoặc chuẩn (1.5 -> 1.5)
      const normalizedDecimal = raw.replace(",", ".");
      const asNum = Number(normalizedDecimal);
      if (Number.isFinite(asNum)) out.add(canonicalNumberKey(asNum));
    }

    // 2) Số đọc bằng chữ tiếng Việt (bỏ dấu, thường)
    const norm = normalizeForMatch(input);
    const tokens = norm.split(/[^a-z0-9]+/).filter(Boolean);

    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      const next = tokens[i + 1];
      const next2 = tokens[i + 2];
      const next3 = tokens[i + 3];

      // "nửa" -> 0.5
      if (tok === "nua") {
        out.add("0.5");
        continue;
      }

      // "<chữ số> phẩy/độ <chữ số>" -> vd "bảy phẩy hai" (7.2), "một phẩy năm" (1.5)
      if (tok in VI_DIGITS && (next === "phay" || next === "cham" || next === "do") && next2 && next2 in VI_DIGITS) {
        const val = VI_DIGITS[tok] + VI_DIGITS[next2] / 10;
        out.add(canonicalNumberKey(val));
      }

      // "<chục> <đơn vị> phẩy/độ <thập phân>" -> vd "ba mươi tám độ năm" (38.5)
      if (
        tok in VI_DIGITS &&
        VI_DIGITS[tok] >= 1 &&
        next === "muoi" &&
        next2 &&
        next2 in VI_DIGITS
      ) {
        const base = VI_DIGITS[tok] * 10 + VI_DIGITS[next2];
        out.add(canonicalNumberKey(base));
        if ((next3 === "phay" || next3 === "cham" || next3 === "do") && tokens[i + 4] && tokens[i + 4] in VI_DIGITS) {
          out.add(canonicalNumberKey(base + VI_DIGITS[tokens[i + 4]] / 10));
        }
        if (next3 === "ruoi") {
          out.add(canonicalNumberKey(base + 0.5));
        }
      }

      // "<chữ số> nghìn/ngàn" -> 1000..9000
      if (tok in VI_DIGITS && (next === "nghin" || next === "ngan")) {
        const base = VI_DIGITS[tok] * 1000;
        out.add(canonicalNumberKey(base));
        if (next2 === "ruoi") out.add(canonicalNumberKey(base + 500));
        continue;
      }

      // "<chữ số> trăm [rưỡi | <chục> | <đơn vị>]" -> vd "năm trăm" (500), "hai trăm rưỡi" (250), "một trăm tư" (140)
      if (tok in VI_DIGITS && VI_DIGITS[tok] >= 1 && next === "tram") {
        const base = VI_DIGITS[tok] * 100;
        out.add(canonicalNumberKey(base));
        if (next2 === "ruoi") {
          out.add(canonicalNumberKey(base + 50));
        } else if (next2 === "linh" || next2 === "le") {
          if (next3 && next3 in VI_DIGITS) out.add(canonicalNumberKey(base + VI_DIGITS[next3]));
        } else if (next2 && next2 in VI_DIGITS) {
          if (next3 === "muoi") {
            const tens = base + VI_DIGITS[next2] * 10;
            out.add(canonicalNumberKey(tens));
            if (tokens[i + 4] && tokens[i + 4] in VI_DIGITS) {
              out.add(canonicalNumberKey(tens + VI_DIGITS[tokens[i + 4]]));
            }
          } else {
            // Cách nói tắt tiếng Việt: "một trăm tư" = 140, "một trăm hai" = 120, "tám trăm năm" = 850
            out.add(canonicalNumberKey(base + VI_DIGITS[next2] * 10));
            out.add(canonicalNumberKey(base + VI_DIGITS[next2]));
          }
        }
        continue;
      }

      // "mười <đơn vị>" -> 10..19
      if (tok === "muoi") {
        out.add("10");
        if (next && next in VI_DIGITS && VI_DIGITS[next] > 0) {
          out.add(canonicalNumberKey(10 + VI_DIGITS[next]));
        }
        continue;
      }

      // "<chữ số> mươi" -> 20, 30...90
      if (tok in VI_DIGITS && VI_DIGITS[tok] >= 2 && next === "muoi") {
        out.add(canonicalNumberKey(VI_DIGITS[tok] * 10));
        continue;
      }

      // "<chữ số> rưỡi" -> 1.5, 2.5...
      if (tok in VI_DIGITS && next === "ruoi") {
        out.add(canonicalNumberKey(VI_DIGITS[tok] + 0.5));
      }

      // Số đơn đứng riêng (1..9)
      if (tok in VI_DIGITS && tok !== "linh" && tok !== "le" && tok !== "mo") {
        out.add(canonicalNumberKey(VI_DIGITS[tok]));
      }
    }
  } catch {
    // không bao giờ ném lỗi
  }

  return out;
}

/**
 * Kiểm tra chuỗi kết quả có chứa con số y khoa nào KHÔNG xuất hiện trong tập số của bản chữ không.
 * Bỏ qua số thuần túy là số thứ tự đầu câu không mang nghĩa liều lượng nếu không cần, nhưng
 * với mục y khoa ta kiểm MỌI con số xuất hiện (dạng số học lẫn chữ số tiếng Việt).
 */
export function hasUngroundedMedicalNumbers(
  candidate: string | null | undefined,
  transcriptNumbers: ReadonlySet<string>,
): boolean {
  if (!candidate || typeof candidate !== "string") return false;
  const candidateNumbers = extractNormalizedMedicalNumbers(candidate);
  if (candidateNumbers.size === 0) return false;
  for (const num of candidateNumbers) {
    if (!num) continue;
    if (!transcriptNumbers.has(num)) {
      return true;
    }
  }
  return false;
}

/* ---------- 2. Kiểm tra tên thuốc / hoạt chất ---------- */

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsWholePhrase(haystackNorm: string, needleNorm: string): boolean {
  if (!needleNorm || needleNorm.length < 2) return false;
  const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(needleNorm)}(?:$|[^a-z0-9])`);
  return re.test(haystackNorm);
}

/** Tách phần tên gốc của thuốc khi AI viết kèm hàm lượng (vd "Amoxicillin 500mg" -> "amoxicillin"). */
function extractCoreDrugName(raw: string): string {
  return normalizeForMatch(
    raw
      .replace(/\b\d+(?:[.,]\d+)?\s*(?:mg|mcg|g|ml|ui|iu|%|vien|goi|ong)\b/gi, " ")
      .replace(/[()[\]]/g, " "),
  );
}

export function isDrugMentionedInTranscript(
  drugName: unknown,
  normalizedTranscript: string,
): boolean {
  if (typeof drugName !== "string" || !drugName.trim()) return false;
  const fullNorm = normalizeForMatch(drugName);
  if (fullNorm && containsWholePhrase(normalizedTranscript, fullNorm)) return true;

  const coreNorm = extractCoreDrugName(drugName);
  if (!coreNorm || coreNorm.length < 2) return false;
  if (containsWholePhrase(normalizedTranscript, coreNorm)) return true;

  // Hỗ trợ tên thuốc ghép kiểu "Amoxicillin / Acid clavulanic" -> mọi phần có nghĩa phải xuất hiện
  const parts = coreNorm
    .split(/\s*(?:\/|\+|va|and)\s*/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 3);
  if (parts.length > 1) {
    return parts.every((part) => containsWholePhrase(normalizedTranscript, part));
  }
  return false;
}

/** Tìm các tên thuốc đã biết xuất hiện trong 1 ý SOAP nhưng hoàn toàn KHÔNG có trong bản chữ. */
function findUngroundedKnownDrugsInText(
  text: string,
  normalizedTranscript: string,
  knownDrugsNorm: ReadonlyArray<{ raw: string; norm: string }>,
): string[] {
  const normText = normalizeForMatch(text);
  if (!normText) return [];
  const missing: string[] = [];
  for (const drug of knownDrugsNorm) {
    if (drug.norm.length < 4) continue;
    if (containsWholePhrase(normText, drug.norm) && !containsWholePhrase(normalizedTranscript, drug.norm)) {
      missing.push(drug.raw);
    }
  }
  return missing;
}

/* ---------- 3. Quét từ khóa dị ứng / chống chỉ định / tác dụng phụ ---------- */

const ALLERGY_PATTERNS = [
  /\bdi ung\b/,
  /\bchong chi dinh\b/,
  /\bman cam\b/,
  /\btac dung phu\b/,
  /\bnoi man\b/,
  /\bphat ban\b/,
  /\bsoc phan ve\b/,
  /\bki thuoc\b/,
  /\bky thuoc\b/,
  /\bkhong dung duoc\b/,
  /\bkhong uong duoc\b/,
];

export function segmentMentionsAllergy(text: unknown): boolean {
  if (typeof text !== "string" || !text.trim()) return false;
  const norm = normalizeForMatch(text);
  return ALLERGY_PATTERNS.some((re) => re.test(norm));
}

/* ---------- 4. Quy đổi ngày tái khám (dùng lib/vi/date.ts) ---------- */

const EXTRA_AMBIGUOUS_FOLLOWUP_PATTERNS = [
  /\btuan sau nua\b/,
  /\bvai tuan\b/,
  /\bvai ngay\b/,
  /\bkhi nao het thuoc\b/,
  /\bkhi het thuoc\b/,
  /\bneu chua do\b/,
  /\bneu khong do\b/,
  /\bthang sau nua\b/,
  /\bmay ngay nua\b/,
];

export function resolveClinicalFollowUpDate(
  rawDateText: string | null | undefined,
  referenceDateVN: Date | string = new Date(),
): {
  date_iso: string | null;
  date_text: string | null;
  confirmed: boolean;
  needs_confirmation: ConfirmationField[];
} {
  const cleanText = typeof rawDateText === "string" ? rawDateText.trim().slice(0, 120) : "";
  if (!cleanText) {
    return {
      date_iso: null,
      date_text: null,
      confirmed: false,
      needs_confirmation: ["follow_up"],
    };
  }

  const norm = normalizeForMatch(cleanText);
  if (EXTRA_AMBIGUOUS_FOLLOWUP_PATTERNS.some((re) => re.test(norm))) {
    return {
      date_iso: null,
      date_text: cleanText,
      confirmed: false,
      needs_confirmation: ["follow_up"],
    };
  }

  // Hỗ trợ "N ngày nữa" (ví dụ "7 ngày nữa", "3 ngày sau") tính theo ngày VN UTC+7
  const inDaysMatch = norm.match(/\b(\d{1,2})\s*ngay\s*(?:nua|sau)\b/);
  if (inDaysMatch) {
    const days = Number(inDaysMatch[1]);
    if (Number.isFinite(days) && days >= 1 && days <= 90) {
      const ref = typeof referenceDateVN === "string" ? new Date(referenceDateVN) : referenceDateVN;
      const baseMs = Number.isNaN(ref.getTime()) ? Date.now() : ref.getTime();
      const vnDate = new Date(baseMs + 7 * 3600_000 + days * 86_400_000);
      const iso = `${vnDate.getUTCFullYear()}-${String(vnDate.getUTCMonth() + 1).padStart(2, "0")}-${String(vnDate.getUTCDate()).padStart(2, "0")}`;
      return {
        date_iso: iso,
        date_text: cleanText,
        confirmed: false,
        needs_confirmation: ["follow_up"],
      };
    }
  }

  const resolved = resolveVietnameseDate(cleanText, referenceDateVN);
  if (!resolved.date) {
    return {
      date_iso: null,
      date_text: cleanText,
      confirmed: false,
      needs_confirmation: ["follow_up"],
    };
  }

  const confirmed = !resolved.needsConfirmation;
  return {
    date_iso: resolved.date,
    date_text: cleanText,
    confirmed,
    needs_confirmation: confirmed ? [] : ["follow_up"],
  };
}

/* ---------- 5. Validator tổng hợp cho cả SOAP + Dặn dò ---------- */

export type RawClinicalBullet = {
  text?: unknown;
  source_segment_ids?: unknown;
};

export type RawClinicalBundle = {
  soap_note?: {
    ly_do_kham?: unknown;
    benh_su?: unknown;
    tien_su_di_ung?: unknown;
    thuoc_dang_dung?: unknown;
    kham_xet_nghiem?: {
      chu_quan?: unknown;
      khach_quan?: unknown;
    };
    danh_gia?: unknown;
    ke_hoach?: unknown;
  };
  patient_instructions?: {
    thuoc?: unknown;
    can_kieng?: unknown;
    dau_hieu_can_di_kham_ngay?: unknown;
    tai_kham?: {
      date_text?: unknown;
      note?: unknown;
      source_segment_ids?: unknown;
    } | null;
  };
};

export type ValidatedClinicalBundle = {
  soap_note: SoapNoteOutputData;
  patient_instructions: PatientInstructionsOutputData;
};

function filterValidSegmentIds(
  rawIds: unknown,
  segmentById: ReadonlyMap<string, ClinicalTranscriptSegment>,
): string[] {
  if (!Array.isArray(rawIds)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of rawIds) {
    if (typeof id !== "string") continue;
    const trimmed = id.trim();
    if (!trimmed || seen.has(trimmed) || !segmentById.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function buildSourceQuote(
  ids: string[],
  segmentById: ReadonlyMap<string, ClinicalTranscriptSegment>,
): string | null {
  if (ids.length === 0) return null;
  const joined = ids
    .map((id) => segmentById.get(id)?.text?.trim() ?? "")
    .filter(Boolean)
    .join(" ")
    .slice(0, 600);
  return joined || null;
}

/**
 * Chạy toàn bộ bộ kiểm tra xác định trên kết quả AI thô (SOAP + Dặn dò).
 * Không bao giờ ném lỗi với đầu vào bất kỳ.
 */
export function validateClinicalBundle(
  raw: unknown,
  segments: ClinicalTranscriptSegment[],
  opts?: {
    referenceDateVN?: Date | string;
    customTerms?: string[];
  },
): ValidatedClinicalBundle {
  const safeSegments = Array.isArray(segments)
    ? segments.filter((s) => s && typeof s.id === "string" && typeof s.text === "string")
    : [];
  const segmentById = new Map(safeSegments.map((s) => [s.id, s]));
  const combinedRaw = safeSegments.map((s) => s.text).join(" ");
  const normalizedTranscript = normalizeForMatch(combinedRaw);
  const transcriptNumbers = extractNormalizedMedicalNumbers(combinedRaw);

  const knownDrugEntries = [
    ...MEDICAL_DRUG_NAMES,
    ...(Array.isArray(opts?.customTerms) ? opts.customTerms : []),
  ]
    .filter((d): d is string => typeof d === "string" && d.trim().length >= 3)
    .map((rawName) => ({ raw: rawName.trim(), norm: normalizeForMatch(rawName) }))
    .filter((e) => e.norm.length >= 3);

  const bundle = (raw && typeof raw === "object" ? raw : {}) as RawClinicalBundle;
  const rawSoap = bundle.soap_note && typeof bundle.soap_note === "object" ? bundle.soap_note : {};
  const rawInst =
    bundle.patient_instructions && typeof bundle.patient_instructions === "object"
      ? bundle.patient_instructions
      : {};

  const soapNeeds = new Set<ConfirmationField>();
  const instNeeds = new Set<ConfirmationField>();
  const soapRemovedMeds = new Set<string>();
  const instRemovedMeds = new Set<string>();

  const validateBullets = (
    rawList: unknown,
    limit: number,
    checkKnownDrugs: boolean,
    parentNeeds: Set<ConfirmationField>,
    parentRemovedMeds: Set<string>,
  ): ClinicalBullet[] => {
    if (!Array.isArray(rawList)) return [];
    const out: ClinicalBullet[] = [];
    for (const item of rawList) {
      if (out.length >= limit) break;
      if (!item || typeof item !== "object") continue;
      const obj = item as RawClinicalBullet;
      const rawText = typeof obj.text === "string" ? obj.text.trim().slice(0, 600) : "";
      if (!rawText) continue;

      // Luật 3: Không có source_segment_ids thật -> không hiện
      const sourceIds = filterValidSegmentIds(obj.source_segment_ids, segmentById);
      if (sourceIds.length === 0) continue;

      // Luật 2 (trên ý có tên thuốc): nếu chứa tên thuốc đã biết không có trong bản chữ -> bỏ và đánh dấu
      if (checkKnownDrugs) {
        const ungroundedDrugs = findUngroundedKnownDrugsInText(
          rawText,
          normalizedTranscript,
          knownDrugEntries,
        );
        if (ungroundedDrugs.length > 0) {
          for (const d of ungroundedDrugs) parentRemovedMeds.add(d);
          parentNeeds.add("medication");
          continue;
        }
      }

      const sourceQuote = buildSourceQuote(sourceIds, segmentById);
      const itemNeeds = new Set<ConfirmationField>();

      // Luật 1: Con số y khoa lệch bản chữ -> đặt text = null + gắn "numbers" (giữ source_quote gốc để bác sĩ kiểm)
      let text: string | null = rawText;
      if (hasUngroundedMedicalNumbers(rawText, transcriptNumbers)) {
        text = null;
        itemNeeds.add("numbers");
        parentNeeds.add("numbers");
      }

      out.push({
        text,
        source_quote: sourceQuote,
        source_segment_ids: sourceIds,
        needs_confirmation: Array.from(itemNeeds),
      });
    }
    return out;
  };

  // --- SOAP ---
  const ly_do_kham = validateBullets(rawSoap.ly_do_kham, 20, false, soapNeeds, soapRemovedMeds);
  const benh_su = validateBullets(rawSoap.benh_su, 30, false, soapNeeds, soapRemovedMeds);
  const allergyItems = validateBullets(rawSoap.tien_su_di_ung, 20, false, soapNeeds, soapRemovedMeds);
  const thuoc_dang_dung = validateBullets(rawSoap.thuoc_dang_dung, 30, true, soapNeeds, soapRemovedMeds);
  const rawKham =
    rawSoap.kham_xet_nghiem && typeof rawSoap.kham_xet_nghiem === "object"
      ? rawSoap.kham_xet_nghiem
      : {};
  const kham_chu_quan = validateBullets(rawKham.chu_quan, 30, false, soapNeeds, soapRemovedMeds);
  const kham_khach_quan = validateBullets(rawKham.khach_quan, 30, false, soapNeeds, soapRemovedMeds);
  const danh_gia = validateBullets(rawSoap.danh_gia, 20, false, soapNeeds, soapRemovedMeds);
  const ke_hoach = validateBullets(rawSoap.ke_hoach, 30, true, soapNeeds, soapRemovedMeds);

  // Luật 3 (Dị ứng/chống chỉ định): quét trực tiếp bản chữ; nếu AI bỏ sót đoạn nào thì tự chèn nguyên văn
  const citedAllergySegIds = new Set<string>();
  for (const item of allergyItems) {
    for (const id of item.source_segment_ids) citedAllergySegIds.add(id);
  }
  const allergySegments = safeSegments.filter((seg) => segmentMentionsAllergy(seg.text));
  for (const seg of allergySegments) {
    if (!citedAllergySegIds.has(seg.id) && allergyItems.length < 20) {
      const quote = seg.text.trim().slice(0, 600);
      allergyItems.push({
        text: quote,
        source_quote: quote,
        source_segment_ids: [seg.id],
        needs_confirmation: ["allergy"],
      });
      soapNeeds.add("allergy");
    }
  }
  const hasAllergyMention = allergySegments.length > 0 || allergyItems.length > 0;

  // --- DẶN DÒ BỆNH NHÂN ---
  const thuoc: PatientMedicationEntry[] = [];
  if (Array.isArray(rawInst.thuoc)) {
    for (const entry of rawInst.thuoc) {
      if (thuoc.length >= 30) break;
      if (!entry || typeof entry !== "object") continue;
      const obj = entry as Record<string, unknown>;
      const tenThuoc = typeof obj.ten_thuoc === "string" ? obj.ten_thuoc.trim().slice(0, 160) : "";
      if (!tenThuoc) continue;

      const sourceIds = filterValidSegmentIds(obj.source_segment_ids, segmentById);
      if (sourceIds.length === 0) continue;

      // Luật 2: Tên thuốc không xuất hiện trong bản chữ -> xóa khỏi kết quả + đánh dấu cần xác nhận
      if (!isDrugMentionedInTranscript(tenThuoc, normalizedTranscript)) {
        instRemovedMeds.add(tenThuoc);
        instNeeds.add("medication");
        continue;
      }

      const medNeeds = new Set<ConfirmationField>();
      let lieuDung = typeof obj.lieu_dung === "string" && obj.lieu_dung.trim()
        ? obj.lieu_dung.trim().slice(0, 160)
        : null;
      let cachDung = typeof obj.cach_dung === "string" && obj.cach_dung.trim()
        ? obj.cach_dung.trim().slice(0, 240)
        : null;
      let soNgay = typeof obj.so_ngay === "string" && obj.so_ngay.trim()
        ? obj.so_ngay.trim().slice(0, 80)
        : null;

      // Luật 1: Lệch con số y khoa -> đặt null + thêm "numbers" vào needs_confirmation
      if (lieuDung && hasUngroundedMedicalNumbers(lieuDung, transcriptNumbers)) {
        lieuDung = null;
        medNeeds.add("numbers");
        instNeeds.add("numbers");
      }
      if (cachDung && hasUngroundedMedicalNumbers(cachDung, transcriptNumbers)) {
        cachDung = null;
        medNeeds.add("numbers");
        instNeeds.add("numbers");
      }
      if (soNgay && hasUngroundedMedicalNumbers(soNgay, transcriptNumbers)) {
        soNgay = null;
        medNeeds.add("numbers");
        instNeeds.add("numbers");
      }

      thuoc.push({
        ten_thuoc: tenThuoc,
        lieu_dung: lieuDung,
        cach_dung: cachDung,
        so_ngay: soNgay,
        source_segment_ids: sourceIds,
        needs_confirmation: Array.from(medNeeds),
      });
    }
  }

  const can_kieng = validateBullets(rawInst.can_kieng, 20, false, instNeeds, instRemovedMeds);
  const dau_hieu_can_di_kham_ngay = validateBullets(
    rawInst.dau_hieu_can_di_kham_ngay,
    20,
    false,
    instNeeds,
    instRemovedMeds,
  );

  // Ngày tái khám
  let tai_kham: PatientFollowUp | null = null;
  if (rawInst.tai_kham && typeof rawInst.tai_kham === "object") {
    const tk = rawInst.tai_kham;
    const sourceIds = filterValidSegmentIds(tk.source_segment_ids, segmentById);
    const rawDateText = typeof tk.date_text === "string" ? tk.date_text.trim().slice(0, 120) : "";
    const rawNote = typeof tk.note === "string" ? tk.note.trim().slice(0, 300) : null;
    if (sourceIds.length > 0 && (rawDateText || rawNote)) {
      const resolved = resolveClinicalFollowUpDate(rawDateText, opts?.referenceDateVN ?? new Date());
      if (resolved.needs_confirmation.length > 0) {
        instNeeds.add("follow_up");
      }
      tai_kham = {
        date_iso: resolved.date_iso,
        date_text: resolved.date_text,
        confirmed: resolved.confirmed,
        note: rawNote || null,
        source_segment_ids: sourceIds,
        needs_confirmation: resolved.needs_confirmation,
      };
    }
  }

  return {
    soap_note: {
      disclaimer: DOCTOR_DRAFT_DISCLAIMER_VI,
      ly_do_kham,
      benh_su,
      tien_su_di_ung: {
        has_allergy_mention: hasAllergyMention,
        items: allergyItems,
      },
      thuoc_dang_dung,
      kham_xet_nghiem: {
        chu_quan: kham_chu_quan,
        khach_quan: kham_khach_quan,
      },
      danh_gia,
      ke_hoach,
      needs_confirmation: Array.from(soapNeeds),
      removed_ungrounded_meds: Array.from(soapRemovedMeds),
    },
    patient_instructions: {
      disclaimer: DOCTOR_DRAFT_DISCLAIMER_VI,
      thuoc,
      can_kieng,
      dau_hieu_can_di_kham_ngay,
      tai_kham,
      needs_confirmation: Array.from(instNeeds),
      removed_ungrounded_meds: Array.from(instRemovedMeds),
    },
  };
}

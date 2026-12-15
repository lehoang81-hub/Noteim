/**
 * P3-01 — Validator xác định cho hồ sơ nhu cầu `needs_profile` của Gói KTS
 * (thuần, không đụng DB, không ném lỗi — khuôn `lib/outputs/legal-validator.ts`).
 *
 * Thực thi các luật cứng bằng code xác định (không để AI tự kiểm):
 * 1. Khóa liệt kê: giá trị `daily`/`cut_first`/khóa ưu tiên-không gian-ngân
 *    sách CHỈ nhận khi nằm trong bảng của Archi-Flow
 *    (`lib/kts/archiflow-keys.ts` — nguồn `brief-rules.ts` @8ecbb5f); ngoài
 *    bảng → null + "cần xác nhận" (không đoán). AI đợt này chỉ trả nhãn, không
 *    đề xuất khóa: khi dữ liệu AI có `key` thì đối chiếu bảng, trong bảng giữ,
 *    ngoài bảng null.
 * 2. Số tiền: chỉ có giá trị khi tìm thấy trong bản chép qua
 *    `lib/vi/money.ts` ("bốn tỷ rưỡi"); không có thì null + "cần xác nhận".
 * 3. Evidence: mọi trường có giá trị phải có mục trong `evidence_index` — câu
 *    khách nói ≤200 ký tự LẤY TỪ BẢN CHÉP (không dùng câu AI tự viết) + mốc
 *    giây + người nói (chưa đặt tên → speaker null + speaker_named false, khuôn
 *    P1.13). Trường không có nguồn → loại khỏi hồ sơ + `removed_fields`.
 * 4. Cấm cụm "đã kiểm tra pháp lý" / "bằng chứng pháp lý": cắt/null trường vi phạm.
 * 5. Mâu thuẫn chỉ ghi lập trường (ai muốn gì) — không có trường đúng/sai.
 * 6. `speaker_reliability: "low"` (buổi nhiều người nói chồng bất ổn) giữ nguyên
 *    vào hồ sơ để UI cảnh báo; evidence vẫn hợp lệ với speaker null.
 */
import { KTS_DRAFT_DISCLAIMER_VI } from "../kts/types.ts";
import {
  BUDGET_KEYS,
  CUT_FIRST_KEYS,
  PRIORITY_KEYS,
  SPACE_KEYS,
  DAILY_COOK_KEYS,
  DAILY_DISH_KEYS,
  DAILY_NIGHT_WAKE_KEYS,
  DAILY_WAKE_KEYS,
  isKnownKey,
  SPACE_STANCE_KEYS,
} from "../kts/archiflow-keys.ts";
import { extractMentionedAmountsVnd } from "../vi/money.ts";
import { normalizeForMatch } from "./recipient-validator.ts";
import type { NeedsProfileOutputData, NeedsEvidence } from "./types.ts";
import type { NeedsTranscriptSegment } from "./needs-prompt.ts";

/* Cụm cấm tuyệt đối (đặc tả P3 mục 15) — so khớp không dấu trên bản chữ của đầu ra AI */
const FORBIDDEN_PATTERNS: RegExp[] = [
  /da kiem tra phap ly/,
  /bang chung phap ly/,
  /da xac nhan quy hoach/,
];

export function hasForbiddenNeedsPhrase(text: string): boolean {
  try {
    const norm = normalizeForMatch(text);
    return FORBIDDEN_PATTERNS.some((re) => re.test(norm));
  } catch {
    return false;
  }
}

function hasForbiddenPhrase(text: string): boolean {
  return hasForbiddenNeedsPhrase(text);
}

function stripForbidden(text: string): string | null {
  if (!hasForbiddenPhrase(text)) return text;
  return null;
}

/** Làm tròn số nguyên an toàn cho members; sai → null. */
function safeCount(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 30) return null;
  return Math.round(n);
}

function safeStr(raw: unknown, max: number): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().slice(0, max);
  return cleaned || null;
}

function cleanIds(raw: unknown, segmentIds: ReadonlySet<string>): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const id of raw) {
    if (typeof id !== "string") continue;
    const trimmed = id.trim();
    if (trimmed && segmentIds.has(trimmed) && !out.includes(trimmed)) out.push(trimmed);
  }
  return out;
}

/**
 * Chạy toàn bộ bộ kiểm tra xác định trên kết quả AI thô của `needs_profile`.
 * Không bao giờ ném lỗi với đầu vào bất kỳ.
 */
export function validateNeedsProfile(
  raw: unknown,
  segments: NeedsTranscriptSegment[],
  opts?: { speakerReliability?: "ok" | "low" },
): NeedsProfileOutputData {
  const safeSegments: NeedsTranscriptSegment[] = Array.isArray(segments)
    ? segments.filter(
        (s) => s && typeof s.id === "string" && typeof s.text === "string",
      )
    : [];
  const segmentById = new Map(safeSegments.map((s) => [s.id, s]));
  const segmentIds = new Set(segmentById.keys());
  const combinedRaw = safeSegments.map((s) => s.text).join(" ");
  const mentionedAmounts = extractMentionedAmountsVnd(combinedRaw);

  const removed: string[] = [];
  const evidence: Record<string, NeedsEvidence> = {};
  const fieldStatus: Record<string, "ai_extracted" | "client_confirmed" | "architect_edited"> = {};

  const mark = (path: string) => {
    fieldStatus[path] = "ai_extracted";
  };
  const drop = (path: string) => {
    if (!removed.includes(path)) removed.push(path);
    delete evidence[path];
    delete fieldStatus[path];
  };

  /** Dựng bằng chứng từ mã đoạn: câu lấy từ BẢN CHÉP, không dùng câu AI tự viết. */
  const buildEvidence = (ids: string[], path: string): boolean => {
    if (ids.length === 0) {
      drop(path);
      return false;
    }
    const seg = segmentById.get(ids[0])!;
    const quote = seg.text.trim().slice(0, 200);
    if (!quote) {
      drop(path);
      return false;
    }
    const speakerName = safeStr(seg.speaker_name, 120);
    evidence[path] = {
      quote,
      timestamp_sec: Number.isFinite(seg.start_sec) ? Math.max(0, Math.round(seg.start_sec)) : 0,
      speaker: speakerName,
      speaker_named: speakerName !== null,
    };
    mark(path);
    return true;
  };

  const bundle = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const rawProfile =
    bundle.needs_profile && typeof bundle.needs_profile === "object"
      ? (bundle.needs_profile as Record<string, unknown>)
      : bundle;

  /* ---------- members ---------- */
  const rawMembers =
    rawProfile.members && typeof rawProfile.members === "object"
      ? (rawProfile.members as Record<string, unknown>)
      : {};
  const members = {
    elders: null as number | null,
    adults: null as number | null,
    kidsUnder10: null as number | null,
    kidsOver10: null as number | null,
    helper: null as number | null,
    workFromHome: null as number | null,
    pets: null as number | null,
  };
  const membersIds = cleanIds(rawMembers.source_segment_ids, segmentIds);
  const memberKeys = ["elders", "adults", "kidsUnder10", "kidsOver10", "helper", "workFromHome", "pets"] as const;
  let anyMember = false;
  for (const key of memberKeys) {
    const count = safeCount(rawMembers[key]);
    if (count === null) continue;
    if (!buildEvidence(membersIds, `members.${key}`)) continue;
    members[key] = count;
    anyMember = true;
  }
  void anyMember;

  /* ---------- member_roles ---------- */
  const memberRoles: NeedsProfileOutputData["member_roles"] = [];
  if (Array.isArray(rawProfile.member_roles)) {
    for (const item of rawProfile.member_roles) {
      if (memberRoles.length >= 10) break;
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const label = safeStr(obj.label, 120);
      if (!label) continue;
      const ids = cleanIds(obj.source_segment_ids, segmentIds);
      const path = `member_roles[${memberRoles.length}]`;
      if (!buildEvidence(ids, path)) continue;
      const roleText = safeStr(obj.relation, 120);
      const decisionText = safeStr(obj.decision_role, 60);
      if (roleText && hasForbiddenPhrase(roleText)) continue;
      memberRoles.push({ label, relation: roleText, decision_role: decisionText });
    }
  }

  /* ---------- daily — CHỈ giá trị nằm trong bảng Archi-Flow ---------- */
  const rawDaily =
    rawProfile.daily && typeof rawProfile.daily === "object"
      ? (rawProfile.daily as Record<string, unknown>)
      : {};
  const dailyIds = cleanIds(rawDaily.source_segment_ids, segmentIds);
  const daily: NeedsProfileOutputData["daily"] = { wake: null, cook: null, dish: null, nightWake: null };
  const dailyTables: Array<{ field: string; table: readonly string[] }> = [
    { field: "wake", table: DAILY_WAKE_KEYS },
    { field: "cook", table: DAILY_COOK_KEYS },
    { field: "dish", table: DAILY_DISH_KEYS },
    { field: "nightWake", table: DAILY_NIGHT_WAKE_KEYS },
  ];
  for (const { field, table } of dailyTables) {
    const value = safeStr(rawDaily[field], 20);
    if (!value) continue;
    if (!isKnownKey(table, value)) {
      drop(`daily.${field}`);
      continue;
    }
    if (!buildEvidence(dailyIds, `daily.${field}`)) continue;
    daily[field as keyof NeedsProfileOutputData["daily"]] = value;
  }

  /* ---------- priorities — tối đa 5, giữ thứ tự khách nói ---------- */
  const priorities: NeedsProfileOutputData["priorities"] = [];
  if (Array.isArray(rawProfile.priorities)) {
    for (const item of rawProfile.priorities) {
      if (priorities.length >= 5) break;
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const label = safeStr(obj.label, 200);
      if (!label) continue;
      const stripped = stripForbidden(label);
      if (!stripped) continue;
      const ids = cleanIds(obj.source_segment_ids, segmentIds);
      const path = `priorities[${priorities.length}]`;
      if (!buildEvidence(ids, path)) continue;
      // Khóa ưu tiên CHỈ nhận khi nằm trong PRIORITY_KEYS (brief-rules.ts @8ecbb5f);
      // AI đợt này chỉ trả label — nếu dữ liệu có key thì đối chiếu, ngoài bảng → null + chip "Cần xác nhận"
      const rawPriorityKey = safeStr(obj.key, 60);
      priorities.push({
        label: stripped,
        key: rawPriorityKey && isKnownKey(PRIORITY_KEYS, rawPriorityKey) ? rawPriorityKey : null,
      });
    }
  }

  /* ---------- spaces ---------- */
  const spaces: NeedsProfileOutputData["spaces"] = [];
  if (Array.isArray(rawProfile.spaces)) {
    for (const item of rawProfile.spaces) {
      if (spaces.length >= 10) break;
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const label = safeStr(obj.label, 120);
      if (!label) continue;
      const ids = cleanIds(obj.source_segment_ids, segmentIds);
      const path = `spaces[${spaces.length}]`;
      if (!buildEvidence(ids, path)) continue;
      const stance = safeStr(obj.stance, 20);
      const stanceKey = stance && isKnownKey(SPACE_STANCE_KEYS, stance) ? stance : null;
      // Khóa không gian CHỈ nhận khi nằm trong SPACE_KEYS; ngoài bảng → null + chip
      const rawSpaceKey = safeStr(obj.key, 60);
      spaces.push({
        key: rawSpaceKey && isKnownKey(SPACE_KEYS, rawSpaceKey) ? rawSpaceKey : null,
        label,
        stance: stanceKey as "like" | "dislike" | "skip" | null,
      });
    }
  }

  /* ---------- budget — số tiền phải tìm thấy trong bản chép ---------- */
  const rawBudget =
    rawProfile.budget && typeof rawProfile.budget === "object"
      ? (rawProfile.budget as Record<string, unknown>)
      : {};
  const budgetIds = cleanIds(rawBudget.source_segment_ids, segmentIds);
  const budget = {
    total_vnd: null as number | null,
    category_hints_vnd: [] as NeedsProfileOutputData["budget"]["category_hints_vnd"],
    cut_first: null as string | null,
  };
  const rawTotal = Number(rawBudget.total_vnd);
  if (Number.isFinite(rawTotal) && rawTotal > 0 && mentionedAmounts.has(rawTotal)) {
    if (buildEvidence(budgetIds, "budget.total_vnd")) {
      budget.total_vnd = rawTotal;
    }
  } else if (rawBudget.total_vnd !== null && rawBudget.total_vnd !== undefined) {
    drop("budget.total_vnd");
  }
  if (Array.isArray(rawBudget.category_hints_vnd)) {
    for (const item of rawBudget.category_hints_vnd) {
      if (budget.category_hints_vnd.length >= 8) break;
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const label = safeStr(obj.label, 120);
      if (!label) continue;
      const ids = cleanIds(obj.source_segment_ids, segmentIds);
      const path = `budget.category_hints_vnd[${budget.category_hints_vnd.length}]`;
      if (!buildEvidence(ids, path)) continue;
      let amount: number | null = null;
      const rawAmount = Number(obj.amount_vnd);
      if (Number.isFinite(rawAmount) && rawAmount > 0 && mentionedAmounts.has(rawAmount)) {
        amount = rawAmount;
      } else if (obj.amount_vnd !== null && obj.amount_vnd !== undefined) {
        mark(`${path}.amount`);
      }
      // Khóa hạng mục CHỈ nhận khi nằm trong BUDGET_KEYS; ngoài bảng → null + chip
      const rawHintKey = safeStr(obj.key, 60);
      budget.category_hints_vnd.push({
        key: rawHintKey && isKnownKey(BUDGET_KEYS, rawHintKey) ? rawHintKey : null,
        label,
        amount_vnd: amount,
      });
    }
  }
  const rawCutFirst = safeStr(rawBudget.cut_first, 40);
  if (rawCutFirst && isKnownKey(CUT_FIRST_KEYS, rawCutFirst)) {
    if (buildEvidence(budgetIds, "budget.cut_first")) {
      budget.cut_first = rawCutFirst;
    }
  } else if (rawCutFirst) {
    drop("budget.cut_first");
  }

  /* ---------- notes — nguyên văn khách nói ---------- */
  const rawNotes =
    rawProfile.notes && typeof rawProfile.notes === "object"
      ? (rawProfile.notes as Record<string, unknown>)
      : {};
  const notes = { not_accept: null as string | null, current_home: null as string | null };
  for (const field of ["not_accept", "current_home"] as const) {
    const obj = rawNotes[field];
    if (!obj || typeof obj !== "object") continue;
    const o = obj as Record<string, unknown>;
    const label = safeStr(o.label, 600);
    if (!label) continue;
    const stripped = stripForbidden(label);
    if (!stripped) continue;
    const ids = cleanIds(o.source_segment_ids, segmentIds);
    if (!buildEvidence(ids, `notes.${field}`)) continue;
    notes[field] = stripped;
  }

  /* ---------- site — chỉ điều khách NÓI + danh sách cần kiểm ---------- */
  const rawSite =
    rawProfile.site && typeof rawProfile.site === "object"
      ? (rawProfile.site as Record<string, unknown>)
      : {};
  const statedFacts: NeedsProfileOutputData["site"]["stated_facts"] = [];
  if (Array.isArray(rawSite.stated_facts)) {
    for (const item of rawSite.stated_facts) {
      if (statedFacts.length >= 10) break;
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const text = safeStr(obj.text, 300);
      if (!text) continue;
      const stripped = stripForbidden(text);
      if (!stripped) continue;
      const ids = cleanIds(obj.source_segment_ids, segmentIds);
      const path = `site.stated_facts[${statedFacts.length}]`;
      if (!buildEvidence(ids, path)) continue;
      statedFacts.push({ text: stripped });
    }
  }
  const needsVerification: string[] = [];
  if (Array.isArray(rawSite.needs_verification)) {
    for (const item of rawSite.needs_verification) {
      if (needsVerification.length >= 10) break;
      const text = safeStr(item, 120);
      if (!text) continue;
      const stripped = stripForbidden(text);
      if (!stripped) continue;
      if (!needsVerification.includes(stripped)) needsVerification.push(stripped);
    }
  }

  /* ---------- conflicts — chỉ lập trường, không phán ---------- */
  const conflicts: NeedsProfileOutputData["conflicts"] = [];
  if (Array.isArray(rawProfile.conflicts)) {
    for (const item of rawProfile.conflicts) {
      if (conflicts.length >= 5) break;
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const topic = safeStr(obj.topic, 120);
      if (!topic || !Array.isArray(obj.positions)) continue;
      const positions: NeedsProfileOutputData["conflicts"][number]["positions"] = [];
      for (const pos of obj.positions) {
        if (positions.length >= 4) break;
        if (!pos || typeof pos !== "object") continue;
        const p = pos as Record<string, unknown>;
        const wants = safeStr(p.wants, 300);
        if (!wants) continue;
        const stripped = stripForbidden(wants);
        if (!stripped) continue;
        const ids = cleanIds(p.source_segment_ids, segmentIds);
        const path = `conflicts[${conflicts.length}].positions[${positions.length}]`;
        if (!buildEvidence(ids, path)) continue;
        positions.push({ who: safeStr(p.who, 120), wants: stripped });
      }
      if (positions.length >= 2) {
        conflicts.push({ topic, positions });
      }
    }
  }

  /* Dọn evidence của các trường đã bị drop nhưng chưa chắc đã qua buildEvidence */
  for (const path of removed) {
    delete evidence[path];
    delete fieldStatus[path];
  }

  return {
    disclaimer: KTS_DRAFT_DISCLAIMER_VI,
    members,
    member_roles: memberRoles,
    daily,
    priorities,
    spaces,
    budget,
    notes,
    site: { stated_facts: statedFacts, needs_verification: needsVerification },
    conflicts,
    field_status: fieldStatus,
    evidence_index: evidence,
    speaker_reliability: opts?.speakerReliability === "low" ? "low" : "ok",
    removed_fields: removed.slice(0, 30),
  };
}

/**
 * Schema Drizzle — toàn bộ §1.4 (PR 02, đặc tả C1 `docs/12-auth-db-group-spec.md`).
 *
 * **Schema Postgres `noteim`**: dự án dùng chung project Supabase với app khác,
 * mọi bảng nằm trong schema `noteim` (không đụng `public`). Xác thực trên
 * Supabase bằng role `noteim_app` (DATABASE_URL trên máy chủ trỏ tới role này;
 * chỉ đọc từ biến môi trường, không ghi khóa vào code).
 *
 * Quy ước:
 * - Tên bảng trùng 1-1 §1.4; cột snake_case trùng trường Zod trong
 *   `lib/data/types.ts` (nguồn sự thật hình dạng dữ liệu).
 * - **Id client sinh giữ kiểu text** (session, folder, contact, glossary,
 *   action item, share link, biên nhận) để di trú giữ nguyên mọi id (§1.2);
 *   id người dùng là uuid do máy chủ sinh (`users.id`).
 * - Phần linh hoạt (peaks, spans, translations, words, listening_map, topics,
 *   consent, result_json…) để JSONB thay vì bảng con — khớp hình dạng
 *   repository hiện tại, ít rủi ro di trú (đúng ghi chú §1.4).
 * - Thời điểm dùng timestamptz; thời lượng/giây dùng integer/doublePrecision;
 *   ngày dạng chuỗi ISO (due_date) giữ text đúng kiểu Zod hiện có.
 * - Ràng buộc chống trùng cho seed chạy lại (`scripts/db-seed.mjs` dùng
 *   `ON CONFLICT … DO NOTHING` nhắm đúng các khóa này):
 *   + `action_items` khóa chính composite (session_id, id) — id "a1"… trong
 *     fixture lặp giữa các buổi nên id một mình không đủ.
 *   + `workspace_members` unique (workspace_id, lower(email)) — thành viên
 *     còn lời mời chưa có user_id vẫn phải bị chặn trùng.
 *   + `chat_messages` unique (session_id, role, created_at, md5(text)) —
 *     chặn bản sao tin nhắn y hệt; md5 giữ chỉ mục gọn với lời dài.
 *   + `audit_log` unique (workspace_id, actor_user_id, action, target_type,
 *     target_id, at) — chặn bản sao nhật ký y hệt cùng thời điểm; log cùng
 *     action/target ở thời điểm khác vẫn ghi bình thường.
 *
 * Phiên đăng nhập dùng JWT trong cookie (`noteim.session`) nên
 * `auth_sessions` không nằm trên đường nóng — vẫn giữ đúng §1.4 cho cửa
 * Email OTP (PR riêng khi có nhu cầu).
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/** Tất cả bảng của Noteim nằm trong schema này — không dùng `public`. */
export const noteimSchema = pgSchema("noteim");

/* ---------- Nền đăng nhập (PR 01) + bổ sung công tắc (PR 02) ---------- */

/**
 * Bảng users — người dùng của app. §1.4: gói (free/pro/edu), ngôn ngữ,
 * giao diện, các công tắc ghi/ngôn ngữ, đếm hạn mức ẩn danh.
 */
export const users = noteimSchema.table(
  "users",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    email: text("email").notNull(),
    displayName: text("display_name"),
    honorific: text("honorific"),
    profession: text("profession"),
    defaultTemplateId: text("default_template_id"),
    plan: text("plan").notNull().default("free"),
    uiLanguage: text("ui_language").notNull().default("vi"),
    theme: text("theme").notNull().default("system"),
    /* Công tắc ghi/ngôn ngữ theo kiểu User (PR 02 bổ sung đủ §1.4) */
    consentReminder: boolean("consent_reminder").notNull().default(true),
    consentAnnouncement: text("consent_announcement"),
    autoFilterSilence: boolean("auto_filter_silence").notNull().default(false),
    /** P1-01 Geo-Voice Note: đóng dấu vị trí 1 lần khi bắt đầu ghi âm (mặc định TẮT). */
    geoTaggingEnabled: boolean("geo_tagging_enabled").notNull().default(false),
    defaultSpeechLanguage: text("default_speech_language").notNull().default("vi"),
    autoDetectLanguages: boolean("auto_detect_languages").notNull().default(true),
    defaultReportLanguage: text("default_report_language").notNull().default("vi"),
    autoTranslateOnSend: boolean("auto_translate_on_send").notNull().default(true),
    /** Không gian đang dùng — id workspaces (text, trùng kiểu Zod) */
    currentWorkspaceId: text("current_workspace_id").notNull().default(""),
    listeningPrefs: jsonb("listening_prefs"),
    onboardedAt: timestamp("onboarded_at", { withTimezone: true }),
    /** P1.8 M10: thời điểm hoàn tất hoặc bỏ qua hướng dẫn 3 bước lần đầu (null = chưa xem). */
    introCompletedAt: timestamp("intro_completed_at", { withTimezone: true }),
    /** P1.7a Gói bác sĩ: cấu hình chế độ khám bệnh, thời hạn âm thanh mặc định và từ riêng (tối đa 200 từ). */
    doctorPrefs: jsonb("doctor_prefs"),
    /** P1.7b Gói luật sư: cấu hình chế độ buổi làm việc với khách hàng (từ riêng, tên luật sư, hạn âm thanh mặc định). */
    lawyerPrefs: jsonb("lawyer_prefs"),
    /** P3-01 Gói KTS: cấu hình chế độ "Buổi khách hàng của studio" (enabled, default_retention_days 1–365, custom_terms ≤200 từ). */
    ktsPrefs: jsonb("kts_prefs"),
    /** P2-01 Gói sinh viên: cấu hình chế độ "Buổi học" (enabled, consent_at, custom_terms ≤200 từ). */
    studentPrefs: jsonb("student_prefs"),
    anonymousUsedSessions: integer("anonymous_used_sessions")
      .notNull()
      .default(0),
    anonymousUsedSeconds: integer("anonymous_used_seconds")
      .notNull()
      .default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [uniqueIndex("users_email_key").on(table.email)],
);

/** Bảng accounts — liên kết nhà cung cấp OAuth (chuẩn next-auth). */
export const accounts = noteimSchema.table(
  "accounts",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type"),
    provider: text("provider").notNull(),
    providerAccountId: text("provider_account_id").notNull(),
    refreshToken: text("refresh_token"),
    accessToken: text("access_token"),
    expiresAt: integer("expires_at"),
    tokenType: text("token_type"),
    scope: text("scope"),
    idToken: text("id_token"),
    sessionState: text("session_state"),
  },
  (table) => [
    uniqueIndex("accounts_provider_account_key").on(
      table.provider,
      table.providerAccountId,
    ),
    index("accounts_user_id_idx").on(table.userId),
  ],
);

/** Bảng auth_sessions — phiên kiểu DB, nằm chờ cho cửa Email OTP. */
export const authSessions = noteimSchema.table(
  "auth_sessions",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    sessionToken: text("session_token").notNull(),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    expires: timestamp("expires", { withTimezone: true }).notNull(),
  },
  (table) => [uniqueIndex("auth_sessions_token_key").on(table.sessionToken)],
);

/** Bảng verification_tokens — mã xác thực một lần (chuẩn next-auth). */
export const verificationTokens = noteimSchema.table(
  "verification_tokens",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: timestamp("expires", { withTimezone: true }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.identifier, table.token] })],
);

/* ---------- Không gian làm việc và nhóm (M7 thật — §1.4) ---------- */

/**
 * workspaces — mỗi người một không gian Cá nhân (kind "personal") và có thể
 * có không gian Nhóm (kind "team"). Id giữ text theo fixture (di trú giữ id).
 */
export const workspaces = noteimSchema.table(
  "workspaces",
  {
    id: text("id").primaryKey(),
    kind: text("kind").notNull().default("personal"),
    name: text("name").notNull().default(""),
    profession: text("profession"),
    defaultReportLanguage: text("default_report_language").notNull().default("vi"),
    plan: text("plan").notNull().default("free"),
    seatLimit: integer("seat_limit"),
    ownerUserId: uuid("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("workspaces_owner_idx").on(table.ownerUserId)],
);

/**
 * workspace_members — thành viên không gian; user_id null khi còn lời mời.
 * Vai trò 4 giá trị theo §3.1: owner/admin/member/assistant (assistant thêm
 * giá trị ở PR 09, cột để text để không phải migration khi thêm).
 *
 * Unique (workspace_id, lower(email)): một email trong một không gian chỉ
 * có một dòng — thành viên còn mời (user_id null) cũng bị chặn trùng.
 */
export const workspaceMembers = noteimSchema.table(
  "workspace_members",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    displayName: text("display_name").notNull().default(""),
    role: text("role").notNull().default("member"),
    status: text("status").notNull().default("invited"),
    invitedAt: timestamp("invited_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    inviteExpiresAt: timestamp("invite_expires_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("workspace_members_workspace_email_key").on(
      table.workspaceId,
      sql`lower(${table.email})`,
    ),
    uniqueIndex("workspace_members_workspace_user_key").on(
      table.workspaceId,
      table.userId,
    ),
    index("workspace_members_workspace_idx").on(table.workspaceId),
  ],
);

/** invites — lời mời bằng token (lib/team/invite-token.ts dùng sau). */
export const invites = noteimSchema.table(
  "invites",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    token: text("token").notNull(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role").notNull().default("member"),
    invitedBy: uuid("invited_by").references(() => users.id, {
      onDelete: "set null",
    }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("invites_token_key").on(table.token),
    index("invites_workspace_idx").on(table.workspaceId),
  ],
);

/* ---------- Thư mục hồ sơ (GC-05) ---------- */

/** folders — gom buổi ghi của cùng một hồ sơ (vụ việc, bệnh nhân, khách…). */
export const folders = noteimSchema.table(
  "folders",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").references(() => workspaces.id, {
      onDelete: "cascade",
    }),
    ownerUserId: uuid("owner_user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    ref: text("ref"),
    note: text("note"),
    /** Mẫu kế thừa cho buổi mới gắn vào thư mục (GC-05); null là chưa chọn */
    templateId: text("template_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("folders_workspace_idx").on(table.workspaceId),
    index("folders_owner_idx").on(table.ownerUserId),
  ],
);

/**
 * folder_sessions — bảng nối (folder_id, session_id) thay `Folder.session_ids`
 * (§1.4); repository phía remote ghép lại thành session_ids để khớp interface.
 */
export const folderSessions = noteimSchema.table(
  "folder_sessions",
  {
    folderId: text("folder_id")
      .notNull()
      .references(() => folders.id, { onDelete: "cascade" }),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    addedAt: timestamp("added_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.folderId, table.sessionId] }),
    index("folder_sessions_session_idx").on(table.sessionId),
  ],
);

/* ---------- Buổi ghi và chi tiết ---------- */

/**
 * sessions — StoredSession phần đầu (§1.4). Thêm so với Zod hiện có:
 * `intake_template_id` (ánh xạ 11 mẫu intake), `audio_path` (key R2 — PR 04),
 * `deleted_at` (xóa mềm cho Hoàn tác), `is_sample` (lọc buổi mẫu khỏi thư viện).
 */
export const sessions = noteimSchema.table(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id").references(() => workspaces.id, {
      onDelete: "set null",
    }),
    visibility: text("visibility").notNull().default("private"),
    ownerUserId: uuid("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    templateId: text("template_id").notNull(),
    intakeTemplateId: text("intake_template_id"),
    primaryLanguage: text("primary_language").notNull().default("vi"),
    detectedLanguages: text("detected_languages")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    reportLanguages: text("report_languages")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    originalReportLanguage: text("original_report_language")
      .notNull()
      .default("vi"),
    status: text("status").notNull().default("processing"),
    processingStep: integer("processing_step"),
    processingStartedAt: timestamp("processing_started_at", { withTimezone: true }),
    failureReason: text("failure_reason"),
    storageStatus: text("storage_status").notNull().default("full"),
    durationSec: integer("duration_sec").notNull().default(0),
    sizeBytes: integer("size_bytes").notNull().default(0),
    /** Buổi tạo từ màn ghi âm chưa thu tiếng thật (chờ PR 04 lưu R2):
     * nơi liệt kê/chi tiết hiện nhãn "Bản ghi thử: chưa lưu âm thanh". */
    trialRecording: boolean("trial_recording").notNull().default(false),
    /** Key object trên R2 (PR 04 đặt khi upload); null là chưa có băng.
     * Buổi mẫu nhập từ fixture giữ đường dẫn file công khai (/audio/…). */
    audioPath: text("audio_path"),
    audioExpiresAt: timestamp("audio_expires_at", { withTimezone: true }),
    /* Trạng thái luồng nội dung thật (C1-05): băng trên R2 → Soniox chữ →
     * Gemini tóm tắt. null = chưa vào luồng (buổi mẫu, bản ghi thử, nhập file
     * không băng — giữ luồng mockup cũ). Mỗi lần POST process đẩy MỘT bước:
     * queued → transcribing → summarizing → done | failed. */
    asrStage: text("asr_stage"),
    /** Id việc nhận dạng phía Soniox (fake: id nội bộ) đang chờ kết quả. */
    asrTranscriptionId: text("asr_transcription_id"),
    /** Lỗi ngắn của lần thử hiện tại (mã an toàn, không mang nội dung buổi). */
    asrError: text("asr_error"),
    /** Số lần đã đẩy luồng cho buổi (không reset — cron chốt hạn theo đây). */
    asrAttempts: integer("asr_attempts").notNull().default(0),
    /** Lần cuối trạng thái đổi/có người đẩy — cron quét kẹt > 10 phút theo đây. */
    asrUpdatedAt: timestamp("asr_updated_at", { withTimezone: true }),
    /** Số giây đã đặt chỗ hạn mức tháng trước khi gọi ASR (P0-01); trả về 0 khi ASR thất bại. */
    quotaReservedSec: integer("quota_reserved_sec").notNull().default(0),
    /* C1-09 mục 4 — tóm tắt lại sau khi sửa lời: đếm lượt đã tóm tắt lại
     * THÀNH CÔNG (Free tối đa 3, chặn TRƯỚC khi gọi Gemini); cờ chờ của lần
     * tóm tắt lại đang chạy (chỉ thành công mới đếm và tắt); lời đã sửa sau
     * lần tóm tắt gần nhất (đặt true khi sửa đoạn/đổi người nói, tắt khi
     * tóm tắt xong) để tab Tóm tắt/Việc hiện băng "Tóm tắt lại". */
    resummarizeCount: integer("resummarize_count").notNull().default(0),
    resummarizePending: boolean("resummarize_pending").notNull().default(false),
    transcriptStale: boolean("transcript_stale").notNull().default(false),
    /** { confirmed, announced, receipts? } — hình dạng session.consent */
    consent: jsonb("consent")
      .notNull()
      .default(sql`'{"confirmed":false,"announced":false}'::jsonb`),
    participantContactIds: text("participant_contact_ids")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    peaksThumb: jsonb("peaks_thumb"),
    speakerColorsThumb: jsonb("speaker_colors_thumb"),
    headlineTag: jsonb("headline_tag"),
    openTaskCount: integer("open_task_count").notNull().default(0),
    isSample: boolean("is_sample").notNull().default(false),
    /** P1.7a Gói bác sĩ: đánh dấu buổi khám bệnh (dữ liệu sức khỏe), mặc định 7 ngày lưu âm thanh và ẩn khỏi MCP. */
    isHealthData: boolean("is_health_data").notNull().default(false),
    /** P1.7b Gói luật sư: buổi làm việc với khách hàng (dữ liệu privileged) — ẩn khỏi MCP, cấm link công khai.
     * Thêm cột mới thay vì đổi tên is_health_data: additive, không phá dữ liệu/câu hỏi cũ trên prod. */
    isPrivileged: boolean("is_privileged").notNull().default(false),
    /** P1.7b bước 5: công tắc "Cho phép Claude đọc buổi này" — chỉ buổi luật sư, mặc định TẮT.
     * Buổi khám bệnh (is_health_data) vẫn ẩn hoàn toàn khỏi MCP bất kể cột này. */
    mcpAllowed: boolean("mcp_allowed").notNull().default(false),
    /** P3-01 Gói KTS: mức nhạy cảm chung của buổi — normal | medical | privileged | client.
     * MỘT cột thay điều kiện rải rác; luật ẩn tập trung ở lib/data/sensitivity.ts.
     * Hai cờ cũ còn được ghi đồng bộ tới khi gỡ bằng PR riêng sau khi luật sư duyệt. */
    sensitivity: text("sensitivity").notNull().default("normal"),
    /** P1-01 Geo-Voice Note: tọa độ lấy 1 lần lúc bắt đầu ghi âm (nullable, chỉ chủ buổi thấy). */
    geoLat: doublePrecision("geo_lat"),
    geoLng: doublePrecision("geo_lng"),
    geoAccuracyM: real("geo_accuracy_m"),
    geoCapturedAt: timestamp("geo_captured_at", { withTimezone: true }),
    geoLabel: text("geo_label"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    /** Xóa mềm cho Hoàn tác (spec §4 PR 03/04 dùng); null là chưa xóa */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("sessions_user_created_idx").on(table.userId, table.createdAt),
    index("sessions_workspace_idx").on(table.workspaceId),
    // Cron asr-retry quét theo stage + thời điểm cập nhật (C1-05)
    index("sessions_asr_stage_idx").on(table.asrStage, table.asrUpdatedAt),
    // Lọc buổi khám bệnh (dữ liệu sức khỏe) trong MCP và danh sách (P1.7a)
    index("sessions_user_health_idx").on(table.userId, table.isHealthData),
    // Lọc buổi luật sư (privileged) trong MCP và danh sách (P1.7b)
    index("sessions_user_privileged_idx").on(table.userId, table.isPrivileged),
  ],
);

/**
 * session_details — 1-1 với sessions: phần SessionDetail còn lại. Bổ sung
 * `speakers`, `listening_map`, `flow_mermaid` theo nguyên tắc JSONB của
 * §1.4 (bảng liệt kê "trường chính", các phần linh hoạt để JSONB).
 */
export const sessionDetails = noteimSchema.table("session_details", {
  sessionId: text("session_id")
    .primaryKey()
    .references(() => sessions.id, { onDelete: "cascade" }),
  executiveSummary: text("executive_summary").notNull().default(""),
  speakers: jsonb("speakers").notNull().default(sql`'[]'::jsonb`),
  topics: jsonb("topics").notNull().default(sql`'[]'::jsonb`),
  notes: jsonb("notes").notNull().default(sql`'[]'::jsonb`),
  bookmarks: jsonb("bookmarks").notNull().default(sql`'[]'::jsonb`),
  photos: jsonb("photos").notNull().default(sql`'[]'::jsonb`),
  peaks: jsonb("peaks").notNull().default(sql`'[]'::jsonb`),
  speakerSpans: jsonb("speaker_spans").notNull().default(sql`'[]'::jsonb`),
  sendHistory: jsonb("send_history").notNull().default(sql`'[]'::jsonb`),
  listeningMap: jsonb("listening_map"),
  flowMermaid: text("flow_mermaid"),
  /** Cây sơ đồ tư duy dạng JSON (P0-05) — dùng dựng Mermaid bằng code & dàn ý dự phòng. */
  mindmapJson: jsonb("mindmap_json"),
  /** Mã băm nội dung buổi tại lần tạo sơ đồ gần nhất (P0-05, cache hit không gọi AI). */
  mindmapHash: text("mindmap_hash"),
  /** Số lần đã gọi AI tạo sơ đồ cho buổi (P0-05, kiểm hạn mức theo gói). */
  mindmapGeneratedCount: integer("mindmap_generated_count").notNull().default(0),
  gapCheck: jsonb("gap_check"),
  gapCheckDone: text("gap_check_done")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  pendingAiQuestions: text("pending_ai_questions")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  /** Bản nháp của buổi đang xử lý (RecordingDraft từ màn ghi âm/nhập file):
   * xử lý xong sinh nội dung từ bản nháp rồi xóa (null) — khớp MockDb.draft. */
  draft: jsonb("draft"),
});

/** transcript_segments — bản ghi lời từng đoạn; khóa (session_id, id) của đoạn. */
export const transcriptSegments = noteimSchema.table(
  "transcript_segments",
  {
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    id: text("id").notNull(),
    speakerId: text("speaker_id").notNull(),
    startSec: doublePrecision("start_sec").notNull(),
    endSec: doublePrecision("end_sec").notNull(),
    text: text("text").notNull(),
    textClean: text("text_clean").notNull().default(""),
    edited: boolean("edited").notNull().default(false),
    lang: text("lang").notNull().default("vi"),
    translations: jsonb("translations").notNull().default(sql`'{}'::jsonb`),
    words: jsonb("words"),
  },
  (table) => [
    primaryKey({ columns: [table.sessionId, table.id] }),
    index("transcript_segments_session_start_idx").on(
      table.sessionId,
      table.startSec,
    ),
  ],
);

/** summary_versions — một bản tóm tắt theo ngôn ngữ (M6-03). */
export const summaryVersions = noteimSchema.table(
  "summary_versions",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    lang: text("lang").notNull(),
    source: text("source").notNull().default("original"),
    translatedFrom: text("translated_from"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    stale: boolean("stale").notNull().default(false),
    executiveSummary: text("executive_summary").notNull(),
    topics: jsonb("topics").notNull().default(sql`'[]'::jsonb`),
    taskTexts: jsonb("task_texts").notNull().default(sql`'{}'::jsonb`),
    sample: boolean("sample"),
  },
  (table) => [
    uniqueIndex("summary_versions_session_lang_key").on(
      table.sessionId,
      table.lang,
    ),
  ],
);

/**
 * action_items — việc cần làm, truy vấn xuyên buổi (TaskRepository).
 * Khóa chính composite (session_id, id): id "a1"… của fixture/client chỉ
 * duy nhất trong từng buổi — id một mình bị trùng giữa các buổi.
 */
export const actionItems = noteimSchema.table(
  "action_items",
  {
    id: text("id").notNull(),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    task: text("task").notNull(),
    assigneeContactId: text("assignee_contact_id"),
    assigneeUserId: uuid("assignee_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    /** Ngày hẹn dạng chuỗi ISO đúng kiểu Zod hiện có */
    dueDate: text("due_date"),
    priority: text("priority").notNull().default("medium"),
    done: boolean("done").notNull().default(false),
    doneAt: timestamp("done_at", { withTimezone: true }),
    sourceQuote: text("source_quote"),
    timestampSec: doublePrecision("timestamp_sec"),
  },
  (table) => [
    primaryKey({ columns: [table.sessionId, table.id] }),
    index("action_items_session_idx").on(table.sessionId),
    index("action_items_assignee_idx").on(table.assigneeUserId),
  ],
);

/* ---------- Liên hệ, từ điển, hỏi AI, chia sẻ ---------- */

/** contacts — liên hệ gửi biên bản (M6-04). */
export const contacts = noteimSchema.table(
  "contacts",
  {
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    role: text("role"),
    email: text("email"),
    preferredLanguage: text("preferred_language"),
  },
  (table) => [index("contacts_user_idx").on(table.userId)],
);

/** glossary_terms — từ điển tên riêng/thuật ngữ (M3-01, M6-02). */
export const glossaryTerms = noteimSchema.table(
  "glossary_terms",
  {
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    term: text("term").notNull(),
    note: text("note"),
    variants: jsonb("variants").notNull().default(sql`'{}'::jsonb`),
  },
  (table) => [index("glossary_terms_user_idx").on(table.userId)],
);

/**
 * chat_messages — hội thoại Hỏi AI của một buổi (MockDb.chat_log).
 * Unique (session_id, role, created_at, md5(text)): seed đặt created_at/id
 * cố định theo nội dung nên chạy lại không sinh trùng; runtime vẫn dùng id
 * uuid máy sinh (default), chỉ bị chặn khi hai tin nhắn y hệt cùng thời điểm.
 */
export const chatMessages = noteimSchema.table(
  "chat_messages",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    text: text("text").notNull(),
    citations: jsonb("citations").notNull().default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("chat_messages_session_role_created_key").on(
      table.sessionId,
      table.role,
      table.createdAt,
      sql`md5(${table.text})`,
    ),
    index("chat_messages_session_idx").on(table.sessionId),
  ],
);

/**
 * folder_chat_messages — hội thoại Hỏi AI của một thư mục (GY1/PR #76).
 * Cùng hình dạng chat_messages nhưng khóa theo thư mục: chat_messages khóa
 * bằng FK tới sessions nên không giữ được lịch sử của thư mục. C1-03b thêm
 * để Hỏi AI thư mục còn lịch sử sau khi tải lại trang (bản giả giữ trong
 * localStorage — lib/data/mock MockDb.folder_chats).
 */
export const folderChatMessages = noteimSchema.table(
  "folder_chat_messages",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    folderId: text("folder_id")
      .notNull()
      .references(() => folders.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    text: text("text").notNull(),
    citations: jsonb("citations").notNull().default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("folder_chat_messages_folder_role_created_key").on(
      table.folderId,
      table.role,
      table.createdAt,
      sql`md5(${table.text})`,
    ),
    index("folder_chat_messages_folder_idx").on(table.folderId),
  ],
);

/** share_links — link chia sẻ công khai; mật khẩu lưu dạng hash (§1.4). */
export const shareLinks = noteimSchema.table(
  "share_links",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    scope: text("scope").notNull().default("summary"),
    hasPassword: boolean("has_password").notNull().default(false),
    passwordHash: text("password_hash"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revoked: boolean("revoked").notNull().default(false),
    viewCount: integer("view_count").notNull().default(0),
    showTitle: boolean("show_title").notNull().default(false),
    showSpeakers: boolean("show_speakers").notNull().default(false),
    languages: text("languages")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("share_links_session_idx").on(table.sessionId)],
);

/**
 * share_rate_limits — giới hạn tốc độ theo bảng DB cho link chia sẻ công khai
 * (P0-03a; không dùng bộ nhớ tiến trình vì Vercel serverless).
 */
export const shareRateLimits = noteimSchema.table(
  "share_rate_limits",
  {
    key: text("key").primaryKey(),
    attempts: integer("attempts").notNull().default(0),
    windowStart: timestamp("window_start", { withTimezone: true })
      .notNull()
      .defaultNow(),
    blockedUntil: timestamp("blocked_until", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("share_rate_limits_updated_idx").on(table.updatedAt)],
);

/* ---------- Gap check, biên nhận, audit, hạn mức, mã kích hoạt ---------- */

/**
 * session_gap_checks — lịch sử rà thiếu (GC-02/04). Ràng buộc tối đa 10 dòng
 * mỗi buổi (§1.4) bằng trigger `noteim_gap_check_max10` trong migration.
 */
export const sessionGapChecks = noteimSchema.table(
  "session_gap_checks",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    templateId: text("template_id").notNull(),
    checkedAt: timestamp("checked_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    transcriptUntilMs: integer("transcript_until_ms").notNull().default(0),
    resultJson: jsonb("result_json").notNull(),
  },
  (table) => [
    index("session_gap_checks_session_checked_idx").on(
      table.sessionId,
      table.checkedAt,
    ),
  ],
);

/**
 * consent_receipts — biên nhận đồng ý tách thành bảng thật (GC-05, §3.2):
 * bằng chứng pháp lý, giữ kể cả khi băng gốc đã purge.
 */
export const consentReceipts = noteimSchema.table(
  "consent_receipts",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    who: text("who")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    at: timestamp("at", { withTimezone: true }).notNull(),
    method: text("method").notNull().default("button"),
    announcementText: text("announcement_text"),
  },
  (table) => [index("consent_receipts_session_idx").on(table.sessionId)],
);

/**
 * audit_log — nhật ký truy cập (§3.3, 14 loại hành động). Cột action/target
 * để text (không ràng buộc enum trong DB) để thêm loại mới không phải
 * migration; tuyệt đối không ghi transcript/evidence vào meta.
 * Unique (workspace_id, actor_user_id, action, target_type, target_id, at):
 * chặn bản sao y hệt cùng thời điểm (seed dùng id ổn định theo fixture id,
 * nên chạy lại không sinh trùng ngay cả khi workspace/actor để null).
 */
export const auditLog = noteimSchema.table(
  "audit_log",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    workspaceId: text("workspace_id"),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    targetLabel: text("target_label").notNull().default(""),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    meta: jsonb("meta").notNull().default(sql`'{}'::jsonb`),
  },
  (table) => [
    uniqueIndex("audit_log_dedup_key").on(
      table.workspaceId,
      table.actorUserId,
      table.action,
      table.targetType,
      table.targetId,
      table.at,
    ),
    index("audit_log_workspace_at_idx").on(table.workspaceId, table.at),
    index("audit_log_target_idx").on(table.targetType, table.targetId),
    index("audit_log_actor_idx").on(table.actorUserId, table.at),
  ],
);

/**
 * usage_counters — thay đếm bộ nhớ (sửa lỗi serverless, §1.6). Phần ẩn danh
 * không có user: dùng chuỗi rỗng thay NULL để chỉ mục duy nhất chặn trùng
 * đúng luật (NULL trong Postgres không so sánh bằng nên sẽ sinh dòng trùng).
 */
export const usageCounters = noteimSchema.table(
  "usage_counters",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    /** id users của người đăng nhập; '' là ẩn danh */
    subjectUserId: text("subject_user_id").notNull().default(""),
    /** Mã khách của ẩn danh (gap-check hiện có); '' là không dùng */
    clientId: text("client_id").notNull().default(""),
    day: date("day").notNull(),
    kind: text("kind").notNull(),
    used: integer("used").notNull().default(0),
  },
  (table) => [
    uniqueIndex("usage_counters_subject_day_key").on(
      table.subjectUserId,
      table.clientId,
      table.day,
      table.kind,
    ),
  ],
);

/** promo_codes — mã kích hoạt gói thủ công (§3.5, dùng ở PR 07). */
export const promoCodes = noteimSchema.table(
  "promo_codes",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    code: text("code").notNull(),
    plan: text("plan").notNull(),
    months: integer("months").notNull().default(1),
    maxRedemptions: integer("max_redemptions").notNull().default(1),
    redeemedCount: integer("redeemed_count").notNull().default(0),
    redeemedByUserId: uuid("redeemed_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    redeemedAt: timestamp("redeemed_at", { withTimezone: true }),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [uniqueIndex("promo_codes_code_key").on(table.code)],
);

/**
 * terms_acceptances — ghi nhận đồng ý Điều khoản & Chính sách riêng tư của
 * tài khoản (P0-02). Tách riêng với `consent_receipts` (biên nhận đồng ý ghi
 * âm của người tham gia từng buổi).
 */
export const termsAcceptances = noteimSchema.table(
  "terms_acceptances",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    termsVersion: text("terms_version").notNull(),
    privacyVersion: text("privacy_version").notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    locale: text("locale").notNull().default("vi"),
    ipHash: text("ip_hash"),
  },
  (table) => [
    uniqueIndex("terms_acceptances_user_versions_key").on(
      table.userId,
      table.termsVersion,
      table.privacyVersion,
    ),
    index("terms_acceptances_user_accepted_idx").on(
      table.userId,
      table.acceptedAt,
    ),
  ],
);

/**
 * beta_allowlist — danh sách email được mời thử nghiệm beta (P0 Phase 0.4).
 * Chỉ có tác dụng khi cờ môi trường BETA_INVITE_ONLY=1 (mặc định TẮT).
 * Người dùng đã có dòng trong noteim.users luôn được miễn (grandfather).
 */
export const betaAllowlist = noteimSchema.table("beta_allowlist", {
  email: text("email").primaryKey(),
  note: text("note"),
  addedBy: text("added_by"),
  /** P1.7a: chỉ email được /admin bật cờ này mới thấy và dùng Gói bác sĩ. */
  doctorBetaEnabled: boolean("doctor_beta_enabled").notNull().default(false),
  /** P1.7b: chỉ email được /admin bật cờ này mới thấy và dùng Gói luật sư. */
  lawyerBetaEnabled: boolean("lawyer_beta_enabled").notNull().default(false),
  /** P1.7b bước 5: cờ /admin cho phép dùng công tắc MCP của buổi luật sư.
   * Tắt cờ này thì mọi buổi trở lại ẩn khỏi MCP dù công tắc trên buổi đang bật. */
  lawyerMcpEnabled: boolean("lawyer_mcp_enabled").notNull().default(false),
  /** P3-01 Gói KTS: chỉ email được /admin bật cờ này mới thấy và dùng chế độ "Buổi khách hàng của studio". */
  ktsBetaEnabled: boolean("kts_beta_enabled").notNull().default(false),
  /** P2-01 Gói sinh viên: chỉ email được /admin bật cờ này mới thấy và dùng chế độ "Buổi học". */
  studentBetaEnabled: boolean("student_beta_enabled").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * feedback — góp ý từ người dùng trong ứng dụng (P0 Phase 0.4).
 */
export const feedback = noteimSchema.table(
  "feedback",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    email: text("email"),
    category: text("category").notNull().default("general"),
    message: text("message").notNull(),
    pagePath: text("page_path"),
    locale: text("locale").notNull().default("vi"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("feedback_created_idx").on(table.createdAt)],
);

/**
 * app_errors — nhật ký lỗi ứng dụng phía client/server (P0 Phase 0.4).
 * Cron hằng ngày dọn bản ghi cũ hơn 30 ngày; không ghi nội dung bản chữ hay PII.
 */
export const appErrors = noteimSchema.table(
  "app_errors",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    source: text("source").notNull().default("client"),
    code: text("code").notNull(),
    message: text("message").notNull(),
    route: text("route"),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    meta: jsonb("meta").notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("app_errors_created_idx").on(table.createdAt)],
);

/**
 * ai_usage_events — ghi nhận lượt gọi AI (token Gemini, giây âm thanh Soniox)
 * và chi phí ước tính để tổng hợp theo ngày trên /admin (P1.0 M7).
 */
export const aiUsageEvents = noteimSchema.table(
  "ai_usage_events",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    provider: text("provider").notNull(), // "gemini" | "soniox"
    operation: text("operation").notNull(), // "summarize" | "mindmap" | "chat" | "translate" | "transcribe"
    model: text("model"),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    audioSec: integer("audio_sec").notNull().default(0),
    estimatedCostUsd: doublePrecision("estimated_cost_usd").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("ai_usage_events_created_idx").on(table.createdAt)],
);

/**
 * session_outputs — đầu ra có cấu trúc tạo theo yêu cầu từ bản chữ buổi ghi
 * (P1 Phase 1.2). Cache theo (session_id, kind, input_hash, version).
 * Xóa buổi hoặc xóa tài khoản tự động dọn theo (ON DELETE CASCADE).
 */
export const sessionOutputs = noteimSchema.table(
  "session_outputs",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    data: jsonb("data"),
    version: integer("version").notNull().default(1),
    inputHash: text("input_hash").notNull(),
    status: text("status").notNull().default("pending"), // "pending" | "ready" | "failed"
    errorCode: text("error_code"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("session_outputs_session_kind_idx").on(table.sessionId, table.kind),
    index("session_outputs_user_idx").on(table.userId),
  ],
);

/**
 * intents — ý định có cấu trúc trích xuất từ bản chữ buổi ghi (P1 Phase 1.3:
 * expense, poi, incident). Lưu từng thẻ riêng để người dùng sửa, xác nhận hoặc
 * bỏ độc lập và chuẩn bị cho webhook / deep link ở P1.4–1.5.
 * Xóa buổi hoặc xóa tài khoản tự động dọn theo (ON DELETE CASCADE).
 */
export const intents = noteimSchema.table(
  "intents",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(), // "expense" | "poi" | "incident"
    data: jsonb("data").notNull(),
    needsConfirmation: jsonb("needs_confirmation")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    status: text("status").notNull().default("draft"), // "draft" | "confirmed" | "discarded"
    sourceSegmentIds: text("source_segment_ids")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    inputHash: text("input_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("intents_session_idx").on(table.sessionId),
    index("intents_session_hash_idx").on(table.sessionId, table.inputHash),
    index("intents_user_idx").on(table.userId),
  ],
);

/**
 * integrations — cấu hình webhook của từng người dùng (P1 Phase 1.4).
 * Bí mật ký lưu dạng mã hóa AES-256-GCM (secret_encrypted) + băm (secret_hash)
 * + 4 ký tự cuối (secret_hint); KHÔNG lưu bản rõ, KHÔNG trả lại sau lúc tạo.
 */
export const integrations = noteimSchema.table(
  "integrations",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind").notNull().default("webhook"),
    targetUrl: text("target_url").notNull(),
    secretHash: text("secret_hash").notNull(),
    secretEncrypted: text("secret_encrypted").notNull(),
    secretHint: text("secret_hint").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (table) => [index("integrations_user_idx").on(table.userId)],
);

/**
 * webhook_deliveries — lịch sử và hàng đợi thử lại gửi ý định đã xác nhận
 * qua webhook (P1 Phase 1.4). Xóa tích hợp hoặc xóa ý định tự động xóa theo.
 */
export const webhookDeliveries = noteimSchema.table(
  "webhook_deliveries",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    integrationId: uuid("integration_id")
      .notNull()
      .references(() => integrations.id, { onDelete: "cascade" }),
    intentId: uuid("intent_id")
      .notNull()
      .references(() => intents.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("pending"), // "pending" | "delivered" | "failed"
    attempts: integer("attempts").notNull().default(0),
    lastStatusCode: integer("last_status_code"),
    lastErrorCode: text("last_error_code"),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  },
  (table) => [
    index("webhook_deliveries_integration_idx").on(table.integrationId, table.createdAt),
    index("webhook_deliveries_retry_idx").on(table.status, table.nextAttemptAt),
  ],
);

/**
 * user_templates — mẫu nghề tùy chỉnh của người dùng (P1 Phase 1.6 — C1).
 * Nhân bản từ một mẫu có sẵn (base_template_id), cho phép đổi tên, ẩn/sắp xếp lại
 * mục có sẵn và thêm tối đa 5 mục tự đặt. Tối đa 10 mẫu/người; xóa user xóa theo.
 */
export const userTemplates = noteimSchema.table(
  "user_templates",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    baseTemplateId: text("base_template_id").notNull(),
    name: text("name").notNull(),
    sections: jsonb("sections").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("user_templates_user_idx").on(table.userId)],
);

/**
 * push_subscriptions — đăng ký Web Push của từng thiết bị (P1 Phase 1.9 — M5).
 * Tối đa 5 thiết bị/người; endpoint chỉ chấp nhận máy chủ push chính thức;
 * xóa tài khoản tự động dọn theo (ON DELETE CASCADE).
 */
export const pushSubscriptions = noteimSchema.table(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    failureCount: integer("failure_count").notNull().default(0),
  },
  (table) => [
    uniqueIndex("push_subscriptions_endpoint_key").on(table.endpoint),
    index("push_subscriptions_user_idx").on(table.userId),
  ],
);

/**
 * mcp_clients — OAuth 2.1 clients đăng ký động cho Noteim MCP (P1 Phase 1.12).
 * Chỉ chấp nhận redirect_uris thuộc danh sách cho phép chính thức.
 */
export const mcpClients = noteimSchema.table("mcp_clients", {
  clientId: text("client_id").primaryKey(),
  clientName: text("client_name").notNull(),
  redirectUris: jsonb("redirect_uris").$type<string[]>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * mcp_auth_codes — mã ủy quyền OAuth 2.1 dùng một lần gắn PKCE S256 (P1 Phase 1.12).
 * Chỉ lưu SHA-256 của mã; xóa tài khoản tự động dọn theo (ON DELETE CASCADE).
 */
export const mcpAuthCodes = noteimSchema.table(
  "mcp_auth_codes",
  {
    codeHash: text("code_hash").primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => mcpClients.clientId, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeChallenge: text("code_challenge").notNull(),
    redirectUri: text("redirect_uri").notNull(),
    scope: text("scope").notNull(),
    resource: text("resource"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("mcp_auth_codes_user_idx").on(table.userId),
    index("mcp_auth_codes_expires_idx").on(table.expiresAt),
  ],
);

/**
 * mcp_tokens — access token & refresh token OAuth 2.1 cho Noteim MCP (P1 Phase 1.12).
 * Chỉ lưu SHA-256 của token; xoay vòng refresh token theo family_id (phát hiện dùng lại -> thu hồi cả chuỗi);
 * xóa tài khoản tự động dọn sạch (ON DELETE CASCADE).
 */
export const mcpTokens = noteimSchema.table(
  "mcp_tokens",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    accessTokenHash: text("access_token_hash").notNull(),
    refreshTokenHash: text("refresh_token_hash").notNull(),
    familyId: uuid("family_id").notNull(),
    clientId: text("client_id")
      .notNull()
      .references(() => mcpClients.clientId, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    scope: text("scope").notNull(),
    resource: text("resource"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    refreshExpiresAt: timestamp("refresh_expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    rotatedAt: timestamp("rotated_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("mcp_tokens_access_hash_key").on(table.accessTokenHash),
    uniqueIndex("mcp_tokens_refresh_hash_key").on(table.refreshTokenHash),
    index("mcp_tokens_family_idx").on(table.familyId),
    index("mcp_tokens_user_idx").on(table.userId),
  ],
);

/* ---------- Kiểu dòng dùng lại ở repository (PR 03 trở đi) ---------- */

export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;
export type AccountRow = typeof accounts.$inferSelect;
export type WorkspaceRow = typeof workspaces.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type SessionDetailRow = typeof sessionDetails.$inferSelect;
export type TranscriptSegmentRow = typeof transcriptSegments.$inferSelect;
export type ActionItemRow = typeof actionItems.$inferSelect;
export type AuditLogRow = typeof auditLog.$inferSelect;
export type UsageCounterRow = typeof usageCounters.$inferSelect;
export type PromoCodeRow = typeof promoCodes.$inferSelect;
export type TermsAcceptanceRow = typeof termsAcceptances.$inferSelect;
export type BetaAllowlistRow = typeof betaAllowlist.$inferSelect;
export type FeedbackRow = typeof feedback.$inferSelect;
export type AppErrorRow = typeof appErrors.$inferSelect;
export type AiUsageEventRow = typeof aiUsageEvents.$inferSelect;
export type SessionOutputRow = typeof sessionOutputs.$inferSelect;
export type IntentRow = typeof intents.$inferSelect;
export type IntegrationRow = typeof integrations.$inferSelect;
export type WebhookDeliveryRow = typeof webhookDeliveries.$inferSelect;
export type UserTemplateRow = typeof userTemplates.$inferSelect;
export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;
export type McpClientRow = typeof mcpClients.$inferSelect;
export type McpAuthCodeRow = typeof mcpAuthCodes.$inferSelect;
export type McpTokenRow = typeof mcpTokens.$inferSelect;

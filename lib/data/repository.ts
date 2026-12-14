import type {
  ActionItem,
  AuditEvent,
  ChatMessage,
  ConsentReceipt,
  Contact,
  DashboardData,
  Folder,
  FolderChatMessage,
  FolderKind,
  GlossaryTerm,
  Invoice,
  Lang,
  ListeningMap,
  Member,
  Profession,
  Quota,
  Session,
  SessionDetail,
  ShareLink,
  SummaryVersion,
  Template,
  TranscriptSegment,
  UsageRow,
  User,
  VisualArtifacts,
  Visibility,
  Workspace,
} from "./types";
import type { GapCheckResult } from "../gap-check/types";

/*
 * Interface các repository. Giao diện chỉ biết các interface này.
 * Bản giả: lib/data/mock. Bản thật (sau mockup): lib/data/supabase.
 * Chọn bản cài đặt ở lib/data/index.ts.
 */

export type SessionFilter = {
  query?: string;
  template_id?: string;
  range?: "week" | "all";
  has_open_tasks?: boolean;
  /** Chỉ buổi của mình trong không gian Nhóm (M7-01, lọc "Của tôi") */
  mine?: boolean;
  /** Chỉ buổi đã chia sẻ cho cả nhóm (M7-01, lọc "Cả nhóm") */
  shared?: boolean;
};

/** Kết quả tìm kiếm (M4-02), nhóm theo Buổi ghi / Trong lời nói / Việc cần làm. */
export type SearchResult = {
  sessions: Session[];
  segments: Array<{ session_id: string; segment: TranscriptSegment }>;
  tasks: ActionItem[];
  /** True khi kết quả bị cắt theo trần hiển thị hoặc vượt 300 buổi mới nhất (P1.9 B2). */
  has_more?: boolean;
};

export type RecordingDraft = {
  title?: string;
  template_id: string;
  /** Ngôn ngữ nói chính của buổi (M6-02) */
  primary_language: Lang;
  /** Có thể có tiếng khác — app tự nhận các đoạn tiếng Anh, tiếng Hàn (M6-02) */
  auto_detect_languages?: boolean;
  duration_sec: number;
  notes: { timestamp_sec: number; text: string }[];
  /** note là ghi chú nhanh một dòng gắn vào điểm nóng (góp ý vòng 1, #75) */
  bookmarks: { timestamp_sec: number; tag: string | null; note?: string }[];
  /** Ảnh giữ id để tìm pixel trong IndexedDB (lib/record/photo-store.ts);
   * url chỉ có giá trị trong bộ nhớ của phiên ghi, localStorage giữ rỗng. */
  photos: { id: string; timestamp_sec: number; url: string }[];
  /** Âm lượng lấy mẫu 4 giá trị mỗi giây, để dựng lại dải giọng */
  levels: number[];
  consent?: {
    confirmed: boolean;
    announced: boolean;
    patient_consent_confirmed?: boolean;
    patient_consent_at?: string;
    client_consent_confirmed?: boolean;
    client_consent_at?: string;
    receipts?: ConsentReceipt[];
  };
  /** P1.7a Gói bác sĩ: đánh dấu buổi khám bệnh (dữ liệu sức khỏe). */
  is_health_data?: boolean;
  /** P1.7b Gói luật sư: đánh dấu buổi làm việc với khách hàng (dữ liệu privileged). */
  is_privileged?: boolean;
  /** P3-01 Gói KTS: mức nhạy cảm chung của buổi (client = "Buổi khách hàng của studio"). */
  sensitivity?: "normal" | "medical" | "privileged" | "client";
  /** P3-01: cờ bản nháp ghi âm của chế độ KTS (ghi đồng bộ thành sensitivity 'client'). */
  is_client_data?: boolean;
  /** Thư mục gắn cho buổi mới (GC-05, đặc tả v1.1 §4.7): buổi kế thừa mẫu
   * của thư mục và được ghi vào session_ids của thư mục khi lưu. */
  folder_id?: string;
  /** Kết quả rà thiếu gần nhất của buổi (GC-04, đặc tả v1.1 §4.5): màn chi
   * tiết dùng để dựng checklist "Cần bổ sung sau buổi". Chưa rà lần nào thì
   * không có — checklist không hiện. */
  gap_check?: { template_id: string; checked_at: string; result: GapCheckResult } | null;
  /** Câu hỏi bấm "Hỏi AI trên thư mục" từ sheet rà thiếu khi đang ghi (GC-04):
   * sau khi lưu buổi nằm chờ trong tab Hỏi AI để người dùng bấm gửi. */
  pending_ai_questions?: string[];
  /** P1-01 Geo-Voice Note: tọa độ lấy 1 lần lúc bắt đầu ghi (tùy chọn). */
  geo_lat?: number | null;
  geo_lng?: number | null;
  geo_accuracy_m?: number | null;
  geo_captured_at?: string | null;
  geo_label?: string | null;
};

export interface SessionRepository {
  list(filter?: SessionFilter): Promise<Session[]>;
  get(id: string): Promise<SessionDetail>;
  getTranscript(id: string): Promise<TranscriptSegment[]>;
  getVisuals(id: string): Promise<VisualArtifacts>;
  /** P0-05: sinh sơ đồ tư duy theo yêu cầu (cache theo hash, hạn mức theo gói) */
  generateMindmap(id: string): Promise<{
    flow_mermaid: string;
    mindmap_tree: NonNullable<VisualArtifacts["mindmap_tree"]>;
    cached: boolean;
    generated_count: number;
    limit: number | null;
  }>;
  update(
    id: string,
    patch: Partial<
      Pick<
        Session,
        | "title"
        | "template_id"
        | "participant_contact_ids"
        | "audio_expires_at"
        | "is_health_data"
        | "is_privileged"
        | "sensitivity"
        | "mcp_allowed"
        | "geo_lat"
        | "geo_lng"
        | "geo_accuracy_m"
        | "geo_captured_at"
        | "geo_label"
      >
    >,
  ): Promise<void>;
  /** P1-01: xóa sạch cả 5 cột vị trí của buổi (chỉ chủ buổi). */
  clearGeo(id: string): Promise<void>;
  /** P1-02: khung đầu ra có cấu trúc (session_outputs). */
  listOutputs(sessionId: string): Promise<import("@/lib/outputs/types").SessionOutputsListResult>;
  createOutput(
    sessionId: string,
    kind: import("@/lib/outputs/types").OutputKind,
    options?: import("@/lib/outputs/types").CreateOutputOptions,
  ): Promise<import("@/lib/outputs/types").CreateSessionOutputResult>;
  deleteOutput(sessionId: string, outputId: string): Promise<void>;
  confirmOutputItemDueDate(
    sessionId: string,
    outputId: string,
    itemIndex: number,
  ): Promise<import("@/lib/outputs/types").SessionOutputRecord>;
  /** P1-7a: sửa bản nháp SOAP / dặn dò bệnh nhân hoặc xác nhận ngày tái khám. */
  updateClinicalOutput(
    sessionId: string,
    outputId: string,
    patch:
      | { action: "update_soap"; data: import("@/lib/outputs/types").SoapNoteOutputData }
      | { action: "update_patient_instructions"; data: import("@/lib/outputs/types").PatientInstructionsOutputData }
      | { action: "confirm_follow_up_date"; date_iso?: string },
  ): Promise<import("@/lib/outputs/types").SessionOutputRecord>;
  /** P1.7b: sửa bản nháp luật sư, xác nhận hạn, bấm đã kiểm tra (Gói luật sư). */
  updateLegalOutput(
    sessionId: string,
    outputId: string,
    patch:
      | { action: "update_legal_minutes"; data: import("@/lib/outputs/types").LegalMinutesOutputData }
      | { action: "update_client_letter"; data: import("@/lib/outputs/types").ClientLetterOutputData }
      | { action: "update_deadline_ledger"; data: import("@/lib/outputs/types").DeadlineLedgerOutputData }
      | { action: "confirm_deadline_entry"; entry_index: number; date_iso?: string }
      | { action: "mark_minutes_reviewed" },
  ): Promise<import("@/lib/outputs/types").SessionOutputRecord>;
  /** P1.7b bước 5: lịch sử truy cập MCP của buổi luật sư (chỉ chủ buổi). */
  getMcpAccessLog(sessionId: string): Promise<{ entries: Array<{ at: string; tool: string }> }>;
  /** P1.7b bước 5: bảng mã che tên KH-01... của buổi luật sư (chỉ chủ buổi, không qua MCP). */
  getLegalMaskTable(sessionId: string): Promise<{ table: Array<{ code: string; original: string }> }>;
  /** P1-03: Intent Router (expense, poi, incident). */
  listIntents(sessionId: string): Promise<import("@/lib/intents/types").SessionIntentsListResult>;
  detectIntents(
    sessionId: string,
    opts?: { text?: string; segment_ids?: string[] },
  ): Promise<import("@/lib/intents/types").DetectSessionIntentsResult>;
  updateIntent(
    sessionId: string,
    intentId: string,
    patch: {
      data?: Record<string, unknown>;
      status?: import("@/lib/intents/types").IntentStatus;
    },
  ): Promise<import("@/lib/intents/types").SessionIntentRecord>;
  deleteIntent(sessionId: string, intentId: string): Promise<void>;
  /** P1-04 Phần A: màn Thùng rác (liệt kê & xóa vĩnh viễn ngay). */
  listTrash(): Promise<{
    items: Array<{
      id: string;
      title: string;
      duration_sec: number;
      deleted_at: string;
      days_remaining: number;
    }>;
    retention_days: number;
  }>;
  hardDeleteTrash(id: string): Promise<void>;
  updateBullet(sessionId: string, bulletId: string, text: string): Promise<void>;
  /** Sửa lời một đoạn bản ghi: lưu và đánh dấu edited (M3-01). M8-01 thêm
   * field: "text" là câu Nguyên văn (bản dịch của đoạn lỗi thời), "text_clean"
   * là bản gọn theo chế độ đang xem — câu gốc giữ nguyên. */
  updateSegment(sessionId: string, segmentId: string, text: string, field?: "text" | "text_clean"): Promise<void>;
  /** Đổi người nói của một đoạn bản ghi (M3-01) */
  reassignSegment(sessionId: string, segmentId: string, speakerId: string): Promise<void>;
  /** C1-09: tạo người nói mới (id kế tiếp, màu chưa dùng, chưa có tên) rồi gán
   * đoạn cho người đó, một thao tác phía máy chủ. Trả kèm các đoạn LIỀN SAU
   * cùng người nói cũ để sheet hỏi "Đổi luôn N đoạn liền sau?". */
  addSpeakerAndReassign(sessionId: string, segmentId: string): Promise<{ speaker_id: string; following_ids: string[] }>;
  /** C1-09: đổi nhiều đoạn (các đoạn liền sau) sang một người nói đã có */
  reassignSegments(sessionId: string, segmentIds: string[], speakerId: string): Promise<void>;
  /** C1-09 mục 4: tóm tắt lại trên bản lời hiện tại (đã sửa, đúng người nói),
   * theo luồng asr_stage sẵn có. Free tối đa 3 lần mỗi buổi, chặn TRƯỚC khi
   * gọi AI; mỗi lần gọi AI (kể cả lỗi) đều tính lượt: vượt hạn mức ném DataError quota_exceeded. */
  resummarize(id: string): Promise<void>;
  /** Chép một dòng vào ghi chú nhanh của buổi đã lưu (GC-04, đặc tả v1.1
   * §4.5): ghi chú gắn vào ý có mốc gần nhất để hiện trong Tóm tắt. */
  addQuickNote(sessionId: string, text: string): Promise<void>;
  /** Tick một mục trong checklist "Cần bổ sung sau buổi" (GC-04): mục mờ dần
   * và tự ẩn; tải lại trang vẫn ẩn nhờ danh sách ô đã xong lưu kèm buổi. */
  completeGapCheckItem(sessionId: string, key: string): Promise<void>;
  /** Câu hỏi chuyển từ Gap Check đã bấm gửi trong Hỏi AI (GC-04): gỡ khỏi
   * hàng chờ để tải lại trang không còn chip cũ. */
  consumePendingAiQuestion(sessionId: string, question: string): Promise<void>;
  /** Dịch đoạn bản ghi lời sang ngôn ngữ `lang` (M6-02). Không truyền
   * segmentIds thì dịch mọi đoạn chưa có bản dịch ở `lang`. */
  translateSegments(sessionId: string, lang: Lang, segmentIds?: string[]): Promise<TranscriptSegment[]>;
  /** Bản tóm tắt theo ngôn ngữ (M6-03): lang == original_report_language thì
   * trả bản gốc trong detail, ngược lại trả bản đã tạo. */
  getSummary(id: string, lang: Lang): Promise<SummaryVersion>;
  /** Tạo (hoặc Dịch lại nếu bản đã có và lỗi thời) một bản tóm tắt theo
   * ngôn ngữ, qua 2 bước: onStep(1) dịch tóm tắt, onStep(2) dịch việc (M6-03).
   * Gói Free chỉ tạo 1 bản thêm mỗi buổi: vượt hạn mức ném DataError
   * quota_exceeded. */
  createSummaryVersion(id: string, lang: Lang, onStep: (step: 1 | 2) => void): Promise<SummaryVersion>;
  /** Sửa một ý trong bản tóm tắt theo ngôn ngữ; bản khác không đổi (M6-03) */
  updateVersionBullet(sessionId: string, lang: Lang, bulletId: string, text: string): Promise<void>;
  nameSpeaker(sessionId: string, speakerId: string, contactId: string): Promise<void>;
  mergeSpeakers(sessionId: string, fromId: string, intoId: string): Promise<void>;
  createFromRecording(draft: RecordingDraft): Promise<{ id: string }>;
  /**
   * Nghe bước xử lý của buổi (C1-05 mở rộng): `state` kèm thêm khi luồng
   * thật ASR đang chạy — `asr_error` là mã lỗi khi `step === -1` (failed).
   * Lượt gọi mock chỉ truyền bước, không truyền `state`.
   */
  subscribeProcessing(id: string, onStep: (step: number, state?: { status: string; asr_error?: string | null }) => void): () => void;
  /** Buổi ghi xử lý lỗi: chạy lại từ bước 1 */
  retryProcessing(id: string): Promise<void>;
  purgeRaw(ids: string[]): Promise<{ freed_bytes: number }>;
  remove(id: string): Promise<void>;
  /** Hoàn tác xóa: trả buổi ghi về thư viện đúng chỗ cũ (M4-01) */
  restore(id: string): Promise<void>;
  /** Đổi mẫu và tóm tắt lại: chạy lại 5 bước xử lý theo mẫu mới (M4-01) */
  reprocess(id: string, templateId: string): Promise<void>;
  /** Tìm kiếm xuyên buổi: tiêu đề, tóm tắt, bản ghi lời, việc cần làm (M4-02).
   * Bản giả so khớp không phân biệt hoa thường và cả dấu tiếng Việt. */
  search(query: string): Promise<SearchResult>;
  /** Tạo buổi ghi từ file có sẵn (M4-02): không lưu file, chỉ đọc thông tin.
   * M6-02: language là ngôn ngữ nói chính, auto_detect_languages là công tắc
   * "Có thể có tiếng khác" (bản giả không nhận diện được, chỉ lưu lựa chọn). */
  createFromImport(input: { file_name: string; duration_sec: number; template_id: string; language: Lang; auto_detect_languages?: boolean }): Promise<{ id: string }>;
  /** Buổi ghi mẫu theo nghề (M4-04): dùng ở màn làm quen và Cài đặt > Hồ sơ */
  getSample(profession: Profession): Promise<SessionDetail>;
  /** Nhập buổi mẫu theo nghề vào tài khoản (C1-03b, yêu cầu 4): chép fixture
   * mẫu thành buổi is_sample riêng của người dùng khi họ bấm mở — không nạp
   * khi không yêu cầu, không lẫn với buổi thật. Bản giả trả id mẫu có sẵn. */
  importSample(profession: Profession): Promise<{ id: string }>;
  /** Đổi Riêng tư / Cả nhóm (M7-01). Chỉ người ghi buổi được đổi; buổi cá
   * nhân luôn riêng tư. Đổi sang "workspace" chỉ có tác dụng trong không gian Nhóm. */
  setVisibility(id: string, visibility: Visibility): Promise<void>;
  /** Ghi nhật ký "xuất file" của buổi ghi khi đang ở không gian Nhóm (M7-03).
   * Nút xuất (Sao chép văn bản, Xuất PDF, Xuất Word) gọi để nhật ký nhóm có
   * dòng xuất; chỉ người được đọc nội dung mới ghi được dòng này. */
  recordExport(id: string): Promise<void>;
  /** Bản đồ nghe của buổi (M8-01, docs/09): khoảng lặng, tiếng đệm, mức to
   * nhỏ theo người nói. null là buổi chưa có dữ liệu nghe sạch (buổi cũ chưa
   * xử lại, buổi ghi mới đang xử lý) — nút Nghe sạch tắt kèm dòng giải thích. */
  getListeningMap(id: string): Promise<ListeningMap | null>;
}

/**
 * Không gian làm việc, thành viên, lời mời và quyền (M7-01).
 * Quyền kiểm ở repository: thao tác ngoài vai trò ném DataError mã
 * "forbidden"; nhóm hết chỗ khi mời, lời mời hết hạn khi nhận.
 */
export interface WorkspaceRepository {
  list(): Promise<Workspace[]>;
  switchTo(id: string): Promise<void>;
  create(input: Pick<Workspace, "name" | "profession" | "default_report_language">): Promise<Workspace>;
  update(id: string, patch: Partial<Pick<Workspace, "name" | "profession" | "default_report_language">>): Promise<void>;
  remove(id: string): Promise<void>;
  members(id: string): Promise<Member[]>;
  invite(id: string, email: string, role: Member["role"]): Promise<Member>;
  revokeInvite(id: string, email: string): Promise<void>;
  changeRole(id: string, userId: string, role: Member["role"]): Promise<void>;
  /** Gỡ thành viên: buổi riêng tư của họ về không gian Cá nhân của họ, buổi
   * đã chia sẻ với nhóm ở lại nhóm. */
  removeMember(id: string, userId: string): Promise<void>;
  transferOwnership(id: string, userId: string): Promise<void>;
  /** Rời nhóm (M7-03): Thành viên và Quản trị tự rời; Chủ phải chuyển quyền
   * Chủ hoặc xóa nhóm trước. Buổi riêng tư của người rời về không gian Cá
   * nhân của họ, buổi đã chia sẻ với nhóm ở lại nhóm; xong quay về Cá nhân. */
  leave(id: string): Promise<void>;
  /** Đổi số chỗ của gói Nhóm, giả lập (M7-03): chỉ Chủ; không giảm dưới số
   * thành viên đang có, không dưới 1. */
  setSeats(id: string, seats: number): Promise<void>;
  /** Xem lời mời theo token của bản giả (sinh từ email, xem inviteToken).
   * "expired" khi hết hạn (thật hoặc ép bằng cờ thử nghiệm), "not_found"
   * khi token không tồn tại. */
  getInvite(token: string): Promise<{ workspace: Workspace; invited_by: string } | "expired" | "not_found">;
  acceptInvite(token: string): Promise<void>;
  usage(id: string, month: string): Promise<UsageRow[]>;
  audit(id: string, filter?: { actor_user_id?: string; action?: AuditEvent["action"] }): Promise<AuditEvent[]>;
  invoices(id: string): Promise<Invoice[]>;
}

/**
 * Thư mục theo hồ sơ (GY1/PR #76 + GC-05, đặc tả v1.1 §4.7): tạo/sửa thư mục
 * chọn nghề một lần, buổi mới gắn vào thư mục kế thừa mẫu; buổi vẫn đổi mẫu
 * riêng được (override từng buổi). Hỏi AI của thư mục là tính năng riêng của
 * GY1 giữ lại khi gộp: trả lời ghép từ các buổi trong thư mục, dẫn chứng mang
 * theo buổi và mốc giây.
 */
export interface FolderRepository {
  list(): Promise<Folder[]>;
  get(id: string): Promise<Folder>;
  create(input: {
    kind: FolderKind;
    name: string;
    ref?: string;
    note?: string;
    /** Mẫu kế thừa cho buổi mới; không chọn là null (mẫu mặc định "Tổng quát") */
    template_id?: string | null;
    session_ids?: string[];
  }): Promise<Folder>;
  update(id: string, patch: Partial<Pick<Folder, "name" | "ref" | "note" | "template_id" | "session_ids">>): Promise<void>;
  /** Xóa thư mục: các buổi ghi không bị xóa, chỉ gỡ khỏi thư mục */
  remove(id: string): Promise<void>;
  /** Lịch sử hỏi đáp của thư mục, lưu theo thư mục (GY1 giữ lại khi gộp) */
  history(folderId: string): Promise<FolderChatMessage[]>;
  /** Hỏi AI xuyên các buổi của thư mục (GY1); onToken chạy chữ dần từng từ */
  ask(folderId: string, question: string, onToken: (text: string) => void): Promise<FolderChatMessage>;
}

export interface TaskRepository {
  /** lang: hiển thị theo ngôn ngữ báo cáo của từng buổi (M6-03) */
  listAll(filter?: { mine?: boolean; lang?: Lang }): Promise<ActionItem[]>;
  upsert(item: ActionItem): Promise<void>;
  toggleDone(id: string): Promise<ActionItem>;
}

/**
 * Tổng quan cá nhân và nhóm (M7-02, docs/04). Mọi số liệu tính từ dữ liệu của
 * kho theo không gian đang dùng và quyền đọc của người dùng: không đếm nội
 * dung buổi riêng tư của người khác (quyền của M7-01, docs/08 phần B).
 */
export interface DashboardRepository {
  get(range: DashboardData["range"]): Promise<DashboardData>;
  /** Bảng Nhóm: mức dùng và việc mở của cả nhóm. Chỉ Chủ và Quản trị trong
   * không gian Nhóm; không đúng vai trò ném DataError mã "forbidden".
   * Mức dùng tính cả buổi riêng tư của từng người (bảng quyền cho phép thấy
   * tên và thời lượng để tính mức dùng), nhưng chỉ ra số — không lộ nội dung. */
  team(range: DashboardData["range"]): Promise<{
    usage: UsageRow[];
    open_tasks_by_assignee: Array<{ user_id: string; open: number; overdue: number }>;
  }>;
}

export interface ChatRepository {
  history(sessionId: string): Promise<ChatMessage[]>;
  ask(sessionId: string, question: string, onToken: (text: string) => void): Promise<ChatMessage>;
}

export type PublicSessionView = Pick<
  SessionDetail,
  "title" | "executive_summary" | "topics" | "duration_sec" | "created_at" | "speakers"
> & {
  /** Tên người chia sẻ, hiện đầu trang công khai (M4-01) */
  sharer_name: string;
  scope: ShareLink["scope"];
  /** Ngôn ngữ của bản đang xem (M6-04) */
  lang: Lang;
  /** Các bản người xem được chọn (M6-04); bản đầu là bản gốc */
  languages: Lang[];
};

export interface ShareRepository {
  create(
    sessionId: string,
    // M6-04: languages là các bản tóm tắt người xem được chọn; P1.0: mặc định ẩn tiêu đề & tên người nói
    opts: Pick<ShareLink, "scope" | "expires_at"> & {
      password?: string;
      languages?: Lang[];
      show_title?: boolean;
      show_speakers?: boolean;
    },
  ): Promise<ShareLink>;
  revoke(id: string): Promise<void>;
  /** Link đang sống của một buổi ghi (M4-01): null là chưa có */
  getForSession(sessionId: string): Promise<ShareLink | null>;
  /** Mọi link đã tạo, cho mục Quyền riêng tư (M4-01) */
  listAll(): Promise<ShareLink[]>;
  /** Mỗi lần mở trang công khai tăng lượt xem (M4-01) */
  recordView(shareId: string): Promise<void>;
  /** lang: xem bản tóm tắt theo ngôn ngữ (M6-04); không truyền là bản gốc */
  getPublic(
    shareId: string,
    password?: string,
    lang?: Lang,
  ): Promise<PublicSessionView | "expired" | "revoked" | "needs_password" | "rate_limited" | "not_found">;
}

export type EmailDraft = {
  /** Buổi ghi gốc — bản giả dùng để ghi send_history khi gửi (M3-04) */
  session_id?: string;
  to_contact_id: string;
  subject: string;
  body: string;
  kind: "minutes" | "tasks";
  /** Ngôn ngữ của email, theo người nhận (M6-04) */
  lang: Lang;
};

export interface MailRepository {
  preview(sessionId: string, recipientContactIds: string[], mode: "minutes" | "tasks" | "both"): Promise<EmailDraft[]>;
  send(drafts: EmailDraft[]): Promise<Array<{ contact_id: string; ok: boolean }>>;
}

export type TermsStatus = {
  accepted: boolean;
  terms_version: string;
  privacy_version: string;
  accepted_at: string | null;
};

export interface AccountRepository {
  me(): Promise<User>;
  updateMe(patch: Partial<User>): Promise<void>;
  quota(): Promise<Quota>;
  /** Trạng thái đồng ý điều khoản & chính sách riêng tư hiện hành (P0-02) */
  termsStatus(): Promise<TermsStatus>;
  /** Ghi nhận đồng ý điều khoản phiên bản hiện hành (P0-02) */
  acceptTerms(locale: Lang): Promise<TermsStatus>;
  /** Xóa tài khoản và toàn bộ dữ liệu liên quan */
  deleteAccount(): Promise<void>;
  templates(): Promise<Template[]>;
  contacts(): Promise<Contact[]>;
  glossary(): Promise<GlossaryTerm[]>;
  /** Thêm từ vào từ điển tên riêng; trùng (không phân biệt hoa thường) thì trả từ cũ (M3-01) */
  addGlossaryTerm(term: string): Promise<GlossaryTerm>;
  /** Sửa một từ trong từ điển (M4-03) */
  updateGlossaryTerm(id: string, term: string): Promise<void>;
  /** Xóa một từ khỏi từ điển (M4-03) */
  removeGlossaryTerm(id: string): Promise<void>;
  /** Tạo liên hệ mới ngay trong ô chọn tên (M3-02) */
  addContact(input: { name: string; email?: string }): Promise<Contact>;
  /** Sửa liên hệ, ví dụ thêm email ngay tại hàng người nhận (M3-02, M3-04);
   * preferred_language là ngôn ngữ ưa dùng khi gửi biên bản (M6-04) */
  updateContact(id: string, patch: Partial<Pick<Contact, "name" | "role" | "email" | "preferred_language">>): Promise<void>;
  /** Xóa liên hệ: trả về các buổi ghi đang dùng người này làm người nói,
   * để giao diện cảnh báo trước khi xóa (M4-03) */
  contactUsage(id: string): Promise<string[]>;
  /** Xóa liên hệ; người nói đang gán liên hệ này về lại "Người nói N" (M4-03) */
  removeContact(id: string): Promise<void>;
  /** Bật/tắt và đổi thứ tự các phần của một mẫu (M4-03) */
  updateTemplate(id: string, patch: Pick<Template, "sections">): Promise<void>;
  /** Xuất toàn bộ dữ liệu mẫu ra JSON để tải về (M4-03) */
  exportAll(): Promise<Record<string, unknown>>;
}

export interface DataSource {
  sessions: SessionRepository;
  tasks: TaskRepository;
  chat: ChatRepository;
  share: ShareRepository;
  mail: MailRepository;
  account: AccountRepository;
  /** Không gian làm việc (M7-01) */
  workspaces: WorkspaceRepository;
  /** Tổng quan cá nhân và nhóm (M7-02) */
  dashboard: DashboardRepository;
  /** Thư mục theo hồ sơ (GY1/PR #76 + GC-05, đặc tả v1.1 §4.7) */
  folders: FolderRepository;
}

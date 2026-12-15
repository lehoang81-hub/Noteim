/**
 * P2-01 — Từ điển thuật ngữ cho Gói sinh viên (chế độ "Buổi học") phục vụ bộ chép
 * lời (Soniox `context.terms`) và ngữ cảnh chọn chế độ "Buổi học".
 *
 * Nguồn biên soạn theo đặc tả P2 mục 8 + quyết định P2-0b: đúng 3 nhóm đã duyệt:
 * - `academicEnglish`: thuật ngữ và từ nối tiếng Anh học thuật trong bài giảng đại học.
 * - `business`: kinh tế - quản trị tiếng Việt, có lẫn viết tắt thông dụng (4P, KPI, SWOT).
 * - `it`: công nghệ thông tin, tiếng Việt lẫn tiếng Anh thông dụng.
 *
 * TÁI DÙNG `lib/vi/medical-terms.ts` và `lib/vi/legal-terms.ts` cho sinh viên
 * y/luật (import bên ngoài, không ghi lại ở đây). Toán/Lý/Hóa để dành giai đoạn
 * phổ thông.
 *
 * KHÔNG có tên thương hiệu. Bộ từ điển khởi điểm giảm lỗi nghe nhầm khi chép lời
 * buổi học; sinh viên/giảng viên thật cần rà lại.
 *
 * Danh sách chỉ truyền vào yêu cầu chép lời (`context.terms`), KHÔNG ghi vào log.
 * Không đụng DB, mọi hàm không bao giờ ném lỗi với đầu vào bất kỳ.
 */
import {
  MAX_CUSTOM_STUDENT_TERMS,
  MAX_CUSTOM_STUDENT_TERM_LENGTH,
  sanitizeCustomStudentTerm,
  sanitizeCustomStudentTerms,
} from "../study/types.ts";

export {
  MAX_CUSTOM_STUDENT_TERMS,
  MAX_CUSTOM_STUDENT_TERM_LENGTH,
  sanitizeCustomStudentTerm,
  sanitizeCustomStudentTerms,
};

/** Giới hạn an toàn tổng số ký tự JSON của khối `context` gửi lên Soniox (giống bản pháp lý/y khoa). */
export const SONIOX_CONTEXT_MAX_CHARS = 8_000;

export type SonioxStudyContext = {
  general: Array<{ key: string; value: string }>;
  terms: string[];
};

export const STUDY_TERMS_CATALOG = {
  /** Thuật ngữ và từ nối tiếng Anh học thuật trong bài giảng đại học (55 từ) */
  academicEnglish: [
  "hypothesis",
  "methodology",
  "framework",
  "case study",
  "literature review",
  "empirical evidence",
  "qualitative",
  "quantitative",
  "variable",
  "correlation",
  "causation",
  "in contrast",
  "furthermore",
  "moreover",
  "consequently",
  "in summary",
  "definition",
  "principle",
  "theory",
  "model",
  "approach",
  "analysis",
  "in other words",
  "for instance",
  "trade-off",
  "assumption",
  "implication",
  "limitation",
  "criteria",
  "in conclusion",
  "key takeaway",
  "overview",
  "outline",
  "chapter",
  "assignment",
  "deadline",
  "midterm",
  "final exam",
  "lecture notes",
  "reference",
  "citation",
  "paraphrase",
  "argument",
  "evidence",
  "counterexample",
  "in general",
  "specifically",
  "however",
  "therefore",
  "whereas",
  "on the other hand",
  "as a result",
  "to sum up",
  "abstract",
  "syllabus",
  ],
  /** Kinh tế - quản trị tiếng Việt, có lẫn viết tắt thông dụng (60 từ) */
  business: [
  "bảng cân đối kế toán",
  "doanh thu",
  "chi phí cố định",
  "chi phí biến đổi",
  "lợi nhuận gộp",
  "điểm hòa vốn",
  "dòng tiền",
  "marketing mix",
  "4P",
  "phân khúc khách hàng",
  "giá trị vòng đời khách hàng",
  "chuỗi cung ứng",
  "lợi thế cạnh tranh",
  "phân tích SWOT",
  "chỉ số KPI",
  "quản trị rủi ro",
  "tính khấu hao",
  "vốn lưu động",
  "tỷ suất sinh lời",
  "nghiên cứu thị trường",
  "cung",
  "cầu",
  "điểm cân bằng",
  "độ co giãn",
  "lạm phát",
  "tổng cầu",
  "tổng cung",
  "chính sách tài khóa",
  "chính sách tiền tệ",
  "lợi nhuận",
  "giá thành",
  "giá bán",
  "thuế giá trị gia tăng",
  "hoá đơn",
  "báo cáo tài chính",
  "lưu chuyển tiền tệ",
  "vốn chủ sở hữu",
  "nợ phải trả",
  "tài sản cố định",
  "hiệu quả hoạt động",
  "quản trị nhân sự",
  "mô hình kinh doanh",
  "giá trị cốt lõi",
  "tầm nhìn",
  "sứ mệnh",
  "cơ cấu tổ chức",
  "đường lối chiến lược",
  "kế hoạch marketing",
  "khách hàng mục tiêu",
  "định vị thương hiệu",
  "khuyến mãi",
  "kênh phân phối",
  "nhà cung cấp",
  "tồn kho",
  "quy trình vận hành",
  "chất lượng dịch vụ",
  "chuyển đổi số",
  "hợp đồng kinh tế",
  "đàm phán",
  "thị phần",
  ],
  /** Công nghệ thông tin, tiếng Việt lẫn tiếng Anh thông dụng (60 từ) */
  it: [
  "cơ sở dữ liệu",
  "truy vấn",
  "chuẩn hóa dữ liệu",
  "khóa chính",
  "khóa ngoại",
  "bảng",
  "quan hệ nhiều-many",
  "API",
  "máy chủ",
  "máy khách",
  "mã nguồn",
  "thuật toán",
  "cấu trúc dữ liệu",
  "độ phức tạp",
  "mảng",
  "hàng đợi",
  "ngăn xếp",
  "bảng băm",
  "cây nhị phân",
  "đồ thị",
  "giao thức TCP/IP",
  "DNS",
  "mã hóa",
  "kiểm thử",
  "trình biên dịch",
  "biến",
  "hàm",
  "vòng lặp",
  "điều kiện",
  "đối tượng",
  "lớp",
  "kế thừa",
  "đa hình",
  "git",
  "commit",
  "nhánh",
  "triển khai",
  "máy ảo",
  "container",
  "đám mây",
  "bộ nhớ đệm",
  "đa luồng",
  "tiến trình",
  "hệ điều hành",
  "địa chỉ IP",
  "cổng mạng",
  "tường lửa",
  "sao lưu",
  "phục hồi",
  "mô hình ba tầng",
  "giao diện người dùng",
  "trải nghiệm người dùng",
  "phản hồi nhanh",
  "tối ưu hiệu năng",
  "lỗi logic",
  "gỡ lỗi",
  "phiên bản",
  "tài liệu kỹ thuật",
  "kịch bản kiểm thử",
  "dữ liệu lớn",
  ],
} as const;

export type StudyTermsGroup = keyof typeof STUDY_TERMS_CATALOG;

/** Danh sách phẳng (~175 từ gốc duy nhất, không trùng lặp giữa các nhóm). */
export const STUDY_TERMS_LIST: string[] = [
  ...STUDY_TERMS_CATALOG.academicEnglish,
  ...STUDY_TERMS_CATALOG.business,
  ...STUDY_TERMS_CATALOG.it,
];

/**
 * Dựng `context` cho Soniox ở chế độ buổi học của sinh viên: từ riêng của sinh
 * viên được ưu tiên TRƯỚC catalog chung; vượt trần 8.000 ký tự thì cắt catalog
 * (không bao giờ vượt trần, không bao giờ ném lỗi).
 */
export function buildSonioxStudyContext(
  customTerms?: unknown,
  maxChars = SONIOX_CONTEXT_MAX_CHARS,
): SonioxStudyContext {
  const safeMax = Number.isFinite(maxChars) && maxChars >= 400 ? Math.floor(maxChars) : SONIOX_CONTEXT_MAX_CHARS;
  const general: Array<{ key: string; value: string }> = [
    { key: "domain", value: "Bài giảng đại học - tự học" },
    { key: "topic", value: "Buổi học: khái niệm, công thức, ví dụ, điểm nhấn của giảng viên, bài tập và hạn nộp" },
  ];


  const baseOverhead = JSON.stringify({ general, terms: [] }).length;
  let usedChars = baseOverhead;
  const terms: string[] = [];
  const seen = new Set<string>();


  const pushIfFits = (term: string): boolean => {
    const key = term.toLocaleLowerCase("vi");
    if (seen.has(key)) return true;
    const addedBytes = JSON.stringify(term).length + (terms.length > 0 ? 1 : 0);
    if (usedChars + addedBytes > safeMax) return false;
    seen.add(key);
    terms.push(term);
    usedChars += addedBytes;
    return true;
  };


  const studentTerms = sanitizeCustomStudentTerms(customTerms);
  for (const term of studentTerms) {
    if (!pushIfFits(term)) break;
  }
  for (const term of STUDY_TERMS_LIST) {
    if (!pushIfFits(term)) break;
  }


  return { general, terms };
}

/**
 * P3-01 — Từ điển ngành xây dựng/kiến trúc cho bộ chép lời (Soniox `context.terms`)
 * và ngữ cảnh chọn chế độ "Buổi khách hàng của studio".
 *
 * Nguồn biên soạn (tên gọi thông dụng trong buổi tư vấn/thi công thực tế), đúng
 * 4 nhóm đã duyệt theo đặc tả P3 mục 12:
 * - `materials`: vật liệu (bê tông, gạch, đá, sơn, gỗ, nhôm kính, đèn, điện-nước, chống thấm).
 * - `items`: hạng mục và công việc (phần thô, hoàn thiện, thiết kế, nghiệm thu, các loại phòng/bếp).
 * - `site`: lô đất và nghiệp vụ (quy hoạch, sổ đỏ, hướng/phong thủy, hợp đồng thi công).
 * - `units`: đơn vị đo và số tiền ("mét dài", "md", "tỷ", "trệu"...).
 *
 * KHÔNG có tên thương hiệu vật liệu (quyết định P3-0b). Bộ từ điển khởi điểm
 * giảm lỗi nghe nhầm khi chép lời buổi khách hàng; studio thật cần rà lại.
 *
 * Danh sách chỉ truyền vào yêu cầu chép lời (`context.terms`), KHÔNG ghi vào log.
 * Không đụng DB, mọi hàm không bao giờ ném lỗi với đầu vào bất kỳ.
 */
import {
  MAX_CUSTOM_KTS_TERMS,
  MAX_CUSTOM_KTS_TERM_LENGTH,
  sanitizeCustomKtsTerm,
  sanitizeCustomKtsTerms,
} from "../kts/types.ts";

export {
  MAX_CUSTOM_KTS_TERMS,
  MAX_CUSTOM_KTS_TERM_LENGTH,
  sanitizeCustomKtsTerm,
  sanitizeCustomKtsTerms,
};

/** Giới hạn an toàn tổng số ký tự JSON của khối `context` gửi lên Soniox (giống bản pháp lý/y khoa). */
export const SONIOX_CONTEXT_MAX_CHARS = 8_000;

export type SonioxKtsContext = {
  general: Array<{ key: string; value: string }>;
  terms: string[];
};

export const KTS_TERMS_CATALOG = {
  /** Vật liệu xây dựng và hoàn thiện (131 từ) */
  materials: [
  "bê tông",
  "bê tông cốt thép",
  "cốt thép",
  "thép chữ I",
  "thép chữ H",
  "thép chữ V",
  "thép ống",
  "thép tấm",
  "thép thanh",
  "sắt hộp",
  "đai thép",
  "thép dải",
  "bulông",
  "vít tôn",
  "đinh tán",
  "hàn mối nối",
  "thép kẽm",
  "lưới thép hàn",
  "bê tông đúc sẵn",
  "bê tông nhẹ",
  "bê tông tô",
  "gạch đỏ",
  "gạch block",
  "gạch không nung",
  "gạch thẻ",
  "gạch bông",
  "gạch granite",
  "gạch ceramic",
  "gạch ốp lát",
  "viền gạch",
  "rãnh gạch",
  "xi măng",
  "xi măng trắng",
  "cát xây dựng",
  "cát san lấp",
  "đá dăm",
  "đá 1x2",
  "đá 2x4",
  "đá hộc",
  "đá lớn",
  "đá tự nhiên",
  "đá granite nhân tạo",
  "đá marble",
  "đá cắt sâu",
  "đá laterít",
  "đá đáy ao",
  "đá ong",
  "sơn nước",
  "sơn dầu",
  "sơn lót",
  "sơn chống thấm",
  "sơn epoxy",
  "bả matit",
  "bả ke",
  "ke dán gạch",
  "thạch cao",
  "tấm thạch cao",
  "tấm nhôm nhựa",
  "nhôm kính",
  "kính cường lực",
  "kính hộp",
  "kính mờ",
  "cửa nhôm kính",
  "nhôm hệ 55",
  "nhôm hệ 93",
  "gioăng cao su",
  "râu cửa",
  "khóa cửa",
  "khóa vân tay",
  "bản lề",
  "gỗ tự nhiên",
  "gỗ tần bì",
  "gỗ sồi",
  "gỗ óc chó",
  "gỗ căm xe",
  "gỗ MDF",
  "gỗ HDF",
  "gỗ dán veneer",
  "sàn gỗ công nghiệp",
  "sàn gỗ tự nhiên",
  "sàn vinyl",
  "sàn vinyl giả gỗ",
  "sàn nhựa SPC",
  "phào chỉ",
  "tôn lạnh",
  "tôn kẽm nhúng",
  "tôn cách nhiệt",
  "tôn sóng ngói",
  "ngói âm dương",
  "ngói phẳng",
  "ngói ta",
  "ngói composite",
  "mái vẫng",
  "mái tôn",
  "kèo thép",
  "tấm polycarbonate",
  "chậu rửa đá",
  "vòi sen",
  "bồn cầu một khối",
  "bồn cầu hai khối",
  "bồn tắm",
  "chậu âm bàn",
  "mặt bàn đá bếp",
  "bếp từ",
  "bếp ga âm",
  "máy hút mùi",
  "máy nước nóng",
  "máy lạnh âm trần",
  "điều hòa treo tường",
  "đèn led âm trần",
  "đèn downlight",
  "đèn đường LED",
  "đèn năng lượng mặt trời",
  "dây điện âm tường",
  "ống nước PPR",
  "ống nước PVC",
  "ống thoát sàn",
  "bể tự hoại",
  "tấm chống thấm",
  "ke chống thấm",
  "màng chống thấm tự dính",
  "chất chống thấm trong suốt",
  "chống thấm sàn WC",
  "chống thấm ban công",
  "chống thấm sân thượng",
  "nẹp nhôm chữ T",
  "bột trét",
  "mè dán",
  "vữa trát",
  "vữa xây",
  "vữa lát",
  ],
  /** Hạng mục và công việc (119 từ) */
  items: [
  "xây thô",
  "xây phần thô",
  "hoàn thiện cơ bản",
  "hoàn thiện cao cấp",
  "xây dựng nguyên căn",
  "sửa chữa nâng cấp",
  "cải tạo nhà cũ",
  "cải tạo không gian",
  "mở rộng nhà",
  "nâng tầng",
  "vá mái",
  "lợp mái mới",
  "sơn lại nhà",
  "trát tường",
  "phá dỡ công trình",
  "phá dỡ tường 220",
  "phá dỡ tường 110",
  "mở rộng cửa đi",
  "làm móng",
  "móng băng",
  "móng cọc",
  "cọc bê tông ép",
  "cọc tre",
  "cọc khoan nhồi",
  "móng bè",
  "nền bê tông",
  "nền hóa cứng",
  "giàn kèo",
  "thi công khung",
  "vách ngăn vít dựng",
  "vách kính",
  "trần thả",
  "trần thạch cao",
  "trần gỗ",
  "trần nhôm",
  "ốp lát",
  "lát nền",
  "lát tường",
  "lát gạch 60x60",
  "lát gạch 80x80",
  "ốp tủ bếp",
  "gắn phào",
  "cắt rãnh gạch",
  "hệ điện nhà",
  "lắp đặt điện",
  "đi dây âm tường",
  "mái thu sét",
  "hộp điện",
  "công tắc ổ cắm",
  "hệ cấp thoát nước",
  "đi lại đường ống",
  "gắn thiết bị vệ sinh",
  "thi công bể nước",
  "lắp đặt bình nóng lạnh",
  "lắp máy lạnh",
  "đi gen máy lạnh",
  "thiết kế kiến trúc",
  "thiết kế nội thất",
  "thiết kế mặt bằng",
  "thiết kế 3D",
  "lập dự toán",
  "báo giá vật liệu",
  "giám sát thi công",
  "nghiệm thu công trình",
  "bàn giao nhà",
  "xin giấy phép xây dựng",
  "hồ sơ giấy phép",
  "thiết kế xin phép",
  "kiểm tra quy hoạch",
  "sổ đỏ",
  "sổ hồng",
  "mặt đứng",
  "mặt bằng công năng",
  "phòng khách",
  "phòng ngủ thầy",
  "phòng thờ",
  "phòng làm việc",
  "phòng khách liền bếp",
  "phòng ngủ tầng lửng",
  "phòng gia đình",
  "bếp mở",
  "bếp kín",
  "bếp đảo",
  "bếp chữ L",
  "bếp chữ I",
  "bếp chữ U",
  "bàn đảo bếp",
  "tủ bếp trên",
  "tủ bếp dưới",
  "sân phơi",
  "ban công",
  "loggia",
  "sân thượng",
  "giếng trời",
  "cửa chính",
  "nhà ống",
  "nhà phố",
  "nhà mặt tiền",
  "nhà lệch tầng",
  "nhà cấp 4",
  "nhà vườn",
  "biệt thự vườn",
  "nhà liền kề",
  "nhà hai mặt tiền",
  "mặt tiền",
  "lô đất góc",
  "lô đất 5x20",
  "lô đất 8x20",
  "diện tích xây dựng",
  "mật độ xây dựng",
  "hệ số sử dụng đất",
  "giếng trời thông tầng",
  "cửa cuốn",
  "cửa chớp thông gió",
  "lưới an toàn",
  "bếp nấu ngoài trời",
  "góc làm việc",
  "phòng gym tại nhà",
  "phòng chiếu phim",
  ],
  /** Lô đất và nghiệp vụ (57 từ) */
  site: [
  "lô đất",
  "lô đất thổ cư",
  "đất ở đô thị",
  "lô đất dự án",
  "đất có quy hoạch",
  "đất không có quy hoạch",
  "quy hoạch 1/500",
  "quy hoạch sử dụng đất",
  "sổ đỏ chính chủ",
  "đang tranh chấp",
  "tách thửa",
  "gộp thửa",
  "sang tên sổ đỏ",
  "thuế trước bạ",
  "hợp đồng đặt cọc",
  "hợp đồng mua bán",
  "vi bằng xác nhận",
  "hướng đất",
  "hướng đông nam",
  "hướng tây nam",
  "hướng đông bắc",
  "hướng tây bắc",
  "hướng nhà đẹp",
  "phong thủy nhà ở",
  "hướng bếp hợp mệnh",
  "vị trí bếp",
  "vị trí phòng thờ",
  "thông thủy",
  "sanh khí",
  "xem ngày động thổ",
  "ngày tốt khởi công",
  "cắt băng khởi công",
  "cây cột khởi công",
  "hồ sơ chủ đầu tư",
  "chủ đầu tư",
  "nhà thầu thi công",
  "đội thợ xây",
  "khoán vật liệu",
  "khoán nhân công",
  "báo giá trọn gói",
  "thanh toán theo giai đoạn",
  "tạm ứng thi công",
  "bản vẽ thi công",
  "dự toán chi tiết",
  "phụ lục hợp đồng",
  "diện tích thông thủy",
  "ngân sách xây nhà",
  "chi phí phần thô",
  "chi phí hoàn thiện",
  "chi phí phát sinh",
  "bảo hành công trình",
  "nền đất yếu",
  "san lấp mặt bằng",
  "đắp nền",
  "giếng khoan nước",
  "hồ sơ hoàn công",
  "nghiệm thu hoàn công",
  ],
  /** Đơn vị đo và tiền (16 từ) */
  units: [
  "mét vuông",
  "m2",
  "mét dài",
  "md",
  "mét khối",
  "m3",
  "viên gạch terrazzo",
  "bịch xi măng",
  "ngày công",
  "trọn gói",
  "sào",
  "tỷ",
  "triệu",
  "trệu",
  "k",
  "chiều cao trần",
  ],
} as const;

export type KtsTermsGroup = keyof typeof KTS_TERMS_CATALOG;

/** Danh sách phẳng (323 từ gốc duy nhất, đã khử trùng kể cả dạng không dấu). */
export const KTS_TERMS_LIST: string[] = [
  ...KTS_TERMS_CATALOG.materials,
  ...KTS_TERMS_CATALOG.items,
  ...KTS_TERMS_CATALOG.site,
  ...KTS_TERMS_CATALOG.units,
];

/**
 * Dựng `context` cho Soniox ở chế độ buổi khách hàng của studio: từ riêng của
 * studio được ưu tiên TRƯỚC catalog chung; vượt trần 8.000 ký tự thì cắt catalog
 * (không bao giờ vượt trần, không bao giờ ném lỗi).
 */
export function buildSonioxKtsContext(
  customTerms?: unknown,
  maxChars = SONIOX_CONTEXT_MAX_CHARS,
): SonioxKtsContext {
  const safeMax = Number.isFinite(maxChars) && maxChars >= 400 ? Math.floor(maxChars) : SONIOX_CONTEXT_MAX_CHARS;
  const general: Array<{ key: string; value: string }> = [
    { key: "domain", value: "Tư vấn kiến trúc - xây dựng - nội thất" },
    { key: "topic", value: "Buổi khách hàng của studio: nhu cầu nhà ở, lô đất, vật liệu, hạng mục thi công, ngân sách" },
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


  const studioTerms = sanitizeCustomKtsTerms(customTerms);
  for (const term of studioTerms) {
    if (!pushIfFits(term)) break;
  }
  for (const term of KTS_TERMS_LIST) {
    if (!pushIfFits(term)) break;
  }


  return { general, terms };
}

import type { Metadata } from "next";

/*
 * Metadata trung tính cho trang chia sẻ công khai /p/[shareId] (P0-0.3a).
 * - Không bao giờ kéo tiêu đề hay nội dung buổi ghi lên thẻ OG (tránh lộ nội dung
 *   qua trình xem trước Zalo/Slack/iMessage kể cả khi link có mật khẩu hay đã thu hồi).
 * - noindex, nofollow để máy tìm kiếm không lập chỉ mục link chia sẻ.
 */

export const metadata: Metadata = {
  title: "Ghi chú được chia sẻ | Noteim",
  description: "Xem tóm tắt buổi ghi được chia sẻ qua Noteim.",
  robots: {
    index: false,
    follow: false,
    googleBot: {
      index: false,
      follow: false,
    },
  },
  openGraph: {
    title: "Ghi chú được chia sẻ | Noteim",
    description: "Xem tóm tắt buổi ghi được chia sẻ qua Noteim.",
    type: "article",
  },
};

export default function PublicShareLayout({ children }: { children: React.ReactNode }) {
  return children;
}

"use client";

import { ArrowLeft, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION } from "@/lib/legal/versions";

/*
 * Tài liệu pháp lý bản nháp (Điều khoản sử dụng & Chính sách riêng tư — P0 Phase 0.4).
 * Đánh dấu rõ ràng "Bản nháp chờ duyệt" ở đầu trang trong cả 3 ngôn ngữ vi/en/ko.
 */

export function LegalDoc({ kind }: { kind: "terms" | "privacy" }) {
  const t = useTranslations("legal");
  // P2-01: đoạn Gói sinh viên thêm ở CUỐI tài liệu — nội dung lấy từ khối "study"
  // (không đụng khối "legal" dùng chung).
  const tStudy = useTranslations("study");
  const ts = useTranslations("shell");
  const version = kind === "terms" ? CURRENT_TERMS_VERSION : CURRENT_PRIVACY_VERSION;
  const sections =
    kind === "terms"
      ? ["s1", "s2", "s3", "s4", "s5", "s6", "s7"]
      : ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"];

  return (
    <main className="mx-auto min-h-dvh w-full max-w-2xl px-5 pb-16 pt-6">
      <div className="mb-4">
        <Link
          href="/"
          className="inline-flex min-h-11 items-center gap-2 rounded-control px-2 text-small font-medium text-ink-2 hover:bg-surface-2 hover:text-ink"
        >
          <ArrowLeft aria-hidden={true} className="size-4" strokeWidth={2} />
          {ts("back")}
        </Link>
      </div>

      <div
        role="note"
        data-testid="legal-draft-banner"
        className="mb-6 flex items-start gap-3 rounded-block border border-line bg-surface-2 p-4 text-small text-ink"
      >
        <TriangleAlert aria-hidden={true} className="mt-0.5 size-5 shrink-0 text-sen" strokeWidth={1.75} />
        <div>
          <p className="font-semibold">{t("draftBadge")}</p>
          <p className="mt-1 text-ink-2">{t("draftNotice")}</p>
        </div>
      </div>

      <h1 className="font-display text-h1 font-semibold text-ink">
        {kind === "terms" ? t("termsTitle") : t("privacyTitle")}
      </h1>
      <p className="mt-1 text-caption text-ink-3">{t("versionLine", { version })}</p>

      <div className="mt-6 space-y-6 text-body text-ink-2">
        {sections.map((key) => (
          <section key={key}>
            <h2 className="text-h2 font-semibold text-ink">{t(`${key}Title`)}</h2>
            <p className="mt-2 leading-relaxed">{t(`${key}Body`)}</p>
          </section>
        ))}
        {/* P2-01: mục riêng Gói sinh viên — [CẦN LUẬT SƯ DUYỆT], không tuyên bố tuân thủ */}
        <section data-testid={`study-${kind}-section`}>
          <h2 className="text-h2 font-semibold text-ink">
            {kind === "terms" ? tStudy("termsExtraTitle") : tStudy("privacyExtraTitle")}
          </h2>
          <p className="mt-2 leading-relaxed">
            {kind === "terms" ? tStudy("termsExtraBody") : tStudy("privacyExtraBody")}
          </p>
        </section>
      </div>

      <footer className="mt-10 border-t border-line pt-4 text-small text-ink-3">
        <div className="flex flex-wrap gap-4">
          <Link href="/terms" className="underline underline-offset-2 hover:text-ink">
            {t("termsTitle")}
          </Link>
          <Link href="/privacy" className="underline underline-offset-2 hover:text-ink">
            {t("privacyTitle")}
          </Link>
        </div>
      </footer>
    </main>
  );
}

"use client";

import { LogOut } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { countPendingUploads } from "@/lib/audio/upload-manager";
import { getFlags } from "@/lib/debug/flags";
import { clearAllPendingGeo } from "@/lib/geo/capture";
import { clearSharedInbox } from "@/lib/import/shared-inbox";
import { cleanupPushOnSignOut } from "@/lib/push/client";

/*
 * Nút Đăng xuất kèm cảnh báo nếu còn bản ghi chưa gửi lên máy chủ (P0 Phase 0.3b + P1.2 A2 + P1.8 M9 + P1.9 M5).
 * - Khi không có bản ghi chờ tải lên: dọn sạch dấu vị trí chờ gửi + hộp thư chia sẻ IndexedDB + hủy Web Push rồi gọi onSignOut ngay.
 * - Khi còn bản ghi chưa gửi (IndexedDB hoặc hàng đợi chờ tải): mở hộp thoại
 *   cảnh báo rõ số lượng và cho phép người dùng ở lại hoặc vẫn đăng xuất.
 */

export function SignOutButton({
  variant = "secondary",
  onSignOut,
}: {
  variant?: "secondary" | "ghost";
  onSignOut: () => Promise<unknown> | void;
}) {
  const t = useTranslations("login");
  const [pendingCount, setPendingCount] = useState(0);
  const [confirmOpen, setConfirmOpen] = useState(false);

  async function cleanupBeforeSignOut() {
    clearAllPendingGeo();
    await Promise.allSettled([clearSharedInbox(), cleanupPushOnSignOut()]);
  }

  async function handleClick() {
    const realPending = await countPendingUploads().catch(() => 0);
    const total = Math.max(realPending, getFlags().pendingUpload ? 1 : 0);
    if (total > 0) {
      setPendingCount(total);
      setConfirmOpen(true);
      return;
    }
    await cleanupBeforeSignOut();
    void onSignOut();
  }

  return (
    <>
      <Button variant={variant} icon={LogOut} onClick={() => void handleClick()}>
        {t("signOut")}
      </Button>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t("signOutUnsentTitle")}
        cancelLabel={t("signOutUnsentStay")}
        confirmLabel={t("signOutUnsentConfirm")}
        onConfirm={() => {
          setConfirmOpen(false);
          void cleanupBeforeSignOut().finally(() => {
            void onSignOut();
          });
        }}
      >
        <span data-testid="signout-unsent-warning">{t("signOutUnsentBody", { count: pendingCount })}</span>
      </ConfirmDialog>
    </>
  );
}

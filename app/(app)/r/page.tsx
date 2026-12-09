import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { DeepLinkIntentScreen } from "@/components/intents/deep-link-screen";
import { authOptions } from "@/lib/auth/nextauth-options";

export const dynamic = "force-dynamic";

export default async function DeepLinkPage() {
  // Bắt buộc đăng nhập; chuyển hướng cứng về /login (KHÔNG dùng bất kỳ tham số URL nào — chống open redirect)
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    redirect("/login");
  }
  return (
    <Suspense fallback={null}>
      <DeepLinkIntentScreen />
    </Suspense>
  );
}

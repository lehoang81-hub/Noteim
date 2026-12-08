import "@fontsource/bricolage-grotesque/600.css";
import "@fontsource/bricolage-grotesque/700.css";
import "@fontsource/be-vietnam-pro/400.css";
import "@fontsource/be-vietnam-pro/500.css";
import "@fontsource/be-vietnam-pro/600.css";
import type { Metadata, Viewport } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { MotionProvider } from "@/components/motion-provider";
import { ToastProvider } from "@/components/ui/toast";
import "./globals.css";

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FAF9F7" },
    { media: "(prefers-color-scheme: dark)", color: "#141210" },
  ],
};

export async function generateMetadata(): Promise<Metadata> {
  // Mô tả trang lấy từ file ngôn ngữ, không viết cứng.
  const messages = await getMessages();
  const metadata = messages.metadata as { title?: string; description?: string };

  return {
    title: metadata?.title ?? "Noteim",
    description: metadata?.description,
    appleWebApp: {
      capable: true,
      statusBarStyle: "default",
      title: "Noteim",
    },
    icons: {
      apple: "/icons/apple-touch-icon.png",
    },
  };
}

/*
 * Chống chớp giao diện: áp giao diện đã lưu trước khi trang kịp vẽ.
 * Lựa chọn nằm trong localStorage ("noteim-theme"); chưa chọn thì theo hệ điều hành.
 */
const themeInitScript = `(function(){try{var t=localStorage.getItem("noteim-theme");if(t==="dark"||(!t&&window.matchMedia("(prefers-color-scheme: dark)").matches)){document.documentElement.classList.add("dark")}}catch(e){}})();`;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await getLocale();
  const messages = await getMessages();

  return (
    <html
      lang={locale}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="bg-bg font-body text-ink antialiased">
        <NextIntlClientProvider locale={locale} messages={messages}>
          <MotionProvider>
            <ToastProvider>{children}</ToastProvider>
          </MotionProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}

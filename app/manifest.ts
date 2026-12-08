import type { MetadataRoute } from "next";

/*
 * Web App Manifest cho PWA (P0 Phase 0.3b).
 * - Đủ icon PNG 192/512 và maskable 512.
 * - Không khai báo share_target (ngoài phạm vi P0).
 */

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Noteim",
    short_name: "Noteim",
    description: "Ghi lại cuộc nói chuyện, tóm tắt thành việc cần làm cho nghề của bạn.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#FAF9F7",
    theme_color: "#E6336E",
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}

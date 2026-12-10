import type { MetadataRoute } from "next";

/*
 * Web App Manifest cho PWA (P0 Phase 0.3b + P1 Phase 1.8 M9).
 * - Đủ icon PNG 192/512 và maskable 512.
 * - Khai báo share_target (POST multipart/form-data) để nhận voice/file từ Zalo và app khác trên Android.
 */

type ManifestWithShareTarget = MetadataRoute.Manifest & {
  share_target: {
    action: string;
    method: "POST";
    enctype: "multipart/form-data";
    params: {
      text: string;
      files: Array<{ name: string; accept: string[] }>;
    };
  };
};

export default function manifest(): ManifestWithShareTarget {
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
    share_target: {
      action: "/share-target",
      method: "POST",
      enctype: "multipart/form-data",
      params: {
        text: "text",
        files: [
          {
            name: "files",
            accept: ["audio/*", "video/mp4", ".m4a", ".aac", ".ogg", ".opus", ".mp3", ".wav"],
          },
        ],
      },
    },
  };
}

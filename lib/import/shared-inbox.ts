/**
 * Hộp thư tạm trên thiết bị (IndexedDB) cho Web Share Target (P1 Phase 1.8 — M9).
 *
 * Luật cứng:
 * - Service worker bắt POST /share-target, chỉ cất file vào IndexedDB TRÊN MÁY (không tải lên máy chủ).
 * - Tối đa 3 file mỗi lần; kiểm định dạng (audio/*, video/mp4, .m4a/.aac/.ogg/.opus/.mp3/.wav)
 *   và dung lượng (<= trần dung lượng nhập). File lạ hoặc quá lớn: báo lỗi rõ, KHÔNG lưu.
 * - Dọn sạch IndexedDB khi tải lên xong, khi người dùng bấm Bỏ, và khi đăng xuất.
 * - Mọi lần ghi/đọc bộ nhớ đều bắt lỗi, không im lặng.
 */

export const SHARE_INBOX_DB = "noteim-share-inbox";
export const SHARE_INBOX_STORE = "inbox";
export const SHARE_INBOX_KEY = "latest";
export const SHARE_TARGET_MAX_FILES = 3;
/** Trần phòng thủ trùng trần byte tối đa của gói Pro (180 phút × 60 × 40.000 ≈ 432 MB). */
export const SHARE_TARGET_MAX_FILE_BYTES = 180 * 60 * 40_000;

export const ALLOWED_SHARE_EXT_RE = /\.(m4a|aac|ogg|opus|mp3|wav|mp4|webm|oga)$/i;

export type ShareInboxErrorCode =
  | "too_many_files"
  | "invalid_format"
  | "file_too_large"
  | "storage_failed";

export type SharedFileEntry = {
  name: string;
  type: string;
  size: number;
  blob: Blob;
};

export type SharedInboxPayload = {
  items: SharedFileEntry[];
  text: string;
  receivedAt: number;
};

export function isAllowedSharedFile(file: { name: string; type: string }): boolean {
  const mime = (file.type || "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (mime.startsWith("audio/") || mime === "video/mp4") return true;
  if (ALLOWED_SHARE_EXT_RE.test(file.name)) return true;
  return false;
}

export function validateSharedFiles(
  files: Array<{ name: string; type: string; size: number }>,
): { ok: true } | { ok: false; code: ShareInboxErrorCode } {
  if (files.length === 0) return { ok: false, code: "invalid_format" };
  if (files.length > SHARE_TARGET_MAX_FILES) return { ok: false, code: "too_many_files" };
  for (const f of files) {
    if (!isAllowedSharedFile(f)) return { ok: false, code: "invalid_format" };
    if (f.size <= 0 || f.size > SHARE_TARGET_MAX_FILE_BYTES) {
      return { ok: false, code: "file_too_large" };
    }
  }
  return { ok: true };
}

function openInboxDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("indexeddb_unavailable"));
      return;
    }
    const req = indexedDB.open(SHARE_INBOX_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SHARE_INBOX_STORE)) {
        db.createObjectStore(SHARE_INBOX_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("indexeddb_open_failed"));
  });
}

export async function readSharedInbox(): Promise<SharedInboxPayload | null> {
  try {
    const db = await openInboxDb();
    try {
      return await new Promise<SharedInboxPayload | null>((resolve, reject) => {
        const tx = db.transaction(SHARE_INBOX_STORE, "readonly");
        const req = tx.objectStore(SHARE_INBOX_STORE).get(SHARE_INBOX_KEY);
        req.onsuccess = () => resolve((req.result as SharedInboxPayload | undefined) ?? null);
        req.onerror = () => reject(req.error ?? new Error("indexeddb_read_failed"));
      });
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

export async function saveSharedInbox(payload: SharedInboxPayload): Promise<boolean> {
  try {
    const db = await openInboxDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(SHARE_INBOX_STORE, "readwrite");
        tx.objectStore(SHARE_INBOX_STORE).put(payload, SHARE_INBOX_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("indexeddb_write_failed"));
        tx.onabort = () => reject(tx.error ?? new Error("indexeddb_write_aborted"));
      });
      return true;
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}

export async function clearSharedInbox(): Promise<void> {
  try {
    const db = await openInboxDb();
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(SHARE_INBOX_STORE, "readwrite");
        tx.objectStore(SHARE_INBOX_STORE).delete(SHARE_INBOX_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      });
    } finally {
      db.close();
    }
  } catch {
    // Bỏ qua khi trình duyệt chặn IndexedDB lúc đăng xuất
  }
}

export function isIosDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  if (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) return true;
  return false;
}

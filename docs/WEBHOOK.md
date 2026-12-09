# Hướng dẫn nhận Webhook từ Noteim

Tài liệu dành cho máy chủ bên nhận khi kết nối webhook từ **Cài đặt → Tích hợp** trong Noteim.

## 1. Headers gửi kèm

Mỗi yêu cầu `POST` (Content-Type `application/json`) từ Noteim luôn có 3 header sau:

| Header | Ý nghĩa |
|---|---|
| `X-Noteim-Timestamp` | Thời điểm gửi tính bằng giây Unix (ví dụ `1765300000`). |
| `X-Noteim-Signature` | Chữ ký `hex(HMAC-SHA256(secret, "${timestamp}.${rawBody}"))`. |
| `X-Noteim-Delivery-Id` | Mã UUID duy nhất của lần giao hàng (`delivery_id`), dùng để chống xử lý trùng (idempotency). |

## 2. Định dạng Payload

### Gửi ý định đã xác nhận
Noteim **chỉ gửi các ý định người dùng đã bấm Xác nhận** (`status = "confirmed"`). Payload **không chứa** bản chữ, tiêu đề buổi, tên người nói hay tọa độ vị trí (trừ loại `poi` khi người dùng chủ động bật dùng tọa độ của buổi và tự xác nhận):

```json
{
  "delivery_id": "2c8d0a20-...",
  "intent_id": "a7f2b410-...",
  "type": "expense",
  "data": {
    "amount_vnd": 200000,
    "currency": "VND",
    "payer": "Minh",
    "participants": ["Minh", "Lan"],
    "category": "Ăn uống",
    "note": "Cà phê sáng",
    "date": "2026-12-10"
  },
  "created_at": "2026-12-09T14:00:00.000Z"
}
```

### Gửi thử (Test webhook)
Khi người dùng bấm **Gửi thử**, Noteim gửi payload mẫu cố định (`type: "test"`), không chứa dữ liệu thật của người dùng.

## 3. Quy tắc kiểm tra phía bên nhận (bắt buộc)

1. **Đọc `rawBody` nguyên văn** (chưa parse/re-stringify JSON) để tính chữ ký.
2. **Chống phát lại (replay attack)**: từ chối yêu cầu nếu `Math.abs(nowSec - Number(timestamp)) > 300` (lệch quá 5 phút).
3. **So sánh chữ ký theo thời gian hằng** (`crypto.timingSafeEqual`) để tránh timing attack.
4. **Chống nhận trùng (idempotency)**: lưu `X-Noteim-Delivery-Id` đã xử lý; nếu nhận lại cùng `Delivery-Id` (do Noteim thử lại sau lỗi mạng), trả `200 OK` mà không tạo bản ghi trùng.
5. **Phản hồi nhanh trong 10 giây** với mã `2xx` (`200`/`201`/`202`/`204`). Lưu ý Noteim không theo chuyển hướng `3xx` (coi `3xx` là lỗi giao hàng).

## 4. Đoạn mã mẫu Node.js

```js
import crypto from "node:crypto";

const MAX_SKEW_SEC = 300; // 5 phút

/**
 * Kiểm tra chữ ký và mốc thời gian webhook từ Noteim.
 * @param {object} params
 * @param {string} params.secret - Bí mật ký (nhận 1 lần lúc tạo tích hợp)
 * @param {string} params.timestamp - Header X-Noteim-Timestamp
 * @param {string} params.signature - Header X-Noteim-Signature
 * @param {string} params.rawBody - Chuỗi JSON nguyên văn từ request body
 * @param {number} [params.nowSec] - Thời điểm hiện tại (giây Unix)
 */
export function verifyNoteimWebhook({ secret, timestamp, signature, rawBody, nowSec }) {
  const ts = Number(timestamp);
  if (!Number.isInteger(ts) || ts <= 0) {
    return { ok: false, reason: "invalid_timestamp" };
  }
  const current = nowSec ?? Math.floor(Date.now() / 1000);
  if (Math.abs(current - ts) > MAX_SKEW_SEC) {
    return { ok: false, reason: "timestamp_expired" };
  }
  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${ts}.${rawBody}`)
    .digest("hex");
  const sigBuf = Buffer.from(String(signature).trim(), "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { ok: false, reason: "invalid_signature" };
  }
  return { ok: true };
}
```

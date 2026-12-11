import assert from "node:assert/strict";
import test from "node:test";

import { validatePushEndpoint } from "../../lib/push/endpoint.ts";

test("chấp nhận các máy chủ push chính thức qua https", () => {
  const allowed = [
    "https://fcm.googleapis.com/fcm/send/abc123",
    "https://web.push.apple.com/Q1234567890",
    "https://api.sandbox.push.apple.com/3/device/xyz",
    "https://updates.push.services.mozilla.com/wpush/v2/token",
    "https://wns2-sg2p.notify.windows.com/w/?token=abc",
    "https://fcm.googleapis.com:443/fcm/send/explicit-443",
  ];
  for (const url of allowed) {
    const res = validatePushEndpoint(url, {});
    assert.equal(res.ok, true, `Phải chấp nhận: ${url}`);
  }
});

test("từ chối giao thức http, cổng lạ, thông tin đăng nhập và URL hỏng", () => {
  const blocked = [
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://fcm.googleapis.com:8443/fcm/send/abc",
    "https://user:pass@fcm.googleapis.com/fcm/send/abc",
    "ftp://fcm.googleapis.com/fcm/send/abc",
    "not-a-url",
    "",
  ];
  for (const url of blocked) {
    const res = validatePushEndpoint(url, {});
    assert.equal(res.ok, false, `Phải từ chối: ${url}`);
  }
});

test("từ chối host ngoài danh sách, tên miền giả mạo, IP nội bộ và metadata", () => {
  const blocked = [
    "https://evil.example.com/push",
    "https://fcm.googleapis.com.evil.com/push",
    "https://evil-fcm.googleapis.com/push",
    "https://push.apple.com/bare-domain-not-subdomain",
    "https://notify.windows.com/bare-domain",
    "https://fcm.googleapis.com./trailing-dot",
    "https://127.0.0.1/push",
    "https://localhost/push",
    "https://169.254.169.254/latest/meta-data/",
    "https://10.0.0.1/push",
    "https://[::1]/push",
    "http://127.0.0.1:4999/push",
  ];
  for (const url of blocked) {
    const res = validatePushEndpoint(url, {});
    assert.equal(res.ok, false, `Phải từ chối: ${url}`);
  }
});

test("khóa kép test cục bộ: phải đủ PUSH_ALLOW_LOCAL_FOR_TESTS=1 VÀ AUTH_FAKE=1 và ngoài production", () => {
  const localUrl = "http://127.0.0.1:4999/push/dev-1";
  assert.equal(validatePushEndpoint(localUrl, {}).ok, false);
  assert.equal(
    validatePushEndpoint(localUrl, { PUSH_ALLOW_LOCAL_FOR_TESTS: "1" }).ok,
    false,
  );
  assert.equal(validatePushEndpoint(localUrl, { AUTH_FAKE: "1" }).ok, false);
  assert.equal(
    validatePushEndpoint(localUrl, {
      PUSH_ALLOW_LOCAL_FOR_TESTS: "1",
      AUTH_FAKE: "1",
      VERCEL_ENV: "production",
    }).ok,
    false,
  );
  assert.equal(
    validatePushEndpoint(localUrl, {
      PUSH_ALLOW_LOCAL_FOR_TESTS: "1",
      AUTH_FAKE: "1",
    }).ok,
    true,
  );
  // Ngay cả khi bật khóa kép, IP nội bộ khác như metadata 169.254.169.254 vẫn bị chặn
  assert.equal(
    validatePushEndpoint("http://169.254.169.254/latest/meta-data/", {
      PUSH_ALLOW_LOCAL_FOR_TESTS: "1",
      AUTH_FAKE: "1",
    }).ok,
    false,
  );
});

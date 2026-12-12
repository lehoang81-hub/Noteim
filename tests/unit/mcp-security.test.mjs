import assert from "node:assert/strict";
import test from "node:test";

import {
  buildMcpWwwAuthenticateHeader,
  capMcpJsonPayload,
  computePkceS256Challenge,
  generateOpaqueToken,
  getRedirectDestination,
  hashOpaqueToken,
  hasRequiredScope,
  isAllowedMcpOrigin,
  isAllowedRedirectUri,
  isValidMcpResource,
  isValidPkceChallenge,
  MCP_CONTENT_NOTICE,
  MCP_ERROR_CODES,
  MCP_MAX_RESPONSE_CHARS,
  timingSafeStringEqual,
  verifyPkceS256,
} from "../../lib/mcp/security.ts";

test("Token mờ 256-bit, băm SHA-256 và so khớp thời gian hằng", () => {
  const t1 = generateOpaqueToken();
  const t2 = generateOpaqueToken();
  assert.notEqual(t1, t2);
  assert.ok(t1.length >= 43, "Token 32 byte base64url phải dài >= 43 ký tự");

  const h1 = hashOpaqueToken(t1);
  const h2 = hashOpaqueToken(t2);
  assert.equal(h1.length, 64, "SHA-256 hex luôn dài 64 ký tự");
  assert.equal(h1, hashOpaqueToken(t1));
  assert.notEqual(h1, h2);
  assert.equal(timingSafeStringEqual(h1, hashOpaqueToken(t1)), true);
  assert.equal(timingSafeStringEqual(h1, h2), false);
  assert.equal(timingSafeStringEqual(h1, h1.slice(0, 10)), false);
});

test("PKCE S256: chấp nhận đúng verifier, từ chối sai verifier, từ chối plain và thiếu challenge", () => {
  const verifier = generateOpaqueToken(32); // 43 ký tự base64url hợp lệ RFC 7636
  const challenge = computePkceS256Challenge(verifier);

  assert.equal(isValidPkceChallenge("S256", challenge), true);
  assert.equal(isValidPkceChallenge("plain", challenge), false);
  assert.equal(isValidPkceChallenge("", challenge), false);
  assert.equal(isValidPkceChallenge(null, challenge), false);
  assert.equal(isValidPkceChallenge("S256", "short"), false);
  assert.equal(isValidPkceChallenge("S256", `${challenge}!bad`), false);

  assert.equal(verifyPkceS256(verifier, challenge), true);
  assert.equal(verifyPkceS256(`${verifier}x`, challenge), false);
  assert.equal(verifyPkceS256("too-short", challenge), false);
  assert.equal(verifyPkceS256(null, challenge), false);
});

test("Danh sách trắng redirect_uri: chấp nhận Claude, ChatGPT chính thức và loopback có cổng; từ chối mọi biến thể lạ", () => {
  const allowed = [
    "https://claude.ai/api/mcp/auth_callback",
    "https://chatgpt.com/connector_platform_oauth_redirect",
    "https://chatgpt.com/connector/oauth/cb_abc123-XYZ",
    "http://127.0.0.1:8787/callback",
    "http://127.0.0.1:3334/oauth/callback",
    "http://localhost:29352/callback",
    "http://localhost:6274/oauth/callback?foo=1",
  ];
  for (const uri of allowed) {
    assert.equal(isAllowedRedirectUri(uri), true, `Phải cho phép: ${uri}`);
  }

  const rejected = [
    "",
    "   ",
    "https://claude.com/api/mcp/auth_callback", // chưa xác minh tài liệu chính thức Anthropic
    "https://claude.ai/api/mcp/auth_callback/extra",
    "https://claude.ai/api/mcp/auth_callback?next=evil",
    "https://claude.ai/api/mcp/auth_callback#frag",
    "https://user:pass@claude.ai/api/mcp/auth_callback",
    "https://claude.ai.evil.com/api/mcp/auth_callback",
    "https://chatgpt.com/connector/oauth/a/b",
    "https://chatgpt.com/connector/oauth/..%2Fadmin",
    "https://evil.example.com/callback",
    "http://claude.ai/api/mcp/auth_callback",
    "http://192.168.1.10:8080/callback",
    "http://127.0.0.1/callback", // thiếu cổng
    "http://localhost/callback", // thiếu cổng
    "http://127.0.0.1:99999/callback",
    "http://127.0.0.1:8787/../secret",
    "http://127.0.0.1:8787/callback#frag",
    "javascript:alert(1)",
    "file:///etc/passwd",
  ];
  for (const uri of rejected) {
    assert.equal(isAllowedRedirectUri(uri), false, `Phải từ chối: ${uri}`);
  }
});

test("Kiểm tra tham số resource (RFC 8707) và đích gửi mã ủy quyền", () => {
  const origin = "https://noteim.vercel.app";
  assert.equal(isValidMcpResource(null, origin), true);
  assert.equal(isValidMcpResource(undefined, origin), true);
  assert.equal(isValidMcpResource("", origin), true);
  assert.equal(isValidMcpResource("https://noteim.vercel.app/api/mcp", origin), true);
  assert.equal(isValidMcpResource("https://noteim.vercel.app/api/mcp/", origin), true);
  assert.equal(isValidMcpResource("https://noteim.vercel.app/api/mcp/x", origin), false);
  assert.equal(isValidMcpResource("http://noteim.vercel.app/api/mcp", origin), false);
  assert.equal(isValidMcpResource("https://noteim.vercel.app/api/other", origin), false);
  assert.equal(isValidMcpResource("https://evil.example.com/api/mcp", origin), false);

  assert.deepEqual(getRedirectDestination("https://claude.ai/api/mcp/auth_callback"), {
    kind: "domain",
    domain: "claude.ai",
  });
  assert.deepEqual(getRedirectDestination("https://chatgpt.com/connector_platform_oauth_redirect"), {
    kind: "domain",
    domain: "chatgpt.com",
  });
  assert.deepEqual(getRedirectDestination("http://127.0.0.1:49152/callback"), {
    kind: "localhost",
  });
  assert.deepEqual(getRedirectDestination("http://localhost:8787/callback"), {
    kind: "localhost",
  });
});

test("Kiểm tra Origin chống DNS rebinding trên /api/mcp", () => {
  const serverOrigin = "https://noteim.vercel.app";
  assert.equal(isAllowedMcpOrigin(null, serverOrigin), true);
  assert.equal(isAllowedMcpOrigin("", serverOrigin), true);
  assert.equal(isAllowedMcpOrigin("https://noteim.vercel.app", serverOrigin), true);
  assert.equal(isAllowedMcpOrigin("https://claude.ai", serverOrigin), true);
  assert.equal(isAllowedMcpOrigin("https://chatgpt.com", serverOrigin), true);
  assert.equal(isAllowedMcpOrigin("http://127.0.0.1:3100", serverOrigin), true);
  assert.equal(isAllowedMcpOrigin("http://localhost:3100", serverOrigin), true);

  assert.equal(isAllowedMcpOrigin("https://evil.example.com", serverOrigin), false);
  assert.equal(isAllowedMcpOrigin("https://claude.ai.evil.com", serverOrigin), false);
  assert.equal(isAllowedMcpOrigin("not-a-url", serverOrigin), false);
});

test("Giới hạn kích thước phản hồi MCP (<= 40.000 ký tự) + truncated: true + content_notice", () => {
  const bigItems = Array.from({ length: 120 }, (_, i) => ({
    id: `seg-${i}`,
    text: "Nội dung bản chép dài để kiểm tra trần kích thước. ".repeat(15),
  }));
  const res = capMcpJsonPayload({ items: bigItems, next_offset: 120 }, MCP_MAX_RESPONSE_CHARS);
  assert.equal(res.truncated, true);
  assert.ok(res.jsonText.length <= MCP_MAX_RESPONSE_CHARS, `Độ dài ${res.jsonText.length} vượt trần`);
  const parsed = JSON.parse(res.jsonText);
  assert.equal(parsed.truncated, true);
  assert.equal(parsed.content_notice, MCP_CONTENT_NOTICE);
  assert.ok(Array.isArray(parsed.items));
  assert.ok(parsed.items.length < bigItems.length);
});

test("Phạm vi notes:read, mã lỗi cố định và WWW-Authenticate chuẩn RFC 9728", () => {
  assert.equal(hasRequiredScope("notes:read"), true);
  assert.equal(hasRequiredScope("openid notes:read"), true);
  assert.equal(hasRequiredScope("notes:write"), false);
  assert.equal(hasRequiredScope(""), false);

  const hdr = buildMcpWwwAuthenticateHeader("https://noteim.vercel.app/", MCP_ERROR_CODES.UNAUTHORIZED);
  assert.equal(
    hdr,
    'Bearer resource_metadata="https://noteim.vercel.app/.well-known/oauth-protected-resource", scope="notes:read", error="unauthorized"',
  );

  // Mã lỗi cố định chỉ gồm chữ thường và gạch dưới
  for (const code of Object.values(MCP_ERROR_CODES)) {
    assert.match(code, /^[a-z_]+$/);
  }
});

test("Hằng số thời hạn OAuth 2.1: code <= 10 phút, access ≈ 1 giờ, refresh ≈ 60 ngày", async () => {
  const { MCP_AUTH_CODE_TTL_MS, MCP_ACCESS_TOKEN_TTL_MS, MCP_REFRESH_TOKEN_TTL_MS } = await import(
    "../../lib/mcp/security.ts"
  );
  assert.ok(MCP_AUTH_CODE_TTL_MS <= 10 * 60 * 1000, "Authorization code phải hết hạn <= 10 phút");
  assert.equal(MCP_ACCESS_TOKEN_TTL_MS, 60 * 60 * 1000, "Access token hết hạn 1 giờ");
  assert.equal(MCP_REFRESH_TOKEN_TTL_MS, 60 * 24 * 60 * 60 * 1000, "Refresh token hết hạn 60 ngày");
});

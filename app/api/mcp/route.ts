/**
 * POST /api/mcp — Máy chủ Noteim MCP Streamable HTTP chạy kiểu STATELESS (P1 Phase 1.12).
 *
 * - Không giữ session trong bộ nhớ (tương thích Vercel Hobby serverless).
 * - Kiểm tra `Origin` chống DNS rebinding.
 * - Xác thực Bearer token OAuth 2.1 (`notes:read`), 401 kèm `WWW-Authenticate` chuẩn RFC 9728.
 * - Giới hạn tần suất nguyên tử bằng `hitRateLimit` theo token (đợt ngắn/phút) và theo người dùng (giờ)
 *   đọc từ `PLAN_LIMITS` (KHÔNG dùng hạn mức AI).
 */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

import { planLimitsFor } from "@/lib/data/server/monthly-quota";
import { hitRateLimit } from "@/lib/data/server/rate-limit";
import { authenticateMcpBearer, getServerOrigin } from "@/lib/mcp/oauth";
import {
  buildMcpWwwAuthenticateHeader,
  isAllowedMcpOrigin,
  MCP_ERROR_CODES,
} from "@/lib/mcp/security";
import { createNoteimMcpServer } from "@/lib/mcp/tools";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export async function POST(request: Request) {
  const serverOrigin = getServerOrigin(request);

  // 1. Kiểm tra Origin chống DNS rebinding (MCP security best practice)
  const originHeader = request.headers.get("origin");
  if (!isAllowedMcpOrigin(originHeader, serverOrigin)) {
    return Response.json(
      { error: MCP_ERROR_CODES.INVALID_ORIGIN },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  // 2. Xác thực OAuth 2.1 Bearer token (`notes:read`)
  const caller = await authenticateMcpBearer(request);
  if (!caller) {
    return Response.json(
      { error: MCP_ERROR_CODES.UNAUTHORIZED },
      {
        status: 401,
        headers: {
          "WWW-Authenticate": buildMcpWwwAuthenticateHeader(serverOrigin, MCP_ERROR_CODES.UNAUTHORIZED),
          "Cache-Control": "no-store",
        },
      },
    );
  }

  // 3. Hạn mức gọi MCP bằng hitRateLimit (đợt ngắn theo token + theo giờ theo gói người dùng)
  const limits = planLimitsFor(caller.plan);
  const burstOk = await hitRateLimit(`mcp:t:${caller.tokenId}`, limits.mcpRequestsPerMinute, MINUTE_MS);
  if (!burstOk) {
    return Response.json(
      { error: MCP_ERROR_CODES.RATE_LIMITED },
      {
        status: 429,
        headers: {
          "Retry-After": "60",
          "Cache-Control": "no-store",
        },
      },
    );
  }

  const hourlyOk = await hitRateLimit(`mcp:u:${caller.userId}`, limits.mcpRequestsPerHour, HOUR_MS);
  if (!hourlyOk) {
    return Response.json(
      { error: MCP_ERROR_CODES.RATE_LIMITED },
      {
        status: 429,
        headers: {
          "Retry-After": "3600",
          "Cache-Control": "no-store",
        },
      },
    );
  }

  // 4. Stateless Streamable HTTP transport (không giữ trạng thái giữa các request trên Vercel Hobby)
  const server = createNoteimMcpServer(caller, serverOrigin);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    const response = await transport.handleRequest(request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch {
    return Response.json(
      { error: MCP_ERROR_CODES.SERVER_ERROR },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  } finally {
    await server.close().catch(() => undefined);
  }
}

export async function GET(request: Request) {
  const serverOrigin = getServerOrigin(request);
  if (!isAllowedMcpOrigin(request.headers.get("origin"), serverOrigin)) {
    return Response.json({ error: MCP_ERROR_CODES.INVALID_ORIGIN }, { status: 403 });
  }
  const caller = await authenticateMcpBearer(request);
  if (!caller) {
    return Response.json(
      { error: MCP_ERROR_CODES.UNAUTHORIZED },
      {
        status: 401,
        headers: {
          "WWW-Authenticate": buildMcpWwwAuthenticateHeader(serverOrigin, MCP_ERROR_CODES.UNAUTHORIZED),
          "Cache-Control": "no-store",
        },
      },
    );
  }
  return Response.json(
    { error: MCP_ERROR_CODES.INVALID_REQUEST },
    { status: 405, headers: { Allow: "POST" } },
  );
}

export async function DELETE() {
  return Response.json(
    { error: MCP_ERROR_CODES.INVALID_REQUEST },
    { status: 405, headers: { Allow: "POST" } },
  );
}

/**
 * RFC 8414 — OAuth 2.0 Authorization Server Metadata cho Noteim MCP (P1 Phase 1.12).
 * Hỗ trợ RFC 9207 (`authorization_response_iss_parameter_supported: true`), PKCE S256,
 * và đăng ký client động RFC 7591 (`registration_endpoint`).
 */
import { getServerOrigin } from "@/lib/mcp/oauth";
import { MCP_SCOPE_READ } from "@/lib/mcp/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const origin = getServerOrigin(request);
  return Response.json(
    {
      issuer: origin,
      authorization_endpoint: `${origin}/authorize`,
      token_endpoint: `${origin}/api/oauth/token`,
      registration_endpoint: `${origin}/api/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: [MCP_SCOPE_READ],
      authorization_response_iss_parameter_supported: true,
    },
    {
      headers: {
        "Cache-Control": "public, max-age=300",
      },
    },
  );
}

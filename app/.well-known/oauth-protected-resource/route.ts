/**
 * RFC 9728 — OAuth 2.0 Protected Resource Metadata cho Noteim MCP (P1 Phase 1.12).
 */
import { getServerOrigin } from "@/lib/mcp/oauth";
import { MCP_SCOPE_READ } from "@/lib/mcp/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const origin = getServerOrigin(request);
  return Response.json(
    {
      resource: `${origin}/api/mcp`,
      authorization_servers: [origin],
      scopes_supported: [MCP_SCOPE_READ],
      bearer_methods_supported: ["header"],
    },
    {
      headers: {
        "Cache-Control": "public, max-age=300",
      },
    },
  );
}

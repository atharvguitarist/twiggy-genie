import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { bearer, userFromToken } from '@/lib/auth';
import { buildMcpServer } from '@/lib/mcp';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Bearer tokens only, never cookies, so letting any origin call this is safe. */
const CORS = {
  'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id, WWW-Authenticate',
};
const rpcError = (status: number, message: string, extra: Record<string, string> = {}) =>
  Response.json({ jsonrpc: '2.0', error: { code: -32001, message }, id: null }, { status, headers: { ...CORS, ...extra } });

/** Streamable HTTP without sessions: each request carries its own identity, so any server instance can answer it. */
export async function POST(req: Request) {
  const user = await userFromToken(bearer(req));
  if (!user) return rpcError(401, 'Send a valid Twiggy token as "Authorization: Bearer <token>".', { 'WWW-Authenticate': 'Bearer realm="twiggy"' });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await buildMcpServer(user).connect(transport);
  const res = await transport.handleRequest(req);
  Object.entries(CORS).forEach(([k, v]) => res.headers.set(k, v));
  return res;
}
const noStream = () => rpcError(405, 'This server is stateless. Use POST.', { Allow: 'POST, OPTIONS' });
export const GET = noStream;
export const DELETE = noStream;
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });

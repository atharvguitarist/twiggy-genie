import { cookies } from 'next/headers';
import { bearer, issueToken, userFromToken, type User } from './auth';
import { DomainError } from './errors';

export const SESSION_COOKIE = 'twiggy_session';

export async function currentUser(req?: Request): Promise<User | null> {
  const token = (req && bearer(req)) ?? (await cookies()).get(SESSION_COOKIE)?.value;
  return userFromToken(token);
}
export async function startSession(user: User) {
  (await cookies()).set(SESSION_COOKIE, await issueToken(user.id, 'session'), {
    httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 30 * 86_400,
  });
}
export const clientIp = (req: Request) => req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'local';

export function errorResponse(e: unknown) {
  if (e instanceof DomainError) return Response.json({ error: { code: e.code, message: e.message, ...e.details } }, { status: e.status });
  console.error(e);
  return Response.json({ error: { code: 'INTERNAL', message: 'Something went wrong on our side. Try again.' } }, { status: 500 });
}

/** A browser attaches the session cookie to requests other sites start, so those must come from our own pages. */
function assertSameOrigin(req: Request) {
  if (req.method === 'GET' || bearer(req)) return;
  const origin = req.headers.get('origin');
  if (origin && new URL(origin).host !== req.headers.get('host')) throw new DomainError('CROSS_SITE', 'Request came from another site.', 403);
}
export async function body(req: Request): Promise<Record<string, any>> {
  const data = await req.json().catch(() => null);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new DomainError('BAD_JSON', 'Send a JSON object.');
  return data;
}

type Ctx = { params: Promise<Record<string, string>> };
export const open = (fn: (req: Request, params: Record<string, string>) => Promise<unknown>) => async (req: Request, ctx: Ctx) => {
  try {
    assertSameOrigin(req);
    const out = await fn(req, (await ctx?.params) ?? {});
    return out instanceof Response ? out : Response.json(out);
  } catch (e) { return errorResponse(e); }
};
/** Same, for signed-in users only. */
export const authed = (fn: (user: User, req: Request, params: Record<string, string>) => Promise<unknown>) =>
  open(async (req, params) => {
    const user = await currentUser(req);
    if (!user) throw new DomainError('UNAUTHENTICATED', 'Log in first.', 401);
    return fn(user, req, params);
  });

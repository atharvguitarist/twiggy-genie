import { cookies } from 'next/headers';
import { revokeToken } from '@/lib/auth';
import { SESSION_COOKIE, open } from '@/lib/http';

export const POST = open(async () => {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await revokeToken(token);
  jar.delete(SESSION_COOKIE);
  return { ok: true };
});

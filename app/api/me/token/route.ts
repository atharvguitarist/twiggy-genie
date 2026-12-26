import { issueToken } from '@/lib/auth';
import { authed } from '@/lib/http';
import { limit } from '@/lib/rate';

export const POST = authed(async (user) => {
  await limit(`token:${user.id}`, 20, 3600);
  return { token: await issueToken(user.id, 'mcp'), expires_in_days: 90 };
});

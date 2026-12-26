import { createUser } from '@/lib/auth';
import { body, clientIp, open, startSession } from '@/lib/http';
import { limit } from '@/lib/rate';

/** One tap, own private account: visitors never share a cart. */
export const POST = open(async (req) => {
  await limit(`demo:${clientIp(req)}`, 60, 3600);
  const user = await createUser({ name: 'Guest', ...(await body(req)) }, { kind: 'demo' });
  await startSession(user);
  return { user };
});

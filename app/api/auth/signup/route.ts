import { signUp } from '@/lib/auth';
import { body, clientIp, open, startSession } from '@/lib/http';
import { limit } from '@/lib/rate';

export const POST = open(async (req) => {
  await limit(`signup:${clientIp(req)}`, 30, 3600);
  const { email, password, ...profile } = await body(req);
  const user = await signUp(email, password, profile);
  await startSession(user);
  return { user };
});

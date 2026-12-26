import { logIn } from '@/lib/auth';
import { body, open, startSession } from '@/lib/http';

export const POST = open(async (req) => {
  const { email, password } = await body(req);
  const user = await logIn(email, password);
  await startSession(user);
  return { user };
});

import { createUser, issueToken } from '@/lib/auth';
import { body, clientIp, open } from '@/lib/http';
import { limit } from '@/lib/rate';

/** Contract endpoint for the automated tests: a fresh user with this profile, and a token for /mcp. */
export const POST = open(async (req) => {
  await limit(`eval:${clientIp(req)}`, 300, 60);
  const p = await body(req);
  const user = await createUser({ diet: p.diet, allergens: p.allergens ?? [], city: p.city, budget: p.budget, name: 'Eval user' }, { kind: 'eval' });
  return { token: await issueToken(user.id, 'eval') };
});

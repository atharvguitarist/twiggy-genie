import { openGroup } from '@/lib/cart';
import { authed } from '@/lib/http';

export const POST = authed(async (user) => ({ code: await openGroup(user) }));

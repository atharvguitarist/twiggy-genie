import { updateProfile } from '@/lib/auth';
import { authed, body } from '@/lib/http';
import { favourites } from '@/lib/orders';

export const GET = authed(async (user) => ({ user, favourites: await favourites(user) }));
export const PATCH = authed(async (user, req) => ({ user: await updateProfile(user, await body(req)) }));

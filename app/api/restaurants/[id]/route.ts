import { getMenu } from '@/lib/catalog';
import { authed } from '@/lib/http';

export const GET = authed((user, _req, { id }) => getMenu(user, id));

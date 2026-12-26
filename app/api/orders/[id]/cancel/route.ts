import { authed } from '@/lib/http';
import { cancelOrder } from '@/lib/orders';

export const POST = authed((user, _req, { id }) => cancelOrder(user, id));

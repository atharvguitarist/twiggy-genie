import { placeOrder } from '@/lib/cart';
import { authed, body } from '@/lib/http';
import { listOrders } from '@/lib/orders';

export const GET = authed(async (user) => ({ orders: await listOrders(user) }));
export const POST = authed(async (user, req) => placeOrder(user, String((await body(req)).confirmation_id ?? '')));

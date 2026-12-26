import { clearCart, viewCart } from '@/lib/cart';
import { authed } from '@/lib/http';

export const GET = authed((user) => viewCart(user));
export const DELETE = authed((user) => clearCart(user));

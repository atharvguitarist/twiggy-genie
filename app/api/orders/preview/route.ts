import { previewOrder } from '@/lib/cart';
import { authed } from '@/lib/http';

export const POST = authed((user) => previewOrder(user));

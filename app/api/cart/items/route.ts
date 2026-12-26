import { addToCart } from '@/lib/cart';
import { authed, body } from '@/lib/http';

export const POST = authed(async (user, req) => {
  const b = await body(req);
  return addToCart(user, {
    dish_id: String(b.dish_id), quantity: b.quantity, mode: b.mode === 'set' ? 'set' : 'add', replace_cart: b.replace_cart === true,
    avoid_allergens: Array.isArray(b.avoid_allergens) ? b.avoid_allergens.map(String) : undefined,
    max_total: Number.isInteger(b.max_total) && b.max_total > 0 ? b.max_total : undefined,
  }, typeof b.added_by === 'string' ? b.added_by : '');
});

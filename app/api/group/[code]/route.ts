import { addToCart, findGroup } from '@/lib/cart';
import { getMenu, searchRestaurants } from '@/lib/catalog';
import { DomainError } from '@/lib/errors';
import { body, open } from '@/lib/http';
import { limit } from '@/lib/rate';

/** What a friend may see: the food and the total. Never the host's address, email or allergies. */
async function publicView(code: string, query = '') {
  const { host, cart, ordered } = await findGroup(code);
  const base = { host: host.name, ordered, restaurant: cart.restaurant, items: cart.items.map(({ allergens: _, ...i }) => i), total: cart.total };
  if (ordered) return { ...base, dishes: [] };
  if (cart.restaurant) {
    const menu = await getMenu(host, cart.restaurant.restaurant_id, cart.avoid_allergens);
    return { ...base, dishes: menu.dishes.filter((d) => d.allowed && d.name.toLowerCase().includes(query.toLowerCase())).map((d) => ({ dish_id: d.dish_id, name: d.name, price: d.price, veg_type: d.veg_type, spice_level: d.spice_level })) };
  }
  const found = await searchRestaurants(host, { query, limit: 6 });
  return { ...base, dishes: found.restaurants.flatMap((r) => r.matching_dishes.slice(0, 3).map((d) => ({ dish_id: d.dish_id, name: d.name, price: d.price, veg_type: d.veg_type, spice_level: d.spice_level, restaurant: r.name }))) };
}
export const GET = open((req, { code }) => publicView(code, (new URL(req.url).searchParams.get('query') ?? '').slice(0, 60)));
export const POST = open(async (req, { code }) => {
  await limit(`group:${code}`, 60, 60);
  const b = await body(req);
  const name = String(b.name ?? '').trim().slice(0, 30);
  if (!name) throw new DomainError('NAME_NEEDED', 'Add your name so the host knows who ordered what.');
  const { host, ordered } = await findGroup(code);
  if (ordered) throw new DomainError('ALREADY_ORDERED', 'This order has already been placed.', 409);
  const quantity = Number(b.quantity);
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 10) throw new DomainError('BAD_QUANTITY', 'Choose between 0 and 10.');
  try {
    await addToCart(host, { dish_id: String(b.dish_id), quantity, mode: 'set' }, name);
  } catch (e) {
    // The reason names the host's allergy or diet, which is not the guest's to know.
    if (e instanceof DomainError && ['ALLERGEN_BLOCKED', 'DIET_BLOCKED', 'OVER_SPENDING_CAP'].includes(e.code))
      throw new DomainError('NOT_ALLOWED', 'That dish does not fit the rules for this group order. Pick another.', 422);
    throw e;
  }
  return publicView(code);
});

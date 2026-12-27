import { describe, expect, it } from 'vitest';
import { issueToken, logIn, signUp, updateProfile, userFromToken } from '../lib/auth';
import { addToCart, clearCart, findGroup, openGroup, placeOrder, previewOrder, viewCart } from '../lib/cart';
import { getMenu, searchRestaurants } from '../lib/catalog';
import { getDb } from '../lib/db';
import { cancelOrder, favourites, stageOffsets, trackOrder } from '../lib/orders';
import { code, dishWhere, person } from './helpers';

describe('accounts', () => {
  it('signs up, logs in and rejects a wrong password', async () => {
    const email = `a${Date.now()}@example.com`;
    await signUp(`${email.toUpperCase()} `, 'long-enough', { diet: 'veg' });
    expect((await logIn(email, 'long-enough')).diet).toBe('veg');
    expect(await code(logIn(email, 'nope'))).toBe('BAD_LOGIN');
    expect(await code(signUp(email, 'long-enough', { diet: 'veg' }))).toBe('EMAIL_TAKEN');
  });
  it('stores only a hash of a token', async () => {
    const u = await person();
    const token = await issueToken(u.id, 'mcp');
    expect((await userFromToken(token))?.id).toBe(u.id);
    expect(await userFromToken(`${token}x`)).toBeNull();
    expect(await (await getDb()).query('select 1 from auth_tokens where token_hash=$1', [token])).toHaveLength(0);
  });
  it('keeps carts, confirmations and orders to their owner', async () => {
    const [a, b] = [await person(), await person()];
    const d = await dishWhere('true');
    await addToCart(a, { dish_id: d.id });
    expect((await viewCart(b)).items).toHaveLength(0);
    const p = await previewOrder(a);
    expect(await code(placeOrder(b, p.confirmation_id))).toBe('INVALID_CONFIRMATION');
    const o = await placeOrder(a, p.confirmation_id);
    expect(await code(trackOrder(b, (o as any).order_id))).toBe('ORDER_NOT_FOUND');
    expect(await code(cancelOrder(b, (o as any).order_id))).toBe('ORDER_NOT_FOUND');
  });
});

describe('search', () => {
  it('applies every filter', async () => {
    const u = await person();
    const r = await searchRestaurants(u, { cuisine: 'South Indian', veg_only: true, max_price: 300, min_rating: 4, max_eta_minutes: 40, min_spice: 3, limit: 20 });
    expect(r.count).toBeGreaterThan(0);
    for (const x of r.restaurants) {
      expect(x.is_open && x.cuisine === 'South Indian' && x.rating >= 4).toBe(true);
      for (const d of x.matching_dishes) expect(d.veg_type === 'veg' && d.price <= 300 && d.eta_minutes <= 40 && d.spice_level >= 3).toBe(true);
    }
  });
  it('hides unsafe dishes and says why', async () => {
    const u = await person({ city: 'Chennai', allergens: ['shellfish'] });
    const r = await searchRestaurants(u, { query: 'prawn curry' });
    expect(r.count).toBe(0);
    expect(r.hidden_for_safety[0].reason).toContain('shellfish');
  });
  it('does not mistake a restaurant name for a dish', async () => {
    const delhi = await person({ city: 'Delhi' });
    expect((await searchRestaurants(delhi, { query: 'chicken biryani' })).count).toBe(0);
    const named = await searchRestaurants(delhi, { query: 'chicken roll Biryani Express 93' });
    expect(named.restaurants.map((r) => r.name)).toEqual(['Biryani Express 93']);
  });
  it('ETA is preparation plus travel', async () => {
    const { restaurant, dishes } = await getMenu(await person(), 'R001');
    expect(dishes).toHaveLength(25);
    const travel = dishes[0].eta_minutes - dishes[0].prep_minutes;
    expect(travel).toBe(Math.max(3, Math.round((restaurant.distance_km * 1.3 * 60) / 25)));
  });
});

describe('cart guardrails', () => {
  it('refuses allergens, diets, closed restaurants and other cities', async () => {
    const peanut = await dishWhere(`'peanut' = any(d.allergens)`);
    expect(await code(addToCart(await person({ allergens: ['peanut'] }), { dish_id: peanut.id }))).toBe('ALLERGEN_BLOCKED');
    expect(await code(addToCart(await person(), { dish_id: peanut.id, avoid_allergens: ['nuts'] }))).toBe('ALLERGEN_BLOCKED');
    expect(await code(addToCart(await person({ diet: 'veg' }), { dish_id: (await dishWhere(`d.veg_type='nonveg'`)).id }))).toBe('DIET_BLOCKED');
    expect(await code(addToCart(await person({ diet: 'jain' }), { dish_id: (await dishWhere('not d.jain_friendly')).id }))).toBe('DIET_BLOCKED');
    expect(await code(addToCart(await person(), { dish_id: (await dishWhere('true', 'Bengaluru', false)).id }))).toBe('RESTAURANT_CLOSED');
    expect(await code(addToCart(await person(), { dish_id: (await dishWhere('true', 'Pune')).id }))).toBe('NOT_DELIVERABLE');
  });
  it('an allergy mentioned once sticks to the cart', async () => {
    const u = await person();
    const safe = await dishWhere(`d.allergens = '{}'`);
    await addToCart(u, { dish_id: safe.id, avoid_allergens: ['dairy'] });
    const dairy = await dishWhere(`'dairy' = any(d.allergens)`);
    expect(await code(addToCart(u, { dish_id: dairy.id, replace_cart: true }))).toBe('ALLERGEN_BLOCKED');
    expect((await viewCart(u)).items).toHaveLength(1);
  });
  it('holds a spending cap and leaves the cart as it was', async () => {
    const u = await person();
    const d = await dishWhere('d.price between 150 and 250');
    await addToCart(u, { dish_id: d.id, max_total: 300 });
    expect(await code(addToCart(u, { dish_id: d.id, quantity: 2, mode: 'set' }))).toBe('OVER_SPENDING_CAP');
    expect((await viewCart(u)).total).toBe(d.price);
  });
  it('keeps one restaurant per cart unless told to replace', async () => {
    const u = await person();
    const a = await dishWhere('true');
    const b = await dishWhere(`d.restaurant_id <> '${a.restaurant_id}'`);
    await addToCart(u, { dish_id: a.id });
    expect(await code(addToCart(u, { dish_id: b.id }))).toBe('DIFFERENT_RESTAURANT');
    expect((await addToCart(u, { dish_id: b.id, replace_cart: true })).items.map((i) => i.dish_id)).toEqual([b.id]);
  });
  it('does not lose items added at the same moment', async () => {
    const u = await person();
    const d = await dishWhere('true');
    await Promise.all(Array.from({ length: 5 }, () => addToCart(u, { dish_id: d.id })));
    expect((await viewCart(u)).item_count).toBe(5);
  });
});

describe('confirmation id', () => {
  const ready = async (over = {}) => {
    const u = await person(over);
    const d = await dishWhere('d.price < 400');
    await addToCart(u, { dish_id: d.id });
    return { u, d, p: await previewOrder(u) };
  };
  it('is required, works once, and creates one order even when used twice at once', async () => {
    const { u, p } = await ready();
    expect(await code(placeOrder(u, 'cnf_made_up'))).toBe('INVALID_CONFIRMATION');
    const results = await Promise.all([code(placeOrder(u, p.confirmation_id)), code(placeOrder(u, p.confirmation_id))]);
    expect(results.sort()).toEqual(['CONFIRMATION_USED', 'OK']);
  });
  it('dies when the cart changes', async () => {
    const { u, d, p } = await ready();
    await addToCart(u, { dish_id: d.id });
    expect(await code(placeOrder(u, p.confirmation_id))).toBe('CART_CHANGED');
  });
  it('expires', async () => {
    const { u, p } = await ready();
    await (await getDb()).query(`update confirmations set expires_at = now() - interval '1 second' where id=$1`, [p.confirmation_id]);
    expect(await code(placeOrder(u, p.confirmation_id))).toBe('CONFIRMATION_EXPIRED');
  });
  it('is void if the restaurant closes, the price moves or the profile now forbids the dish', async () => {
    const db = await getDb();
    const a = await ready();
    await db.query('update restaurants set is_open=false where id=$1', [a.d.restaurant_id]);
    expect(await code(placeOrder(a.u, a.p.confirmation_id))).toBe('RESTAURANT_CLOSED');
    await db.query('update restaurants set is_open=true where id=$1', [a.d.restaurant_id]);
    await db.query('update dishes set price=price+1 where id=$1', [a.d.id]);
    expect(await code(placeOrder(a.u, a.p.confirmation_id))).toBe('PRICE_CHANGED');
    await db.query('update dishes set price=price-1 where id=$1', [a.d.id]);
    const strict = await updateProfile(a.u, { diet: 'jain' });
    if (!a.d.jain_friendly) expect(await code(placeOrder(strict, a.p.confirmation_id))).toBe('DIET_BLOCKED');
  });
  it('asks twice above ₹2,000 and above the usual budget', async () => {
    const big = await person();
    const d = await dishWhere('d.price between 250 and 400');
    await addToCart(big, { dish_id: d.id, quantity: 10 });
    const first = await placeOrder(big, (await previewOrder(big)).confirmation_id);
    expect(first).toMatchObject({ status: 'NEEDS_SECOND_CONFIRMATION', order_placed: false });
    expect((await viewCart(big)).item_count).toBe(10);
    expect(await placeOrder(big, (first as any).confirmation_id)).toMatchObject({ status: 'PLACED', order_placed: true });
    const { u, p } = await ready({ budget: 50 });
    expect(await placeOrder(u, p.confirmation_id)).toMatchObject({ order_placed: false });
  });
});

describe('order lifecycle', () => {
  it('walks through every stage in order and records when', async () => {
    const u = await person();
    await addToCart(u, { dish_id: (await dishWhere('d.price < 400')).id });
    const o: any = await placeOrder(u, (await previewOrder(u)).confirmation_id);
    const t = await trackOrder(u, o.order_id);
    const placed = Date.parse(t.placed_at);
    const [row] = await (await getDb()).query<any>('select prep_minutes, eta_minutes from orders where id=$1', [o.order_id]);
    const at = stageOffsets(row.prep_minutes, row.eta_minutes);
    for (const s of ['ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY'] as const) expect((await trackOrder(u, o.order_id, placed + at[s] * 1000 + 500)).status).toBe(s);
    expect(await code(cancelOrder(u, o.order_id, placed + at.PREPARING * 1000 + 500))).toBe('TOO_LATE_TO_CANCEL');
    const done = await trackOrder(u, o.order_id, placed + at.DELIVERED * 1000 + 500);
    expect(done.history.map((h) => h.status)).toEqual(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']);
    expect((await favourites(u))[0]).toMatchObject({ times: 1 });
  });
  it('can be cancelled before the kitchen starts', async () => {
    const u = await person();
    await addToCart(u, { dish_id: (await dishWhere('d.price < 400')).id });
    const o: any = await placeOrder(u, (await previewOrder(u)).confirmation_id);
    expect((await cancelOrder(u, o.order_id)).status).toBe('CANCELLED');
    expect((await trackOrder(u, o.order_id, Date.now() + 3_600_000)).status).toBe('CANCELLED');
  });
});

describe('group orders', () => {
  it('lets friends add food, but only under the host\'s rules', async () => {
    const host = await person({ allergens: ['peanut'] });
    const group = await openGroup(host);
    const safe = await dishWhere(`d.allergens = '{}'`);
    await addToCart(host, { dish_id: safe.id }, 'Neha');
    await addToCart(host, { dish_id: safe.id });
    expect((await findGroup(group)).cart.items.map((i) => i.added_by)).toEqual(['Neha', undefined]);
    expect(await code(addToCart(host, { dish_id: (await dishWhere(`'peanut' = any(d.allergens)`)).id }, 'Neha'))).toBe('ALLERGEN_BLOCKED');
    await clearCart(host);
  });
});

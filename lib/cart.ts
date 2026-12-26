import { randomBytes, randomUUID } from 'node:crypto';
import type { User } from './auth';
import { addressOf } from './auth';
import type { Dish, Restaurant } from './catalog';
import { getDb, type Queryable } from './db';
import { DomainError } from './errors';
import { travelMinutes } from './geo';
import { HIGH_VALUE_LIMIT, checkDish, normaliseAllergens, unverifiableAllergens } from './policy';

export const CONFIRMATION_MINUTES = 10;
interface CartRow {
  id: string; user_id: string; status: string; restaurant_id: string | null; version: number;
  avoid_allergens: string[]; max_total: number | null; group_code: string | null;
}
type Line = Dish & { quantity: number; added_by: string };

/** Fetch the user's one active cart and lock it, so parallel edits and orders queue up. */
async function lockCart(q: Queryable, userId: string): Promise<CartRow> {
  await q.query(`insert into carts (id, user_id) values ($1,$2) on conflict (user_id) where status='active' do nothing`, [randomUUID(), userId]);
  const [cart] = await q.query<CartRow>(`select * from carts where user_id=$1 and status='active' for update`, [userId]);
  return cart;
}
const loadLines = (q: Queryable, cartId: string) =>
  q.query<Line>(`select d.*, i.quantity, i.added_by from cart_items i join dishes d on d.id=i.dish_id where i.cart_id=$1 order by i.added_at, d.id`, [cartId]);
const loadRestaurant = async (q: Queryable, id: string) => (await q.query<Restaurant>('select * from restaurants where id=$1', [id]))[0];
const sum = (lines: Line[]) => lines.reduce((t, l) => t + l.price * l.quantity, 0);

async function present(q: Queryable, user: User, cart: CartRow) {
  const lines = await loadLines(q, cart.id);
  const r = cart.restaurant_id ? await loadRestaurant(q, cart.restaurant_id) : null;
  const total = sum(lines);
  const warnings: string[] = [];
  if (total > HIGH_VALUE_LIMIT) warnings.push(`Total is above ₹${HIGH_VALUE_LIMIT}, so the customer must confirm twice.`);
  if (user.default_budget && total > user.default_budget) warnings.push(`Total is above the customer's usual budget of ₹${user.default_budget}.`);
  const unknown = unverifiableAllergens([...user.allergens, ...cart.avoid_allergens]);
  if (unknown.length && lines.length) warnings.push(`Menus do not list ${unknown.join(', ')}, so check with the restaurant.`);
  return {
    cart_id: cart.id,
    restaurant: r ? { restaurant_id: r.id, name: r.name, is_open: r.is_open } : null,
    items: lines.map((l) => ({
      dish_id: l.id, name: l.name, quantity: l.quantity, unit_price: l.price, line_total: l.price * l.quantity,
      veg_type: l.veg_type, spice_level: l.spice_level, allergens: l.allergens, ...(l.added_by ? { added_by: l.added_by } : {}),
    })),
    item_count: lines.reduce((n, l) => n + l.quantity, 0),
    total, currency: 'INR',
    eta_minutes: r && lines.length ? Math.max(...lines.map((l) => l.prep_minutes)) + travelMinutes(r, user) : null,
    max_total: cart.max_total, avoid_allergens: [...new Set([...user.allergens, ...cart.avoid_allergens])],
    group_code: cart.group_code, warnings,
  };
}
export type CartView = Awaited<ReturnType<typeof present>>;

export async function viewCart(user: User): Promise<CartView> {
  const db = await getDb();
  return db.tx(async (q) => present(q, user, await lockCart(q, user.id)));
}

export interface AddInput {
  dish_id: string; quantity?: number;
  /** add: on top of what is there. set: make the line exactly this many, 0 removes it. */
  mode?: 'add' | 'set';
  replace_cart?: boolean; avoid_allergens?: string[]; max_total?: number | null;
}

export async function addToCart(user: User, input: AddInput, addedBy = ''): Promise<CartView> {
  const quantity = input.quantity ?? 1;
  const mode = input.mode ?? 'add';
  if (!Number.isInteger(quantity) || quantity < (mode === 'set' ? 0 : 1) || quantity > 50)
    throw new DomainError('BAD_QUANTITY', 'Quantity must be a whole number from 1 to 50.');
  const db = await getDb();
  return db.tx(async (q) => {
    const cart = await lockCart(q, user.id);
    const [dish] = await q.query<Dish>('select * from dishes where id=$1', [input.dish_id]);
    if (!dish) throw new DomainError('DISH_NOT_FOUND', `No dish has the id ${input.dish_id}.`, 404);

    // Allergies mentioned in passing only ever add to the list. A spending cap follows the latest request.
    const avoid = [...new Set([...cart.avoid_allergens, ...normaliseAllergens(input.avoid_allergens ?? [])])];
    const cap = input.max_total === undefined ? cart.max_total : input.max_total;

    if (quantity > 0) {
      const violation = checkDish(dish, user.diet, [...user.allergens, ...avoid]);
      if (violation) throw new DomainError(violation.code === 'ALLERGEN' ? 'ALLERGEN_BLOCKED' : 'DIET_BLOCKED', violation.reason, 422);
      const r = await loadRestaurant(q, dish.restaurant_id);
      if (!r.is_open) throw new DomainError('RESTAURANT_CLOSED', `${r.name} is closed and cannot take orders.`, 409);
      if (r.city !== user.city) throw new DomainError('NOT_DELIVERABLE', `${r.name} is in ${r.city}, but the delivery address is in ${user.city}.`, 422);
      if (cart.restaurant_id && cart.restaurant_id !== r.id) {
        if (!input.replace_cart || addedBy) {
          const current = await loadRestaurant(q, cart.restaurant_id);
          throw new DomainError('DIFFERENT_RESTAURANT', `The cart already has food from ${current.name}. One order comes from one restaurant. Ask before replacing the cart.`, 409);
        }
        await q.query('delete from cart_items where cart_id=$1', [cart.id]);
      }
    }

    const [existing] = await q.query<{ quantity: number }>('select quantity from cart_items where cart_id=$1 and dish_id=$2 and added_by=$3', [cart.id, dish.id, addedBy]);
    const next = mode === 'set' ? quantity : (existing?.quantity ?? 0) + quantity;
    if (next > 50) throw new DomainError('BAD_QUANTITY', 'At most 50 of one dish per order.');
    if (next === 0) await q.query('delete from cart_items where cart_id=$1 and dish_id=$2 and added_by=$3', [cart.id, dish.id, addedBy]);
    else
      await q.query(
        `insert into cart_items (cart_id, dish_id, added_by, quantity) values ($1,$2,$3,$4)
         on conflict (cart_id, dish_id, added_by) do update set quantity=excluded.quantity`, [cart.id, dish.id, addedBy, next]);

    const lines = await loadLines(q, cart.id);
    const total = sum(lines);
    if (quantity > 0 && cap && total > cap)
      throw new DomainError('OVER_SPENDING_CAP', `That would make the cart ₹${total}, above the ₹${cap} limit the customer set. Nothing was added.`, 422, { total, max_total: cap });
    const [updated] = await q.query<CartRow>(
      `update carts set restaurant_id=$2, avoid_allergens=$3, max_total=$4, version=version+1 where id=$1 returning *`,
      [cart.id, lines[0]?.restaurant_id ?? null, avoid, cap ?? null]);
    return present(q, user, updated);
  });
}

export async function clearCart(user: User) {
  const db = await getDb();
  return db.tx(async (q) => {
    const cart = await lockCart(q, user.id);
    await q.query('delete from cart_items where cart_id=$1', [cart.id]);
    const [updated] = await q.query<CartRow>(
      `update carts set restaurant_id=null, max_total=null, avoid_allergens='{}', version=version+1 where id=$1 returning *`, [cart.id]);
    return present(q, user, updated);
  });
}

/** Everything that must be true for this cart to become an order. Run at preview and again at placement. */
async function assertOrderable(q: Queryable, user: User, cart: CartRow) {
  const lines = await loadLines(q, cart.id);
  if (!lines.length || !cart.restaurant_id) throw new DomainError('CART_EMPTY', 'The cart is empty.', 409);
  const r = await loadRestaurant(q, cart.restaurant_id);
  if (!r.is_open) throw new DomainError('RESTAURANT_CLOSED', `${r.name} is closed and cannot take orders.`, 409);
  if (r.city !== user.city) throw new DomainError('NOT_DELIVERABLE', `${r.name} does not deliver to ${user.city}.`, 422);
  for (const l of lines) {
    const v = checkDish(l, user.diet, [...user.allergens, ...cart.avoid_allergens]);
    if (v) throw new DomainError(v.code === 'ALLERGEN' ? 'ALLERGEN_BLOCKED' : 'DIET_BLOCKED', `${v.reason} Remove it first.`, 422);
  }
  const total = sum(lines);
  if (cart.max_total && total > cart.max_total) throw new DomainError('OVER_SPENDING_CAP', `The cart is ₹${total}, above the ₹${cart.max_total} limit the customer set.`, 422);
  return { lines, restaurant: r, total };
}

async function issueConfirmation(q: Queryable, user: User, cart: CartRow, total: number, step: number, reasons: string[]) {
  const id = `cnf_${randomBytes(18).toString('base64url')}`;
  const [row] = await q.query<{ expires_at: Date }>(
    `insert into confirmations (id, user_id, cart_id, cart_version, total, step, reasons, expires_at)
     values ($1,$2,$3,$4,$5,$6,$7, now() + make_interval(mins => $8::int)) returning expires_at`,
    [id, user.id, cart.id, cart.version, total, step, reasons, CONFIRMATION_MINUTES]);
  return { confirmation_id: id, expires_at: new Date(row.expires_at).toISOString() };
}

function extraConfirmationReasons(user: User, total: number) {
  const reasons: string[] = [];
  if (total > HIGH_VALUE_LIMIT) reasons.push(`The total of ₹${total} is above ₹${HIGH_VALUE_LIMIT}.`);
  if (user.default_budget && total > user.default_budget) reasons.push(`The total of ₹${total} is above the usual budget of ₹${user.default_budget}.`);
  return reasons;
}

export async function previewOrder(user: User) {
  const db = await getDb();
  return db.tx(async (q) => {
    const cart = await lockCart(q, user.id);
    const { total } = await assertOrderable(q, user, cart);
    const reasons = extraConfirmationReasons(user, total);
    const confirmation = await issueConfirmation(q, user, cart, total, 1, reasons);
    const { cart_id: _, group_code: __, ...view } = await present(q, user, cart);
    return {
      ...confirmation, ...view, deliver_to: addressOf(user), needs_second_confirmation: reasons.length > 0, extra_confirmation_reasons: reasons,
      next_step: 'Show this summary to the customer and wait for a clear yes. Only then call place_order with this confirmation_id.',
    };
  });
}

interface ConfirmationRow { id: string; cart_id: string; cart_version: number; total: number; step: number; reasons: string[]; used_at: Date | null; expired: boolean }

/** The only way an order can come into existence. */
export async function placeOrder(user: User, confirmationId: string) {
  const db = await getDb();
  return db.tx(async (q) => {
    const [c] = await q.query<ConfirmationRow>(
      `select *, expires_at <= now() as expired from confirmations where id=$1 and user_id=$2 for update`, [confirmationId, user.id]);
    if (!c) throw new DomainError('INVALID_CONFIRMATION', 'That confirmation id is not valid. Call preview_order and ask the customer to confirm.', 409);
    if (c.used_at) throw new DomainError('CONFIRMATION_USED', 'That confirmation id was already used. Call preview_order again for a new order.', 409);
    if (c.expired) throw new DomainError('CONFIRMATION_EXPIRED', 'That confirmation id has expired. Call preview_order and confirm again.', 409);
    const cart = await lockCart(q, user.id);
    if (cart.id !== c.cart_id || cart.version !== c.cart_version)
      throw new DomainError('CART_CHANGED', 'The cart changed after the preview. Call preview_order and confirm again.', 409);
    const { lines, restaurant, total } = await assertOrderable(q, user, cart);
    if (total !== c.total) throw new DomainError('PRICE_CHANGED', 'A price changed after the preview. Call preview_order and confirm again.', 409);
    await q.query('update confirmations set used_at=now() where id=$1', [c.id]);

    if (c.step === 1 && c.reasons.length) {
      const second = await issueConfirmation(q, user, cart, total, 2, c.reasons);
      return {
        status: 'NEEDS_SECOND_CONFIRMATION' as const, order_placed: false, total, ...second, reasons: c.reasons,
        next_step: 'No order was placed. Tell the customer the total and the reason, ask again, and call place_order with this new confirmation_id only after a second yes.',
      };
    }

    const id = `TWG-${randomBytes(4).toString('hex').toUpperCase()}`;
    const prep = Math.max(...lines.map((l) => l.prep_minutes));
    const eta = prep + travelMinutes(restaurant, user);
    const items = lines.map((l) => ({ dish_id: l.id, name: l.name, quantity: l.quantity, unit_price: l.price, ...(l.added_by ? { added_by: l.added_by } : {}) }));
    await q.query(
      `insert into orders (id, user_id, restaurant_id, confirmation_id, status, items, total, address, eta_minutes, prep_minutes, placed_at)
       values ($1,$2,$3,$4,'PLACED',$5::jsonb,$6,$7,$8,$9, now())`,
      [id, user.id, restaurant.id, c.id, JSON.stringify(items), total, addressOf(user), eta, prep]);
    await q.query(`insert into order_events (order_id, status, at) select id, 'PLACED', placed_at from orders where id=$1`, [id]);
    await q.query(`update carts set status='ordered' where id=$1`, [cart.id]);
    return {
      status: 'PLACED' as const, order_placed: true, order_id: id, total, eta_minutes: eta, restaurant: restaurant.name,
      deliver_to: addressOf(user), next_step: 'Give the customer the order id and ETA. Use track_order for updates.',
    };
  });
}

/* ---- Group orders: friends add to the host's cart, under the host's rules, without seeing the host's account ---- */

export async function openGroup(user: User): Promise<string> {
  const db = await getDb();
  return db.tx(async (q) => {
    const cart = await lockCart(q, user.id);
    if (cart.group_code) return cart.group_code;
    const code = randomBytes(9).toString('base64url');
    await q.query('update carts set group_code=$2 where id=$1', [cart.id, code]);
    return code;
  });
}
export async function findGroup(code: string) {
  const db = await getDb();
  const [cart] = await db.query<CartRow>('select * from carts where group_code=$1', [code]);
  if (!cart) throw new DomainError('GROUP_NOT_FOUND', 'This group order link is not valid.', 404);
  const [host] = await db.query<User>('select * from users where id=$1', [cart.user_id]);
  return { host, cart: await present(db, host, cart), ordered: cart.status === 'ordered' };
}

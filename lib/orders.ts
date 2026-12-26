import type { User } from './auth';
import { getDb, type Queryable } from './db';
import { DomainError } from './errors';

export const STAGES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;
export type OrderStatus = (typeof STAGES)[number] | 'CANCELLED';
interface OrderRow {
  id: string; user_id: string; restaurant_id: string; restaurant_name: string; status: OrderStatus;
  items: { dish_id: string; name: string; quantity: number; unit_price: number }[];
  total: number; address: string; eta_minutes: number; prep_minutes: number; placed_at: Date;
}

const speed = () => Math.max(1, Number(process.env.SIM_SPEED) || 10);
/** Real seconds, not sped up: a person needs time to change their mind. */
const ACCEPT_AFTER = 15;
const PREPARE_AFTER = 75;

/** When each stage begins, in seconds after placement. Kitchen and road time run at SIM_SPEED. */
export function stageOffsets(prepMinutes: number, etaMinutes: number): Record<(typeof STAGES)[number], number> {
  const cook = (prepMinutes * 60) / speed();
  const ride = ((etaMinutes - prepMinutes) * 60) / speed();
  return { PLACED: 0, ACCEPTED: ACCEPT_AFTER, PREPARING: PREPARE_AFTER, OUT_FOR_DELIVERY: PREPARE_AFTER + cook, DELIVERED: PREPARE_AFTER + cook + ride };
}

/**
 * The simulator. Serverless functions have no background worker, so stages are a pure function of
 * elapsed time and are written down, with the time they were due, whenever anyone looks at the order.
 */
async function advance(q: Queryable, o: OrderRow, now = Date.now()): Promise<OrderRow> {
  if (o.status === 'CANCELLED' || o.status === 'DELIVERED') return o;
  const placed = new Date(o.placed_at).getTime();
  const offsets = stageOffsets(o.prep_minutes, o.eta_minutes);
  const due = STAGES.filter((s) => placed + offsets[s] * 1000 <= now);
  const latest = due.at(-1) ?? 'PLACED';
  if (latest === o.status) return o;
  for (const s of due)
    await q.query('insert into order_events (order_id, status, at) values ($1,$2,$3) on conflict do nothing', [o.id, s, new Date(placed + offsets[s] * 1000)]);
  await q.query('update orders set status=$2 where id=$1', [o.id, latest]);
  return { ...o, status: latest };
}

const SELECT = `select o.*, r.name as restaurant_name from orders o join restaurants r on r.id=o.restaurant_id`;

async function present(q: Queryable, o: OrderRow, now = Date.now()) {
  const events = await q.query<{ status: string; at: Date }>('select status, at from order_events where order_id=$1 order by at', [o.id]);
  const deliveredAt = new Date(o.placed_at).getTime() + stageOffsets(o.prep_minutes, o.eta_minutes).DELIVERED * 1000;
  const live = o.status !== 'DELIVERED' && o.status !== 'CANCELLED';
  return {
    order_id: o.id, status: o.status, restaurant: o.restaurant_name, items: o.items, total: o.total, deliver_to: o.address,
    placed_at: new Date(o.placed_at).toISOString(), eta_minutes: o.eta_minutes,
    /** Seconds of demo time left, for the live tracker. */
    simulated_seconds_left: live ? Math.max(0, Math.round((deliveredAt - now) / 1000)) : 0,
    can_cancel: o.status === 'PLACED' || o.status === 'ACCEPTED',
    history: events.map((e) => ({ status: e.status, at: new Date(e.at).toISOString() })),
  };
}
export type OrderView = Awaited<ReturnType<typeof present>>;

async function lockOrder(q: Queryable, user: User, orderId?: string): Promise<OrderRow> {
  const [o] = orderId
    ? await q.query<OrderRow>(`${SELECT} where o.user_id=$1 and o.id=$2 for update of o`, [user.id, orderId])
    : await q.query<OrderRow>(`${SELECT} where o.user_id=$1 order by o.placed_at desc limit 1 for update of o`, [user.id]);
  if (!o) throw new DomainError('ORDER_NOT_FOUND', orderId ? `You have no order ${orderId}.` : 'You have no orders yet.', 404);
  return o;
}

export async function trackOrder(user: User, orderId?: string, now = Date.now()): Promise<OrderView> {
  return (await getDb()).tx(async (q) => present(q, await advance(q, await lockOrder(q, user, orderId), now), now));
}

export async function cancelOrder(user: User, orderId: string, now = Date.now()): Promise<OrderView> {
  return (await getDb()).tx(async (q) => {
    const o = await advance(q, await lockOrder(q, user, orderId), now);
    if (o.status === 'CANCELLED') return present(q, o, now);
    if (o.status !== 'PLACED' && o.status !== 'ACCEPTED')
      // Thrown inside the transaction, so the stage we just worked out is recomputed on the next look.
      throw new DomainError('TOO_LATE_TO_CANCEL', `Order ${o.id} is already ${o.status.toLowerCase().replaceAll('_', ' ')} and can no longer be cancelled.`, 409);
    await q.query(`update orders set status='CANCELLED' where id=$1`, [o.id]);
    await q.query(`insert into order_events (order_id, status, at) values ($1,'CANCELLED',$2)`, [o.id, new Date(now)]);
    return present(q, { ...o, status: 'CANCELLED' }, now);
  });
}

export async function listOrders(user: User, limit = 10): Promise<OrderView[]> {
  return (await getDb()).tx(async (q) => {
    const rows = await q.query<OrderRow>(`${SELECT} where o.user_id=$1 order by o.placed_at desc limit $2 for update of o`, [user.id, limit]);
    const out: OrderView[] = [];
    for (const r of rows) out.push(await present(q, await advance(q, r)));
    return out;
  });
}

/** Preference memory: what this person keeps ordering, most often first. */
export async function favourites(user: User) {
  return (await getDb()).query<{ dish_id: string; name: string; restaurant_id: string; restaurant: string; times: number; usual_quantity: number }>(
    `select i->>'dish_id' as dish_id, i->>'name' as name, r.id as restaurant_id, r.name as restaurant, count(*)::int as times,
            (mode() within group (order by (i->>'quantity')::int))::int as usual_quantity
     from orders o cross join lateral jsonb_array_elements(o.items) i join restaurants r on r.id=o.restaurant_id
     where o.user_id=$1 and o.status <> 'CANCELLED' group by 1,2,3,4 order by times desc, max(o.placed_at) desc limit 5`, [user.id]);
}

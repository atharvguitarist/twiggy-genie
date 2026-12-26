'use client';
export interface ToolCall { id: number; name: string; args: Record<string, any>; done?: boolean; ok?: boolean; result?: Record<string, any> }

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** One line a person can read. The raw call is a tap away. */
function describe({ name, args: a, result: r, done, ok }: ToolCall): string {
  const failed = done && !ok ? r?.error?.message ?? 'It did not work.' : '';
  switch (name) {
    case 'search_restaurants': {
      const what = [a.query ?? a.cuisine ?? 'dishes', a.max_price && `up to ₹${a.max_price}`, a.max_eta_minutes && `within ${a.max_eta_minutes} min`, a.min_spice >= 3 && 'spicy', a.max_spice <= 1 && 'mild', a.exclude_allergens?.length && `without ${a.exclude_allergens.join(', ').replaceAll('_', ' ')}`].filter(Boolean).join(', ');
      return done ? failed || `Searched for ${what}. Found ${plural(r?.count ?? 0, 'place')}.${r?.hidden_for_safety?.length ? ` Hid ${plural(r.hidden_for_safety.length, 'dish').replace('dishs', 'dishes')} to keep you safe.` : ''}` : `Searching for ${what}`;
    }
    case 'get_menu': return done ? failed || `Read the menu at ${r?.restaurant?.name}.` : 'Reading a menu';
    case 'add_to_cart': return done ? (ok ? (a.quantity === 0 ? 'Took a dish off your cart.' : 'Updated your cart.') : `Stopped: ${failed}`) : 'Updating your cart';
    case 'view_cart': return done ? failed || 'Checked your cart.' : 'Checking your cart';
    case 'preview_order': return done ? (ok ? `Prepared the bill: ₹${r?.total}.` : `Stopped: ${failed}`) : 'Preparing the bill';
    case 'place_order': return done ? (ok ? (r?.order_placed ? `Placed order ${r.order_id}.` : 'Held the order for a second yes.') : `Did not order: ${failed}`) : 'Placing the order';
    case 'track_order': return done ? failed || 'Checked your order.' : 'Checking your order';
    case 'cancel_order': return done ? (ok ? 'Cancelled the order.' : failed) : 'Cancelling';
    default: return name;
  }
}
export function Trace({ calls }: { calls: ToolCall[] }) {
  return (
    <ul className="trace">
      {calls.map((c) => (
        <li key={c.id} data-state={!c.done ? 'running' : c.ok ? 'ok' : 'stopped'}>
          <details>
            <summary>{describe(c)}</summary>
            <pre tabIndex={0}>{`${c.name}(${JSON.stringify(c.args, null, 1)})\n\n${c.result ? JSON.stringify(c.result, null, 1).slice(0, 3000) : ''}`}</pre>
          </details>
        </li>
      ))}
    </ul>
  );
}

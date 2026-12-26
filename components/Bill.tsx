'use client';
import type { CartView } from '@/lib/cart';
import type { OrderView } from '@/lib/orders';

export const STAGE_TEXT: Record<string, string> = { PLACED: 'Order placed', ACCEPTED: 'Restaurant accepted', PREPARING: 'Being cooked', OUT_FOR_DELIVERY: 'On the way', DELIVERED: 'Delivered', CANCELLED: 'Cancelled' };
const STAGES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
export const VegMark = ({ type }: { type: string }) => <span className={`mark ${type}`} role="img" aria-label={type === 'veg' ? 'Vegetarian' : type === 'egg' ? 'Contains egg' : 'Non-vegetarian'} />;

interface Props {
  cart: CartView | null; order: OrderView | null; busy: boolean; groupLink: string; awaitingYes: boolean;
  onQuantity: (dishId: string, quantity: number, addedBy: string) => void; onClear: () => void; onGroup: () => void; onSay: (text: string) => void; onCancel: (id: string) => void;
}
export function Bill({ cart, order, busy, groupLink, awaitingYes, onQuantity, onClear, onGroup, onSay, onCancel }: Props) {
  const live = order && order.status !== 'DELIVERED' && order.status !== 'CANCELLED';
  return (
    <div className="rail">
      {order && (
        <section className="bill order" aria-label="Your order">
          <header><h2>{STAGE_TEXT[order.status]}</h2><p>{order.restaurant}, order {order.order_id}</p></header>
          {order.status !== 'CANCELLED' && (
            <ol className="stages">{STAGES.map((s, i) => <li key={s} data-on={STAGES.indexOf(order.status) >= i} aria-current={order.status === s ? 'step' : undefined}>{STAGE_TEXT[s]}</li>)}</ol>
          )}
          {live && <p className="fine">Real time would be about {order.eta_minutes} minutes. The demo runs faster.</p>}
          {order.can_cancel && <button className="plain" onClick={() => onCancel(order.order_id)}>Cancel order</button>}
        </section>
      )}
      <section className="bill" aria-label="Your cart" aria-live="polite">
        <header><h2>{cart?.restaurant?.name ?? 'Your cart'}</h2>{!cart?.items.length && <p>Nothing here yet. Tell Genie what you want and it will appear here.</p>}</header>
        {!!cart?.items.length && (
          <>
            <ul className="lines">
              {cart.items.map((i) => (
                <li key={i.dish_id + (i.added_by ?? '')}>
                  <VegMark type={i.veg_type} />
                  <div><strong>{i.name}</strong>{i.added_by && <small>for {i.added_by}</small>}</div>
                  <span className="stepper">
                    <button aria-label={`One less ${i.name}`} disabled={busy} onClick={() => onQuantity(i.dish_id, i.quantity - 1, i.added_by ?? '')}>−</button>
                    <b>{i.quantity}</b>
                    <button aria-label={`One more ${i.name}`} disabled={busy} onClick={() => onQuantity(i.dish_id, i.quantity + 1, i.added_by ?? '')}>+</button>
                  </span>
                  <span className="amount">₹{i.line_total}</span>
                </li>
              ))}
            </ul>
            <dl className="totals"><dt>Total</dt><dd>₹{cart.total}</dd></dl>
            <p className="fine">Taxes and delivery included. About {cart.eta_minutes} minutes.{cart.max_total ? ` Your limit is ₹${cart.max_total}.` : ''}</p>
            {cart.warnings.map((w) => <p key={w} className="warn">{w}</p>)}
            <button className="primary" disabled={busy} onClick={() => onSay(awaitingYes ? 'Yes, place it' : 'Show me the final bill')}>{awaitingYes ? 'Yes, place it' : 'Review order'}</button>
          </>
        )}
        <div className="bill-actions">
          <button className="plain" onClick={onGroup}>{groupLink ? 'Copy friends’ link' : 'Order with friends'}</button>
          {!!cart?.items.length && <button className="plain" disabled={busy} onClick={onClear}>Empty cart</button>}
        </div>
        {groupLink && <p className="link">{groupLink}</p>}
      </section>
    </div>
  );
}

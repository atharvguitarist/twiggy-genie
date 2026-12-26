'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { VegMark } from './Bill';

interface GroupDish { dish_id: string; name: string; price: number; veg_type: string; spice_level: number; restaurant?: string }
interface Group { host: string; ordered: boolean; restaurant: { name: string } | null; items: { dish_id: string; name: string; quantity: number; line_total: number; added_by?: string; veg_type: string }[]; total: number; dishes: GroupDish[] }

export function GroupOrder({ code }: { code: string }) {
  const [group, setGroup] = useState<Group | null>(null);
  const [name, setName] = useState('');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(async () => { try { setGroup(await api(`/api/group/${code}?query=${encodeURIComponent(query)}`)); } catch (e) { setError((e as Error).message); } }, [code, query]);
  useEffect(() => { const first = setTimeout(load, 250); const t = setInterval(() => { if (!document.hidden) load(); }, 5000); return () => { clearTimeout(first); clearInterval(t); }; }, [load]);

  async function add(d: GroupDish, quantity: number) {
    setError('');
    try { await api(`/api/group/${code}`, { body: { name, dish_id: d.dish_id, quantity } }); await load(); } catch (e) { setError((e as Error).message); }
  }
  const mine = (id: string) => group?.items.find((i) => i.dish_id === id && i.added_by === name.trim())?.quantity ?? 0;

  if (!group) return <main className="group"><p className="brand">Twiggy Genie</p><p role="status">{error || 'Opening the group order'}</p></main>;
  return (
    <main className="group">
      <p className="brand">Twiggy Genie</p>
      <h1>{group.ordered ? `${group.host} has placed the order` : `Add your food to ${group.host}’s order`}</h1>
      {!group.ordered && (
        <>
          <p>{group.restaurant ? `Everyone is ordering from ${group.restaurant.name}.` : 'No restaurant yet. The first dish added decides it.'} {group.host} will confirm and place the order.</p>
          <div className="row">
            <label className="field"><span>Your name</span><input value={name} onChange={(e) => setName(e.target.value)} maxLength={30} autoComplete="given-name" /></label>
            <label className="field"><span>Find a dish</span><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
          </div>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="group-grid">
        {!group.ordered && (
          <ul className="dishes">
            {group.dishes.map((d) => {
              const n = mine(d.dish_id);
              return (
                <li key={d.dish_id}><VegMark type={d.veg_type} /><div><strong>{d.name}</strong><small>₹{d.price}{d.restaurant ? ` from ${d.restaurant}` : ''}</small></div>
                  {n ? <span className="stepper"><button aria-label={`One less ${d.name}`} onClick={() => add(d, n - 1)}>−</button><b>{n}</b><button aria-label={`One more ${d.name}`} onClick={() => add(d, n + 1)}>+</button></span>
                    : <button className="plain" disabled={!name.trim()} onClick={() => add(d, 1)}>Add</button>}
                </li>
              );
            })}
            {!group.dishes.length && <li>No dish matches. Try another word.</li>}
          </ul>
        )}
        <section className="bill" aria-label="Group cart"><header><h2>{group.restaurant?.name ?? 'Shared cart'}</h2>{!group.items.length && <p>Nothing added yet.</p>}</header>
          <ul className="lines">{group.items.map((i) => <li key={i.dish_id + (i.added_by ?? '')}><VegMark type={i.veg_type} /><div><strong>{i.quantity} × {i.name}</strong><small>for {i.added_by || group.host}</small></div><span className="amount">₹{i.line_total}</span></li>)}</ul>
          {!!group.items.length && <dl className="totals"><dt>Total</dt><dd>₹{group.total}</dd></dl>}
        </section>
      </div>
    </main>
  );
}

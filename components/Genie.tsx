'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from '@/lib/auth';
import type { CartView } from '@/lib/cart';
import type { OrderView } from '@/lib/orders';
import { api, readEvents } from './api';
import { Bill, STAGE_TEXT } from './Bill';
import { ConnectDialog, ProfileDialog } from './Dialogs';
import { ALLERGEN_LABELS, DIET_LABELS } from './ProfileFields';
import { Trace, type ToolCall } from './Trace';

interface Message { id: number; role: 'user' | 'genie' | 'status'; text: string; tools: ToolCall[]; note?: string }
interface Props { user: User; favourites: { dish_id: string; name: string; restaurant: string }[]; moment: string }

const IDEAS: Record<string, string[]> = {
  'late night': ['Something quick, I am hungry', 'A sweet under ₹150'],
  'breakfast time': ['Idli or dosa for breakfast', 'Healthy breakfast under ₹250'],
  lunchtime: ['A light lunch in 35 minutes', 'North Indian lunch under ₹350'],
  'evening snack time': ['Street food under ₹200', 'Kuch teekha snack mangwa do'],
  'dinner time': ['Dinner for two under ₹700', 'Something spicy in 40 minutes'],
};

function useVoice(onFinal: (text: string) => void, onInterim: (text: string) => void) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [problem, setProblem] = useState('');
  const recogniser = useRef<any>(null);
  useEffect(() => setSupported('SpeechRecognition' in window || 'webkitSpeechRecognition' in window), []);
  const toggle = () => {
    if (listening) return recogniser.current?.stop();
    const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    const r = new Recognition();
    recogniser.current = r;
    r.lang = 'en-IN'; r.interimResults = true;
    let final = '';
    r.onresult = (e: any) => { const all = [...e.results]; final = all.filter((x) => x.isFinal).map((x) => x[0].transcript).join(' '); onInterim(all.map((x) => x[0].transcript).join(' ')); };
    r.onerror = (e: any) => setProblem(e.error === 'not-allowed' ? 'Allow the microphone in your browser to speak to Genie.' : e.error === 'no-speech' ? 'I did not hear anything. Tap and try again.' : 'Voice did not work. You can type instead.');
    r.onend = () => { setListening(false); if (final.trim()) onFinal(final.trim()); };
    speechSynthesis.cancel(); setProblem(''); setListening(true); r.start();
  };
  return { supported, listening, toggle, problem };
}
function speak(text: string) {
  if (!('speechSynthesis' in window) || !text) return;
  const u = new SpeechSynthesisUtterance(text.replace(/₹\s?(\d+)/g, '$1 rupees').replace(/×/g, ''));
  u.lang = 'en-IN';
  speechSynthesis.cancel(); speechSynthesis.speak(u);
}

export function Genie({ user, favourites, moment }: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [cart, setCart] = useState<CartView | null>(null);
  const [order, setOrder] = useState<OrderView | null>(null);
  const [awaitingYes, setAwaitingYes] = useState(false);
  const [dialog, setDialog] = useState<'profile' | 'connect' | null>(null);
  const [aloud, setAloud] = useState(false);
  const [notice, setNotice] = useState('');
  const [billOpen, setBillOpen] = useState(false);
  const conversation = useRef<string | undefined>(undefined);
  const nextId = useRef(1);
  const end = useRef<HTMLDivElement>(null);
  const tracked = useRef<EventSource | null>(null);
  const busyRef = useRef(false);

  const refreshCart = useCallback(async () => { try { setCart(await api('/api/cart')); } catch { /* the next change will retry */ } }, []);

  const follow = useCallback((id: string) => {
    tracked.current?.close();
    const source = new EventSource(`/api/orders/${id}/events`);
    tracked.current = source;
    let last: string | null = null;
    source.onmessage = (e) => {
      const o: OrderView = JSON.parse(e.data);
      setOrder(o);
      if (last && last !== o.status) setMessages((m) => [...m, { id: nextId.current++, role: 'status', text: `${STAGE_TEXT[o.status]}. ${o.restaurant}, order ${o.order_id}.`, tools: [] }]);
      last = o.status;
      if (o.status === 'DELIVERED' || o.status === 'CANCELLED') source.close();
    };
  }, []);

  useEffect(() => {
    refreshCart();
    api<{ orders: OrderView[] }>('/api/orders').then(({ orders: [latest] }) => { if (latest && !['DELIVERED', 'CANCELLED'].includes(latest.status)) { setOrder(latest); follow(latest.order_id); } }).catch(() => {});
    return () => tracked.current?.close();
  }, [refreshCart, follow]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [messages]);
  // Friends change the cart from their own phones, so look for their changes while a link is open.
  useEffect(() => { if (!cart?.group_code) return; const t = setInterval(() => { if (!busyRef.current && !document.hidden) refreshCart(); }, 4000); return () => clearInterval(t); }, [cart?.group_code, refreshCart]);

  async function send(text: string, spoken = false) {
    const message = text.trim();
    if (!message || busyRef.current) return;
    busyRef.current = true; setBusy(true); setDraft(''); setAwaitingYes(false); setNotice('');
    const id = nextId.current++;
    setMessages((m) => [...m, { id: nextId.current++, role: 'user', text: message, tools: [] }, { id, role: 'genie', text: '', tools: [] }]);
    const edit = (fn: (m: Message) => Message) => setMessages((all) => all.map((m) => (m.id === id ? fn(m) : m)));
    let reply = '';
    try {
      const res = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message, conversation_id: conversation.current }) });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error?.message);
      await readEvents(res, (e) => {
        if (e.type === 'text') { reply += e.text; edit((m) => ({ ...m, text: reply })); }
        if (e.type === 'engine') { reply = ''; edit((m) => ({ ...m, text: '', note: e.note })); }
        if (e.type === 'tool_start') edit((m) => ({ ...m, tools: [...m.tools, { id: e.id, name: e.name, args: e.args }] }));
        if (e.type === 'tool_end') {
          edit((m) => ({ ...m, tools: m.tools.map((t) => (t.id === e.id ? { ...t, done: true, ok: e.ok, result: e.result } : t)) }));
          if (e.ok && ['add_to_cart', 'place_order'].includes(e.name)) refreshCart();
          if (e.ok && e.name === 'add_to_cart') setAwaitingYes(false);
          if (e.ok && e.name === 'preview_order') setAwaitingYes(true);
          if (e.ok && e.name === 'place_order') { setAwaitingYes(!e.result.order_placed); if (e.result.order_placed) follow(e.result.order_id); }
        }
        if (e.type === 'error') throw new Error(e.message);
        if (e.type === 'done') conversation.current = e.conversation_id;
      });
      if (spoken || aloud) speak(reply);
    } catch (e) {
      edit((m) => ({ ...m, text: `${m.text ? `${m.text} ` : ''}${(!(e instanceof TypeError) && (e as Error).message) || 'I could not reach the kitchen. Check your connection and send that again.'}` }));
      refreshCart();
    } finally { busyRef.current = false; setBusy(false); }
  }
  const voice = useVoice((t) => send(t, true), setDraft);

  /** Buttons on the bill call the same API as the agent, then the old preview no longer counts. */
  async function change(run: () => Promise<unknown>) {
    setNotice(''); setAwaitingYes(false);
    try { await run(); } catch (e) { setNotice((e as Error).message); }
    refreshCart();
  }
  const groupLink = cart?.group_code ? `${location.origin}/g/${cart.group_code}` : '';
  const ideas = [...(favourites.length ? ['My usual, please'] : []), ...(IDEAS[moment] ?? IDEAS['dinner time'])];

  return (
    <div className="app">
      <header className="top">
        <p className="brand">Twiggy Genie</p>
        <nav>
          <button className="plain" aria-pressed={aloud} onClick={() => { if (aloud) speechSynthesis.cancel(); setAloud(!aloud); }}>{aloud ? 'Stop reading aloud' : 'Read replies aloud'}</button>
          <button className="plain" onClick={() => setDialog('connect')}>Use in Claude</button>
          <button className="plain" onClick={() => setDialog('profile')}>{user.name}</button>
        </nav>
      </header>
      <main className="chat">
        <div className="scroll">
          {!messages.length && (
            <div className="hello">
              <h1>What do you feel like eating, {user.name}?</h1>
              <p>{DIET_LABELS[user.diet]}{user.allergens.length ? `, never ${user.allergens.map((a) => (ALLERGEN_LABELS[a] ?? a).toLowerCase()).join(' or ')}` : ''}. Delivering to {user.locality}, {user.city}.</p>
              <div className="ideas">{ideas.map((i) => <button key={i} onClick={() => send(i)}>{i}</button>)}</div>
            </div>
          )}
          <div role="log" aria-label="Conversation">
            {messages.map((m) => (
              <article key={m.id} className={`msg ${m.role}`}>
                {!!m.tools.length && <Trace calls={m.tools} />}
                {m.text ? <p>{m.text}</p> : m.role === 'genie' && busy && !m.tools.length && <p className="thinking">Thinking</p>}
                {m.note && <small>{m.note}</small>}
              </article>
            ))}
          </div>
          <div ref={end} />
        </div>
        {(notice || voice.problem) && <p className="error" role="alert">{notice || voice.problem}</p>}
        <form className="composer" onSubmit={(e) => { e.preventDefault(); send(draft); }}>
          <label className="sr" htmlFor="say">Message Genie</label>
          <input id="say" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={voice.listening ? 'Listening' : awaitingYes ? 'Yes, or tell me what to change' : 'Paneer something, not too spicy'} maxLength={1000} autoComplete="off" />
          {voice.supported && <button type="button" className="mic" data-on={voice.listening} aria-pressed={voice.listening} disabled={busy} onClick={voice.toggle}>{voice.listening ? 'Stop' : 'Speak'}</button>}
          <button className="primary" disabled={busy || !draft.trim()}>Send</button>
        </form>
      </main>
      <aside data-open={billOpen}>
        <button className="bill-toggle" aria-expanded={billOpen} onClick={() => setBillOpen(!billOpen)}>{billOpen ? 'Back to chat' : cart?.items.length ? `View cart, ₹${cart.total}` : order ? STAGE_TEXT[order.status] : 'View cart'}</button>
        <Bill cart={cart} order={order} busy={busy} groupLink={groupLink} awaitingYes={awaitingYes}
          onQuantity={(dish_id, quantity, added_by) => change(() => api('/api/cart/items', { body: { dish_id, quantity, mode: 'set', added_by } }))}
          onClear={() => change(() => api('/api/cart', { method: 'DELETE' }))}
          onGroup={() => change(async () => { const { code } = await api('/api/cart/group', { method: 'POST' }); await navigator.clipboard?.writeText(`${location.origin}/g/${code}`).catch(() => {}); })}
          onSay={(t) => { setBillOpen(false); send(t); }}
          onCancel={(id) => change(async () => setOrder(await api(`/api/orders/${id}/cancel`, { method: 'POST' })))} />
      </aside>
      {dialog === 'profile' && <ProfileDialog user={user} onClose={() => setDialog(null)} />}
      {dialog === 'connect' && <ConnectDialog onClose={() => setDialog(null)} />}
    </div>
  );
}

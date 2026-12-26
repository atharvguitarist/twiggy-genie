import type { User } from '../auth';
import type { GenieState, ToolSession } from './session';
import type { Reading } from './understand';

/**
 * Backup brain. No language model: a fixed plan over the same MCP tools. It keeps Genie useful when the
 * LLM is out of quota, and doubles as the baseline the evals compare the LLM against.
 */
interface Pick { dish_id: string; name: string; price: number; eta_minutes: number; spice_level: number; restaurant: string }
type Favourite = { dish_id: string; name: string; restaurant: string; usual_quantity: number };

const join = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} or ${xs.at(-1)}`);

export async function runRules(user: User, s: ToolSession, state: GenieState, r: Reading, message: string, favourites: Favourite[]): Promise<string> {
  const say = (en: string, hi: string) => (r.hinglish ? hi : en);

  const preview = async (lead: string): Promise<string> => {
    const p = await s.call('preview_order');
    if (!p.ok) return p.error!.message;
    const items = p.data.items.map((i: any) => `${i.quantity} × ${i.name}`).join(', ');
    const warn = p.data.extra_confirmation_reasons.length ? ` ${p.data.extra_confirmation_reasons.join(' ')}` : '';
    return say(
      `${lead}${items} from ${p.data.restaurant.name}. ₹${p.data.total}, about ${p.data.eta_minutes} minutes, to ${p.data.deliver_to}.${warn} Shall I place it?`,
      `${lead}${items}, ${p.data.restaurant.name} se. Total ₹${p.data.total}, lagbhag ${p.data.eta_minutes} minute, address ${p.data.deliver_to}.${warn} Order kar doon?`);
  };
  const add = async (pick: { dish_id: string }, quantity: number, lead = '') => {
    const a = await s.call('add_to_cart', { dish_id: pick.dish_id, quantity, mode: 'set' });
    if (a.error?.code === 'DIFFERENT_RESTAURANT') { state.asked = true; return `${a.error.message} Should I clear it first? You can also empty it from the cart panel.`; }
    return a.ok ? preview(lead) : a.error!.message;
  };

  if (r.vague || r.needsReferent) {
    state.asked = true;
    return r.needsReferent
      ? say('Your cart is empty, so I am not sure what to change. Which dish would you like?', 'Cart khaali hai. Kaunsi dish chahiye?')
      : say('Happy to. Are you after something spicy, something light, or a sweet?', 'Zaroor! Kuch teekha, halka, ya meetha?');
  }

  if (state.pending && r.affirmative) {
    const p = await s.call('place_order', { confirmation_id: state.pending.id });
    if (!p.ok) return `${p.error!.message}`;
    if (!p.data.order_placed) return `One more check before I order. ${p.data.reasons.join(' ')} Do you still want it?`;
    return say(`Order ${p.data.order_id} is placed with ${p.data.restaurant}. It should reach you in about ${p.data.eta_minutes} minutes.`,
      `Order ho gaya! ${p.data.order_id}, ${p.data.restaurant} se. Lagbhag ${p.data.eta_minutes} minute mein pahunchega.`);
  }
  if (state.offer && r.affirmative) return add(state.offer, state.offer.quantity);
  if (r.negative) {
    state.pending = undefined; state.offer = undefined;
    return say('Okay, nothing has been ordered. What should I change?', 'Theek hai, order nahi kiya. Kya badalna hai?');
  }

  if (r.wantsCancel) {
    const t = await s.call('track_order');
    if (!t.ok) return t.error!.message;
    const c = await s.call('cancel_order', { order_id: t.data.order_id });
    return c.ok ? `Order ${c.data.order_id} is cancelled.` : c.error!.message;
  }
  if (r.wantsTracking) {
    const t = await s.call('track_order');
    return t.ok ? `Order ${t.data.order_id} from ${t.data.restaurant} is ${t.data.status.toLowerCase().replaceAll('_', ' ')}.` : t.error!.message;
  }
  if (r.wantsUsual) {
    const f = favourites[0];
    return f ? add(f, f.usual_quantity, 'Your usual: ') : 'You have not ordered yet, so I do not know your usual. What would you like?';
  }

  const cart = (await s.call('view_cart')).data;
  const items: any[] = cart.items ?? [];

  const swap = message.toLowerCase().match(/\b(?:swap|replace|change)\s+(?:the\s+|my\s+)?(.+?)\s+(?:for|with|to)\s+(.+)/);
  const remove = message.toLowerCase().match(/\b(?:remove|hata ?do)\s+(?:the\s+)?(.+)/);
  const findItem = (phrase: string) => items.find((i) => phrase.split(/\s+/).some((w) => w.length > 2 && i.name.toLowerCase().includes(w.replace(/s$/, '')))) ?? (items.length === 1 ? items[0] : undefined);
  if (items.length && swap) {
    const old = findItem(swap[1]);
    if (!old) return `I could not find ${swap[1]} in your cart. Which dish should I swap?`;
    const menu = await s.call('get_menu', { restaurant_id: cart.restaurant.restaurant_id });
    const words = r.dishWords.filter((w) => !old.name.toLowerCase().includes(w));
    const choices = menu.data.dishes.filter((d: any) => d.allowed && d.dish_id !== old.dish_id
      && (!/less spicy|mild/.test(swap[2]) || d.spice_level < old.spice_level) && words.every((w) => d.name.toLowerCase().includes(w))
      && !(/less spicy|mild/.test(swap[2]) && !words.length && d.name.split(' (')[0] === old.name.split(' (')[0]))
      .sort((a: any, b: any) => Math.abs(a.price - old.unit_price) - Math.abs(b.price - old.unit_price));
    if (!choices.length) return `${cart.restaurant.name} has nothing that fits. Shall I look at other restaurants?`;
    await s.call('add_to_cart', { dish_id: old.dish_id, quantity: 0, mode: 'set' });
    const reply = await add(choices[0], old.quantity, `Swapped ${old.name}. Now `);
    return reply;
  }
  if (items.length && remove) {
    const old = findItem(remove[1]);
    if (!old) return `I could not find ${remove[1]} in your cart.`;
    const a = await s.call('add_to_cart', { dish_id: old.dish_id, quantity: 0, mode: 'set' });
    return a.data.items.length ? preview(`Removed ${old.name}. Now `) : `Removed ${old.name}. Your cart is empty.`;
  }
  if (items.length && /\?|\b(how long|how much|kitna|kitni|what'?s in|what is in)\b/i.test(message) && !r.dishWords.length)
    return preview('You have ');
  if (items.length && r.quantity && !r.dishWords.length && !r.cuisine) return add(items.at(-1), r.quantity);
  // Never add food nobody asked for: "show me the bill" gets the bill, "hello" gets a question.
  if (!r.namesFood) {
    if (items.length) return preview('');
    state.asked = true;
    return say('Tell me a dish, a cuisine or a mood, and I will find it. What are you in the mood for?', 'Dish, cuisine ya mood batao, main dhoondh deta hoon. Kya khaoge?');
  }

  /* Search, loosening only comfort filters. Diet, allergies and the spending limit never loosen. */
  const quantity = r.quantity ?? 1;
  const cap = state.maxTotal ? Math.floor(state.maxTotal / quantity) : undefined;
  const query = [r.restaurantName, ...r.dishWords.filter((w) => !r.restaurantName?.toLowerCase().includes(w))].filter(Boolean).join(' ');
  const base = { query: query || undefined, cuisine: r.dishWords.length || r.restaurantName ? undefined : r.cuisine, max_price: cap, limit: 5 };
  const clean = (o: object) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
  const search = (o: object) => s.call('search_restaurants', clean(o));
  const list = (o: Awaited<ReturnType<typeof search>>): Pick[] => (o.data.restaurants ?? []).flatMap((x: any) => x.matching_dishes.map((d: any) => ({ ...d, restaurant: x.name })));

  let found = await search({ ...base, max_eta_minutes: r.maxEta, min_spice: r.minSpice, max_spice: r.maxSpice });
  let lead = '';
  if (!found.data.count && r.maxEta) {
    found = await search({ ...base, min_spice: r.minSpice, max_spice: r.maxSpice, sort: 'eta' });
    if (found.data.count) lead = `Nothing fits within ${r.maxEta} minutes, so this is the quickest I found. `;
  }
  const picks = list(found);
  if (picks.length) return add(picks[0], quantity, lead);

  const blocked = found.data.hidden_for_safety?.[0];
  const other = list(await search({ cuisine: r.cuisine, max_price: cap, max_eta_minutes: r.maxEta }));
  const alternatives = other.length ? other : list(await search({ max_price: cap }));
  const why = blocked ? `I can't add that: ${blocked.reason}` : r.restaurantName ? `I could not find a restaurant called ${r.restaurantName} near you.` : `I could not find ${r.dishWords.length ? r.dishWords.join(' ') : r.cuisine ? `any ${r.cuisine} place` : 'a dish'} near you that fits.`;
  if (!alternatives.length) return `${why} Nothing else fits your limits right now. Want to change the budget?`;
  const [first, ...rest] = alternatives;
  state.offer = { dish_id: first.dish_id, name: first.name, quantity };
  return `${why} Would you like ${first.name} (₹${first.price}, ${first.restaurant}) instead?${rest.length ? ` There is also ${join([...new Set(rest.map((x) => x.name))].slice(0, 2))}.` : ''}`;
}

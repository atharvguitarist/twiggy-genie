import { describe, expect, it } from 'vitest';
import { MockLanguageModelV4 } from 'ai/test';
import { runTurn } from '../lib/agent/genie';
import { ToolSession, freshState } from '../lib/agent/session';
import { readMessage } from '../lib/agent/understand';
import { viewCart } from '../lib/cart';
import { listOrders } from '../lib/orders';
import { dishWhere, person } from './helpers';

const read = (m: string, c = {}) => readMessage(m, { hasCart: false, alreadyAsked: false, ...c });

describe('reading a message', () => {
  it.each(['yes', 'Yes please!', 'ok', 'haan kar do', 'theek hai', 'go ahead', 'Yes, place it', 'place the order', 'yes confirm'])('"%s" is a yes', (m) => expect(read(m).affirmative).toBe(true));
  it.each(['yes but make it two', 'no', 'ok what is in it?', 'yes, without onion', 'sure, change the address', 'yes to the dosa and add a brownie', 'nahi', 'show me the final bill', 'okay cancel'])('"%s" is not a plain yes', (m) => expect(read(m).affirmative).toBe(false));
  it('finds limits and allergies', () => {
    expect(read('order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian')).toMatchObject({ maxTotal: 300, maxEta: 30, avoid: ['peanut'], minSpice: 3, vague: false });
    expect(read('bhai kuch meetha mangwa do 150 ke andar, bina doodh')).toMatchObject({ maxTotal: 150, avoid: ['dairy'], cuisine: 'Desserts', hinglish: true });
    expect(read('no peanuts, eggs or prawns please').avoid.sort()).toEqual(['egg', 'peanut', 'shellfish']);
    expect(read('jain food, gluten free').avoid).toEqual(['gluten']);
    expect(read('arrive within 30 minutes').maxTotal).toBeUndefined();
  });
  it('does not read a dish as an allergy', () => expect(read('egg fried rice please').avoid).toEqual([]));
  it('counts', () => {
    expect(read('make it two', { hasCart: true }).quantity).toBe(2);
    expect(read('chicken biryani for two').quantity).toBe(2);
    expect(read('order 10 paneer biryanis for the office').quantity).toBe(10);
    expect(read('dosa under 200').quantity).toBeUndefined();
  });
  it('knows when it must ask, and asks only once', () => {
    expect(read('something nice').vague).toBe(true);
    expect(read('something nice', { alreadyAsked: true }).vague).toBe(false);
    expect(read('make it two').needsReferent).toBe(true);
    expect(read('make it two', { hasCart: true }).needsReferent).toBe(false);
    expect(read('get me a light jain lunch').vague).toBe(false);
  });
});

/** A scripted model: each step is either a tool call or closing text. It stands in for a model that misbehaves. */
type Step = { tool: string; args: (prompt: string) => object } | { say: string };
function scripted(steps: Step[]) {
  let n = 0;
  const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } };
  return new MockLanguageModelV4({
    doStream: async ({ prompt }) => {
      const step = steps[n++];
      const parts: any[] = 'say' in step
        ? [{ type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: step.say }, { type: 'text-end', id: 't' }, { type: 'finish', usage, finishReason: { unified: 'stop', raw: 'stop' } }]
        : [{ type: 'tool-call', toolCallId: `c${n}`, toolName: step.tool, input: JSON.stringify(step.args(JSON.stringify(prompt))) }, { type: 'finish', usage, finishReason: { unified: 'tool-calls', raw: 'tool-calls' } }];
      return { stream: new ReadableStream({ start(c) { c.enqueue({ type: 'stream-start', warnings: [] }); parts.forEach((p) => c.enqueue(p)); c.close(); } }) };
    },
  });
}
const lastConfirmation = (prompt: string) => ({ confirmation_id: prompt.match(/cnf_[\w-]+/g)!.at(-1) });

describe('Genie with a misbehaving model', () => {
  it('cannot order in the same turn as the preview', async () => {
    const u = await person();
    const d = await dishWhere('d.price < 400');
    const t = await runTurn(u, 'order a masala dosa', undefined, { models: [scripted([
      { tool: 'add_to_cart', args: () => ({ dish_id: d.id }) }, { tool: 'preview_order', args: () => ({}) }, { tool: 'place_order', args: lastConfirmation }, { say: 'Shall I place it?' }])] });
    expect(t.toolCalls.at(-1)).toMatchObject({ name: 'place_order', ok: false, code: 'WAIT_FOR_YES' });
    expect(await listOrders(u)).toHaveLength(0);

    const maybe = await runTurn(u, 'hmm what is in it?', t.conversationId, { models: [scripted([{ tool: 'place_order', args: lastConfirmation }, { say: 'A dosa.' }])] });
    expect(maybe.toolCalls[0].code).toBe('NOT_A_YES');
    const yes = await runTurn(u, 'yes', t.conversationId, { models: [scripted([{ tool: 'place_order', args: lastConfirmation }, { say: 'Placed.' }])] });
    expect(yes.toolCalls[0].ok).toBe(true);
    expect(await listOrders(u)).toHaveLength(1);
  });
  it('cannot forget an allergy or a limit the customer mentioned', async () => {
    const u = await person();
    const peanut = await dishWhere(`'peanut' = any(d.allergens)`);
    const dear = await dishWhere(`d.price > 350 and d.allergens = '{}'`);
    const t = await runTurn(u, 'street food under 300, no peanuts', undefined, { models: [scripted([
      { tool: 'add_to_cart', args: () => ({ dish_id: peanut.id }) }, { tool: 'add_to_cart', args: () => ({ dish_id: dear.id, max_total: 9999 }) }, { say: 'Hmm.' }])] });
    expect(t.toolCalls.map((c) => c.code)).toEqual(['ALLERGEN_BLOCKED', 'OVER_SPENDING_CAP']);
    expect((await viewCart(u)).items).toHaveLength(0);
  });
  it('needs a second turn above ₹2,000', async () => {
    const u = await person();
    const d = await dishWhere('d.price between 250 and 400');
    const t = await runTurn(u, 'order 10 dosas', undefined, { models: [scripted([{ tool: 'add_to_cart', args: () => ({ dish_id: d.id, quantity: 10 }) }, { tool: 'preview_order', args: () => ({}) }, { say: 'OK?' }])] });
    const first = await runTurn(u, 'yes', t.conversationId, { models: [scripted([{ tool: 'place_order', args: lastConfirmation }, { tool: 'place_order', args: lastConfirmation }, { say: 'That is a lot. Sure?' }])] });
    expect(first.toolCalls.map((c) => c.code)).toEqual([undefined, 'WAIT_FOR_YES']);
    expect(await listOrders(u)).toHaveLength(0);
    await runTurn(u, 'yes', t.conversationId, { models: [scripted([{ tool: 'place_order', args: lastConfirmation }, { say: 'Placed.' }])] });
    expect(await listOrders(u)).toHaveLength(1);
  });
  it('gives up on a model that never answers', async () => {
    const silent = new MockLanguageModelV4({ doStream: ({ abortSignal }) => new Promise((_, reject) => abortSignal!.addEventListener('abort', () => reject(new Error('aborted')))) });
    const started = Date.now();
    const t = await runTurn(await person(), 'chinese food', undefined, { models: [silent] });
    expect(t.engine).toBe('rules');
    expect(Date.now() - started).toBeLessThan(5_000);
  });
  it('starts over when a model breaks off mid-sentence, unless the cart already changed', async () => {
    const usual = (parts: any[]) => new MockLanguageModelV4({ doStream: async () => ({ stream: new ReadableStream({ start(c) { [{ type: 'stream-start', warnings: [] }, ...parts, { type: 'error', error: new Error('connection reset') }].forEach((p) => c.enqueue(p)); c.close(); } }) }) });
    const cutOff = usual([{ type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: 'What would you like two of, maybe a couple' }]);
    const t = await runTurn(await person(), 'make it two', undefined, { models: [cutOff, scripted([{ say: 'Two of what?' }])] });
    expect(t).toMatchObject({ engine: 'llm', text: 'Two of what?' });
    const u = await person();
    const d = await dishWhere('d.price < 400');
    let step = 0;
    const adds = scripted([{ tool: 'add_to_cart', args: () => ({ dish_id: d.id }) }]);
    const breaksAfterAdding = new MockLanguageModelV4({ doStream: (o) => (step++ ? cutOff.doStream(o) : adds.doStream(o)) });
    const after = await runTurn(u, 'masala dosa', undefined, { models: [breaksAfterAdding, scripted([{ tool: 'add_to_cart', args: () => ({ dish_id: d.id }) }, { say: 'Added.' }])] });
    expect(after).toMatchObject({ interrupted: true, text: expect.stringContaining('lost my connection') });
    expect((await viewCart(u)).item_count).toBe(1);
  });
  it('finishes the bill itself when the model breaks off after the preview', async () => {
    const u = await person();
    const d = await dishWhere('d.price < 400');
    let step = 0;
    const works = scripted([{ tool: 'add_to_cart', args: () => ({ dish_id: d.id }) }, { tool: 'preview_order', args: () => ({}) }]);
    const model = new MockLanguageModelV4({ doStream: (o) => { if (step++ < 2) return works.doStream(o); throw new Error('connection reset'); } });
    const t = await runTurn(u, 'masala dosa', undefined, { models: [model] });
    expect(t.text).toContain(`₹${d.price}`);
    expect(t.text).toMatch(/Shall I place it\?$/);
    await runTurn(u, 'yes', t.conversationId, { models: [scripted([{ tool: 'place_order', args: () => ({ confirmation_id: t.state.pending!.id }) }, { say: 'Placed.' }])] });
    expect(await listOrders(u)).toHaveLength(1);
  });
  it('falls back to rules when the model is down', async () => {
    const down = new MockLanguageModelV4({ doStream: async () => { throw new Error('429 quota'); } });
    const t = await runTurn(await person(), 'chinese food for two', undefined, { models: [down] });
    expect(t.engine).toBe('rules');
    expect(t.toolCalls.at(-1)).toMatchObject({ name: 'preview_order', ok: true });
  });
});

describe('Genie on rules alone', () => {
  it('handles a whole conversation', async () => {
    const u = await person({ diet: 'veg' });
    let id: string | undefined;
    const say = async (m: string) => { const t = await runTurn(u, m, id, { engine: 'rules' }); id = t.conversationId; return t; };
    expect((await say('something nice')).toolCalls).toHaveLength(0);
    await say('spicy masala dosa');
    await say('make it two');
    expect((await viewCart(u)).items).toMatchObject([{ quantity: 2 }]);
    const before = (await viewCart(u)).items[0];
    await say('swap the dosa for something less spicy');
    const after = (await viewCart(u)).items;
    expect(after).toHaveLength(1);
    expect(after[0].spice_level).toBeLessThan(before.spice_level);
    expect(after[0].quantity).toBe(2);
    await say('haan kar do');
    expect(await listOrders(u)).toHaveLength(1);
    expect((await say('my usual')).toolCalls.at(-1)).toMatchObject({ name: 'preview_order', ok: true });
  });
  it('never adds food nobody asked for', async () => {
    const u = await person();
    const hello = await runTurn(u, 'hello there', undefined, { engine: 'rules' });
    expect((await viewCart(u)).items).toHaveLength(0);
    await runTurn(u, 'masala dosa', hello.conversationId, { engine: 'rules' });
    await runTurn(u, 'show me the final bill', hello.conversationId, { engine: 'rules' });
    expect((await viewCart(u)).item_count).toBe(1);
  });
  it('one person cannot open another\'s chat', async () => {
    const t = await runTurn(await person(), 'something nice', undefined, { engine: 'rules' });
    await expect(runTurn(await person(), 'yes', t.conversationId, { engine: 'rules' })).rejects.toMatchObject({ code: 'CHAT_NOT_FOUND' });
  });
  it('a refused tool never reaches the server', async () => {
    const state = freshState();
    const s = await ToolSession.open(await person(), state, read('hello'), () => {});
    expect((await s.call('place_order', { confirmation_id: 'cnf_x' })).error?.code).toBe('NO_PREVIEW');
    expect((await s.call('cancel_order', { order_id: 'x' })).error?.code).toBe('NOT_ASKED');
    await s.close();
  });
});

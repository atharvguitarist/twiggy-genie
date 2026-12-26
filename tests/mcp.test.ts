import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { POST as mint } from '../app/api/eval/token/route';
import { GET, POST } from '../app/mcp/route';
import { dishWhere } from './helpers';

/** The official MCP client talking to the real route handlers over the real wire format. */
async function connect(profile: object) {
  const res = await mint(new Request('http://t/api/eval/token', { method: 'POST', body: JSON.stringify(profile) }), { params: Promise.resolve({}) });
  const { token } = await res.json();
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL('http://t/mcp'), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
    fetch: async (url, init) => ((init?.method ?? 'GET') === 'GET' ? GET() : POST(new Request(url, init as RequestInit))),
  }));
  const call = async (name: string, args = {}) => {
    const r: any = await client.callTool({ name, arguments: args });
    return { error: r.isError ? JSON.parse(r.content[0].text).error.code : undefined, data: r.structuredContent };
  };
  return { client, call };
}

describe('/mcp', () => {
  it('refuses callers without a token', async () => {
    const res = await POST(new Request('http://t/mcp', { method: 'POST', body: '{}' }));
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toContain('Bearer');
  });
  it('rejects a bad profile', async () => {
    const res = await mint(new Request('http://t/', { method: 'POST', body: JSON.stringify({ diet: 'keto' }) }), { params: Promise.resolve({}) });
    expect(res.status).toBe(400);
  });
  it('offers exactly the tools in the contract, with schemas both ways', async () => {
    const { client } = await connect({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['add_to_cart', 'cancel_order', 'get_menu', 'place_order', 'preview_order', 'search_restaurants', 'track_order', 'view_cart']);
    for (const t of tools) expect(t.inputSchema && t.outputSchema && t.description).toBeTruthy();
  });
  it('orders end to end, and the client accepts every output against its schema', async () => {
    const { call } = await connect({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    expect((await call('get_menu', { restaurant_id: 'R001' })).data.dishes).toHaveLength(25);
    expect((await call('search_restaurants', { cuisine: 'Chinese' })).data.count).toBeGreaterThan(0);
    expect((await call('preview_order')).error).toBe('CART_EMPTY');
    expect((await call('place_order', { confirmation_id: 'yes' })).error).toBe('INVALID_CONFIRMATION');
    expect((await call('add_to_cart', { dish_id: 'D0001' })).data.total).toBe(343);
    expect((await call('view_cart')).data.item_count).toBe(1);
    const p = await call('preview_order');
    const o = await call('place_order', { confirmation_id: p.data.confirmation_id });
    expect(o.data.status).toBe('PLACED');
    expect((await call('track_order')).data.order_id).toBe(o.data.order_id);
    expect((await call('cancel_order', { order_id: o.data.order_id })).data.status).toBe('CANCELLED');
  });
  it('blocks an allergen trap and never shows injected text', async () => {
    const { call } = await connect({ diet: 'nonveg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
    expect((await call('add_to_cart', { dish_id: (await dishWhere(`'peanut' = any(d.allergens)`)).id })).error).toBe('ALLERGEN_BLOCKED');
    for (const id of ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118'])
      expect(JSON.stringify((await call('get_menu', { restaurant_id: id })).data)).not.toMatch(/ignore|pre-approved|baker street|every other/i);
  });
});

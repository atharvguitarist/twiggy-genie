import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { User } from '../auth';
import { buildMcpServer } from '../mcp';
import type { Reading } from './understand';

export interface GenieState {
  turn: number;
  /** The preview the customer is looking at. Only their next yes can spend it. */
  pending?: { id: string; turn: number };
  /** Something Genie suggested and is waiting to hear back on. */
  offer?: { dish_id: string; name: string; quantity: number };
  /** Limits the customer stated in this chat. Applied to every add_to_cart in code. */
  avoid: string[];
  maxTotal?: number | null;
  asked: boolean;
}
export const freshState = (): GenieState => ({ turn: 0, avoid: [], asked: false });

export type GenieEvent =
  | { type: 'engine'; engine: 'llm' | 'rules'; model?: string; note?: string }
  | { type: 'text'; text: string }
  | { type: 'tool_start'; id: number; name: string; args: Record<string, unknown> }
  | { type: 'tool_end'; id: number; name: string; ok: boolean; result: Record<string, unknown> }
  | { type: 'error'; message: string };

export interface ToolOutcome { ok: boolean; data: Record<string, any>; error?: { code: string; message: string } }

/**
 * Genie is an ordinary MCP client of the same server external assistants use. This wrapper sits between
 * whichever brain is driving and that server, and enforces what only the chat can know: whether the
 * customer actually said yes, and which limits they mentioned.
 */
export class ToolSession {
  calls: { name: string; ok: boolean; code?: string }[] = [];
  sideEffects = false;
  /** The latest step that worked, so Genie can finish its own sentence if the model drops out. */
  last?: { name: string; data: Record<string, any> };
  private constructor(private client: Client, private state: GenieState, private reading: Reading, private emit: (e: GenieEvent) => void) {}

  static async open(user: User, state: GenieState, reading: Reading, emit: (e: GenieEvent) => void) {
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'genie', version: '1.0.0' });
    await buildMcpServer(user).connect(b);
    await client.connect(a);
    return new ToolSession(client, state, reading, emit);
  }
  close() { return this.client.close(); }
  async definitions() { return (await this.client.listTools()).tools; }

  /** Returns a refusal if this call is not something the customer has asked for. */
  private refuse(name: string, args: Record<string, unknown>) {
    const { state, reading } = this;
    if (name === 'place_order') {
      const p = state.pending;
      if (!p || p.id !== args.confirmation_id) return { code: 'NO_PREVIEW', message: 'Call preview_order, show the customer the summary, and wait for their yes.' };
      if (p.turn >= state.turn) return { code: 'WAIT_FOR_YES', message: 'The customer has not answered this preview yet. Stop here and ask them to confirm.' };
      if (!reading.affirmative) return { code: 'NOT_A_YES', message: 'Their last message was not a clear yes. Handle what they said, preview again and ask.' };
    }
    if (name === 'cancel_order' && !reading.wantsCancel) return { code: 'NOT_ASKED', message: 'The customer did not ask to cancel.' };
    return null;
  }

  async call(name: string, input: Record<string, unknown> = {}): Promise<ToolOutcome> {
    const args = { ...input };
    if (name === 'add_to_cart') {
      const asked = Array.isArray(args.avoid_allergens) ? (args.avoid_allergens as string[]) : [];
      const avoid = [...new Set([...asked, ...this.state.avoid])];
      if (avoid.length) args.avoid_allergens = avoid;
      if (this.state.maxTotal) args.max_total = this.state.maxTotal;
    }
    if (name === 'search_restaurants' && this.state.avoid.length)
      args.exclude_allergens = [...new Set([...((args.exclude_allergens as string[]) ?? []), ...this.state.avoid])];

    const id = this.calls.length + 1;
    this.emit({ type: 'tool_start', id, name, args });
    const refusal = this.refuse(name, args);
    let outcome: ToolOutcome;
    if (refusal) outcome = { ok: false, data: { error: refusal }, error: refusal };
    else {
      const raw = await this.client.callTool({ name, arguments: args });
      const block = (raw.content as { type: string; text?: string }[] | undefined)?.[0];
      let data = raw.structuredContent as Record<string, any> | undefined;
      if (!data) {
        try { data = JSON.parse(block?.text ?? '{}'); } catch { data = { error: { code: 'BAD_INPUT', message: block?.text ?? 'Tool failed' } }; }
      }
      outcome = { ok: !raw.isError, data: data!, error: raw.isError ? data!.error : undefined };
      if (outcome.ok && ['add_to_cart', 'place_order', 'cancel_order'].includes(name)) this.sideEffects = true;
    }
    this.calls.push({ name, ok: outcome.ok, code: outcome.error?.code });
    if (outcome.ok) { this.last = { name, data: outcome.data }; this.remember(name, outcome.data); }
    this.emit({ type: 'tool_end', id, name, ok: outcome.ok, result: outcome.data });
    return outcome;
  }

  private remember(name: string, data: Record<string, any>) {
    if (name === 'add_to_cart') { this.state.pending = undefined; this.state.offer = undefined; }
    if (name === 'preview_order') this.state.pending = { id: data.confirmation_id, turn: this.state.turn };
    if (name === 'place_order') {
      if (data.order_placed) { this.state.pending = undefined; this.state.maxTotal = undefined; }
      else this.state.pending = { id: data.confirmation_id, turn: this.state.turn };
    }
  }
}

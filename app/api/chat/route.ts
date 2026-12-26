import { runTurn } from '@/lib/agent/genie';
import type { GenieEvent } from '@/lib/agent/session';
import { DomainError } from '@/lib/errors';
import { authed, body } from '@/lib/http';
import { limit } from '@/lib/rate';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/** One chat turn, streamed as server-sent events: engine, tool_start, tool_end, text, then done or error. */
export const POST = authed(async (user, req) => {
  await limit(`chat:${user.id}`, 20, 60);
  const { message, conversation_id } = await body(req);
  if (typeof message !== 'string') throw new DomainError('EMPTY_MESSAGE', 'Say what you would like to eat.');
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (e: GenieEvent | { type: 'done'; conversation_id: string }) => { try { controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`)); } catch { /* the browser left; finish the turn anyway */ } };
      // Browsers and proxies drop a stream that stays silent, and a model may think for a while.
      const pulse = setInterval(() => { try { controller.enqueue(encoder.encode(': still here\n\n')); } catch { clearInterval(pulse); } }, 4000);
      try {
        const turn = await runTurn(user, message, conversation_id || undefined, { emit: send });
        send({ type: 'done', conversation_id: turn.conversationId });
      } catch (e) {
        if (!(e instanceof DomainError)) console.error(e);
        send({ type: 'error', message: e instanceof DomainError ? e.message : 'Something went wrong. Your cart is safe; try again.' });
      }
      clearInterval(pulse);
      try { controller.close(); } catch { /* already closed */ }
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform' } });
});

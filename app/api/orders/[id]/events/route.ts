import { authed } from '@/lib/http';
import { trackOrder } from '@/lib/orders';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** Live tracking. Pushes a message whenever the order moves; EventSource reconnects if the platform cuts it off. */
export const GET = authed(async (user, req, { id }) => {
  const first = await trackOrder(user, id);
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (data: object) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
      const stopAt = Date.now() + 280_000;
      let order = first;
      send(order);
      try {
        while (!req.signal.aborted && Date.now() < stopAt && order.status !== 'DELIVERED' && order.status !== 'CANCELLED') {
          await new Promise((r) => setTimeout(r, 3000));
          const next = await trackOrder(user, id);
          if (next.status !== order.status) send(next);
          else controller.enqueue(encoder.encode(': still here\n\n'));
          order = next;
        }
      } catch (e) { if (!req.signal.aborted) console.error('order stream', e); }
      try { controller.close(); } catch { /* the browser already left */ }
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform' } });
});

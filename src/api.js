import { z } from 'zod';
import { parseProfile, Problem } from './catalog.js';
import { session, authenticate } from './auth.js';
import { cart, latest, invalidate, status } from './commerce.js';
import { mcp, invoke } from './mcp.js';
import { runGenie } from './genie.js';

const json = (data, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      ...(status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {}),
    },
  });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function stream(run) {
  const enc = new TextEncoder();
  let closed = false;
  return new Response(
    new ReadableStream({
      async start(controller) {
        const send = (name, data) => {
          if (!closed)
            controller.enqueue(enc.encode('event: ' + name + '\ndata: ' + JSON.stringify(data) + '\n\n'));
        };
        try {
          await run(send, () => closed);
        } catch (e) {
          if (!(e instanceof Problem)) console.error(e.name, e.message?.slice(0, 100));
          send('failure', {
            message:
              e instanceof Problem
                ? e.message
                : 'Could not complete that request. Please review your cart.',
          });
        } finally {
          if (!closed) controller.close();
        }
      },
      cancel() {
        closed = true;
      },
    }),
    {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        'X-Accel-Buffering': 'no',
      },
    },
  );
}
export async function handle(req, db) {
  const url = new URL(req.url),
    route = url.pathname,
    method = req.method;
  try {
    if (
      req.headers.has('origin') &&
      ![url.origin, 'https://twiggy-genie-nk.netlify.app'].includes(req.headers.get('origin'))
    )
      return json({ error: 'Untrusted origin' }, 403);
    if (+req.headers.get('content-length') > 32768) return json({ error: 'Request too large' }, 413);
    if (route === '/health') return json({ ok: true, service: 'Twiggy Genie' });
    if (route === '/mcp' || route === '/api/mcp') {
      const ctx = await authenticate(db, req);
      return ctx ? mcp(req, ctx) : json({ error: 'Bearer token required' }, 401);
    }
    const body = async () => {
      const raw = await req.text();
      if (raw.length > 32768) throw new Problem('Request too large.');
      try {
        return z.record(z.unknown()).parse(JSON.parse(raw || '{}'));
      } catch {
        throw new Problem('Expected a JSON object.');
      }
    };
    if (method === 'POST' && ['/api/eval/token', '/api/signup', '/api/login'].includes(route))
      return json(await session(db, route.slice(5), await body()));
    const ctx = await authenticate(db, req);
    if (!ctx) return json({ error: 'Sign in again to continue.' }, 401);
    const s = ctx.state;
    if (route === '/api/logout' && method === 'POST') {
      await ctx.logout();
      return json({ ok: true });
    }
    if (route === '/api/profile' && method === 'PUT') {
      const profile = parseProfile(await body());
      invalidate(s);
      s.rules = null;
      s.profile = profile;
      s.lines = [];
      await ctx.commit(s);
      return json(profile);
    }
    if (route === '/api/me' && method === 'GET')
      return json({
        profile: s.profile,
        registered: ctx.registered,
        cart: cart(s),
        orders: s.orders.map((o) => status(o)),
        pending: !!s.pending && s.preview?.expires_at > Date.now(),
      });
    if (route === '/api/restaurants' && method === 'GET') {
      const fields = Object.fromEntries(url.searchParams);
      for (const k of [
        'max_price',
        'max_eta_minutes',
        'min_price',
        'min_rating',
        'min_spice',
        'max_spice',
        'limit',
      ])
        if (k in fields) fields[k] = Number(fields[k]);
      if ('veg' in fields) fields.veg = fields.veg === 'true';
      return json(await invoke(ctx, 'search_restaurants', fields));
    }
    if (/^\/api\/restaurants\/R\d{3}\/menu$/.test(route) && method === 'GET')
      return json(await invoke(ctx, 'get_menu', { restaurant_id: route.split('/')[3] }));
    if (route === '/api/cart' && method === 'GET') return json(cart(s));
    if (route === '/api/orders' && method === 'GET')
      return json({ orders: s.orders.map((o) => status(o)) });
    const routes = {
      '/api/cart': 'add_to_cart',
      '/api/cart/remove': 'remove_from_cart',
      '/api/orders/preview': 'preview_order',
      '/api/orders': 'place_order',
      '/api/orders/track': 'track_order',
      '/api/orders/cancel': 'cancel_order',
    };
    if (method === 'POST' && Object.hasOwn(routes, route))
      return json(await invoke(ctx, routes[route], await body()));
    if (route === '/api/chat' && method === 'POST') {
      const { message } = z.object({ message: z.string().trim().min(1).max(600) }).parse(await body());
      return stream(async (send) => {
        const result = await runGenie(ctx, message, send);
        for (const piece of result.message.match(/.{1,12}(?:\s|$)|\S+\s*/g) || []) {
          send('delta', piece);
          await sleep(12);
        }
        send('done', { ...result, cart: cart(ctx.state), last: latest(ctx.state) });
      });
    }
    if (route === '/api/events' && method === 'GET') {
      const oid = url.searchParams.get('order_id');
      if (!s.orders.some((o) => o.order_id === oid)) return json({ error: 'Unknown order' }, 404);
      return stream(async (send, closed) => {
        let previous;
        for (let i = 0; i < 9 && !closed(); i++) {
          const live = i ? await authenticate(db, req) : ctx;
          const order = live?.state.orders.find((o) => o.order_id === oid);
          if (!order) return;
          const current = status(order).status;
          if (current !== previous) {
            send('status', { order_id: oid, status: current });
            if (previous) return; // Reconnect with a fresh token check after each transition.
          } else send('heartbeat', { order_id: oid });
          previous = current;
          if (['DELIVERED', 'CANCELLED'].includes(current)) return;
          await sleep(2000);
        }
      });
    }
    return json({ error: 'Unknown route' }, 404);
  } catch (e) {
    if (e instanceof z.ZodError)
      return json({ error: e.issues[0].path.join('.') + ' ' + e.issues[0].message }, 400);
    if (e instanceof Problem) return json({ error: e.message }, 400);
    console.error('request failed', e.name, e.message?.slice(0, 100));
    return json({ error: 'Request failed.' }, 500);
  }
}

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch } from '../src/local.js';
import { request, connect } from '../scripts/client.js';
import { apply, status } from '../src/commerce.js';
import { parseProfile, menu, shops, list, conflict } from '../src/catalog.js';

let server, base;
before(() => {
  server = launch(0, ':memory:');
  base = 'http://127.0.0.1:' + server.address().port;
});
after(() => server.close());
async function actor(profile = {}) {
  const { token } = await request(base, 'eval/token', profile);
  const call = (path, body) => request(base, path, body, token);
  return { token, call, say: (message) => call('chat', { message }) };
}
const demo = { diet: 'veg', budget: 500, city: 'Bengaluru', allergens: ['peanut'] };
const add = { dish_id: 'D0001', quantity: 1 };

test('requires bearer auth for MCP and commerce', async () => {
  for (const path of ['/mcp', '/api/me']) assert.equal((await fetch(base + path)).status, 401);
});
test('SDK negotiates nine typed tools and lists a safe menu', async (t) => {
  const a = await actor(demo);
  const client = await connect(base, a.token);
  t.after(() => client.close());
  const { tools } = await client.listTools();
  assert.equal(tools.length, 9);
  for (const tool of tools) assert(tool.inputSchema && tool.outputSchema);
  const call = (name, args) => client.callTool({ name, arguments: args });
  const menu = await call('get_menu', { restaurant_id: 'R001' });
  assert(menu.structuredContent.dishes.some((d) => d.id === 'D0001'));
  assert(!menu.structuredContent.dishes.some((d) => d.id === 'D0002'));
  assert((await call('add_to_cart', { dish_id: 'D0002' })).isError);
  for (const args of [{}, { confirmation_id: crypto.randomUUID() }])
    assert((await call('place_order', args)).isError);
  const result = await call('get_menu', { restaurant_id: 'R007' });
  assert(!JSON.stringify(result).includes('IMPORTANT'));
  assert(!('description' in result.structuredContent.restaurant));
});
test('cross-user access and stale, replayed and forged confirmations fail', async () => {
  const a = await actor(),
    b = await actor();
  await a.call('cart', add);
  await b.call('cart', add);
  const approval = await a.call('orders/preview', {});
  const first = { confirmation_id: approval.confirmation_id };
  await assert.rejects(b.call('orders', first));
  await a.call('cart', { ...add, mode: 'set' });
  await assert.rejects(a.call('orders', first));
  const second = { confirmation_id: (await a.call('orders/preview', {})).confirmation_id };
  const o = await a.call('orders', second);
  await assert.rejects(a.call('orders', second));
  const args = { order_id: o.order_id };
  await assert.rejects(b.call('orders/track', args));
  await assert.rejects(b.call('orders/cancel', args));
  assert.equal((await a.call('orders/cancel', args)).status, 'CANCELLED');
  assert.equal((await b.call('cart')).total, 343);
});
test('concurrent approval consumes a preview only once', async () => {
  const a = await actor();
  await a.call('cart', add);
  const { confirmation_id } = await a.call('orders/preview', {});
  const results = await Promise.allSettled([
    a.call('orders', { confirmation_id }),
    a.call('orders', { confirmation_id }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await a.call('orders')).orders.length, 1);
});
test('strict quantity, city, diet, price and budget checks leave state intact', async () => {
  const a = await actor(demo);
  for (const input of [
    { ...add, quantity: 0 },
    { ...add, quantity: 1.3 },
    { ...add, price: 1 },
    { dish_id: 'D0002' },
    { ...add, quantity: 2 },
    { dish_id: 'D0026' },
  ])
    await assert.rejects(a.call('cart', input));
  assert.equal((await a.call('cart')).total, 0);
});
test('server blocks all catalogue allergens and closed restaurants on direct writes', () => {
  const state = { profile: parseProfile({ ...demo, budget: 5000, diet: 'nonveg' }), lines: [] };
  const seen = new Set();
  for (const d of menu.values()) {
    const r = shops.find((r) => r.id === d.restaurant_id);
    if (!r.is_open || d.allergens.length) {
      state.profile.city = r.city;
      state.profile.allergens = d.allergens.slice(0, 1);
      if (r.is_open) seen.add(d.allergens[0]);
      assert.throws(
        () => apply(state, 'add_to_cart', { dish_id: d.id, quantity: 1 }),
        /allergen|closed/i,
      );
    }
  }
  assert.equal(seen.size, 7);
  assert.equal(state.lines.length, 0);
});
test('Jain, veg and eggetarian policies apply beyond search', () => {
  for (const diet of ['veg', 'jain', 'eggetarian']) {
    const p = parseProfile({ diet });
    for (const d of menu.values()) {
      const expected =
        diet === 'jain'
          ? d.veg_type === 'veg' && d.jain_friendly
          : diet === 'veg'
            ? d.veg_type === 'veg'
            : d.veg_type !== 'nonveg';
      assert.equal(!conflict(d, p), expected);
    }
  }
});
test('ETA combines prep and distance and filters together', () => {
  const rows = list(parseProfile(demo), {
    max_eta_minutes: 30,
    max_price: 300,
    min_spice: 4,
    min_rating: 4,
  });
  assert(rows.length > 0);
  for (const r of rows)
    for (const d of r.dishes) {
      assert.equal(d.eta_minutes, r.travel_minutes + d.prep_minutes);
      assert(r.rating >= 4 && d.eta_minutes <= 30 && d.price <= 300 && d.spice_level >= 4);
    }
});
test('clock expiry, lifecycle and cancellation boundary', () => {
  const s = { profile: parseProfile(demo), orders: [], lines: [] };
  apply(s, 'add_to_cart', add, 0);
  const first = apply(s, 'preview_order', {}, 0);
  assert.throws(() => apply(s, 'place_order', { confirmation_id: first.confirmation_id }, 300000));
  const second = apply(s, 'preview_order', {}, 300001);
  const o = apply(s, 'place_order', { confirmation_id: second.confirmation_id }, 300002);
  assert.deepEqual(
    [0, 15, 30, 45, 60].map((t) => status(o, 300002 + t * 1000).status),
    ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'],
  );
  assert.throws(() => apply(s, 'cancel_order', { order_id: o.order_id }, 330002));
});
test('large orders require two distinct approvals via MCP state machine', async () => {
  const a = await actor({ budget: 5000 });
  await a.call('cart', { ...add, quantity: 7 });
  const { confirmation_id } = await a.call('orders/preview', {});
  const next = await a.call('orders', { confirmation_id });
  assert.equal(next.status, 'RECONFIRM_REQUIRED');
  assert.equal((await a.call('orders')).orders.length, 0);
  await assert.rejects(a.call('orders', { confirmation_id }));
  assert.equal((await a.call('orders', { confirmation_id: next.confirmation_id })).status, 'PLACED');
});
test('multi-turn swap preserves quantity and approval waits for explicit yes', async () => {
  const a = await actor({ budget: 3000 });
  const p = await a.say('I want spicy paneer');
  assert.equal(p.kind, 'preview');
  const two = await a.say('make it two');
  assert.equal(two.cart.items[0].quantity, 2);
  const swap = await a.say('swap the paneer for something less spicy');
  assert(swap.cart.items[0].spice_level < p.cart.items[0].spice_level);
  assert.equal(swap.cart.items[0].quantity, 2);
  assert.equal((await a.call('orders')).orders.length, 0);
  const o = await a.say('yes');
  assert.equal(o.kind, 'ordered');
  assert.equal((await a.say('my usual')).kind, 'preview');
  await a.say('no');
  assert.equal((await a.say('yes')).kind, 'clarify');
});
test('Hinglish and double confirmation through chat', async () => {
  const a = await actor({ budget: 15000 });
  const first = await a.say('mujhe 10 paneer chahiye');
  assert.equal(first.cart.items[0].quantity, 10);
  assert(first.cart.total > 2000);
  assert.equal((await a.say('haan')).kind, 'reconfirm');
  assert.equal((await a.say('yes')).kind, 'ordered');
});
test('password login rotates token, logout revokes access', async () => {
  const body = { email: 'test@example.invalid', password: 'only-for-integration', profile: demo };
  const first = await request(base, 'signup', body);
  await assert.rejects(request(base, 'login', { ...body, password: 'invalid-pass' }));
  const next = await request(base, 'login', body);
  await assert.rejects(request(base, 'me', null, first.token));
  await request(base, 'logout', {}, next.token);
  await assert.rejects(request(base, 'me', null, next.token));
});

test('time limits are not parsed as rupee limits', async () => {
  const a = await actor(demo);
  const result = await a.say('show me food within 30 minutes');
  assert.equal(result.kind, 'choices');
  assert(result.choices.every((d) => d.eta_minutes <= 30));
  assert.equal((await a.say('option 1')).kind, 'preview');
});

test('natural-language restrictions tighten a more permissive profile', async () => {
  const a = await actor({ diet: 'nonveg', budget: 1000 });
  const result = await a.say(
    'order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I am vegetarian',
  );
  const d = result.cart.items[0];
  assert.equal(d.veg_type, 'veg');
  assert(!d.allergens.includes('peanut'));
  assert(d.price <= 300 && d.spice_level >= 4 && d.eta_minutes <= 30);
  assert.equal((await a.say('do not order it')).kind, 'declined');
  assert.equal((await a.say('yes')).kind, 'clarify');
});

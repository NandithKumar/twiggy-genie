import assert from 'node:assert/strict';
import { request, connect } from './client.js';
const base = process.argv[2] || 'http://localhost:3000';
const { token } = await request(base, 'eval/token', {
  city: 'Bengaluru',
  budget: 500,
  diet: 'veg',
  allergens: ['peanut'],
});
const client = await connect(base, token);
try {
  const { tools } = await client.listTools();
  console.log(
    'Tools',
    tools.map((t) => t.name),
  );
  assert(tools.length >= 8 && tools.every((t) => t.inputSchema && t.outputSchema));
  async function call(name, args = {}) {
    const r = await client.callTool({ name, arguments: args });
    if (r.isError) throw Error(r.content[0].text);
    console.log(name, r.structuredContent.status || r.structuredContent.total || 'ok');
    return r.structuredContent;
  }
  await call('search_restaurants', { cuisine: 'South Indian', max_price: 400 });
  const { dishes } = await call('get_menu', { restaurant_id: 'R001' });
  assert(dishes.some((d) => d.id === 'D0001'));
  await call('add_to_cart', { dish_id: 'D0001', quantity: 1 });
  assert.equal((await call('view_cart')).total, 343);
  const preview = await call('preview_order');
  const order = await call('place_order', { confirmation_id: preview.confirmation_id });
  assert.equal(order.status, 'PLACED');
  const args = { order_id: order.order_id };
  await call('track_order', args);
  assert.equal((await call('cancel_order', args)).status, 'CANCELLED');
  console.log('MCP smoke test passed');
} finally {
  await client.close();
}

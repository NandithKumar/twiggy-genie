import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { Problem, diets, requireThat } from './catalog.js';
import { apply } from './commerce.js';

const text = z.string().max(160),
  num = z.number(),
  money = num.int().nonnegative(),
  flag = z.boolean();
const id = z.string().uuid(),
  rid = z.string().regex(/^R\d{3}$/),
  did = z.string().regex(/^D\d{4}$/);
const restaurant = z.object({
  id: rid,
  name: text,
  city: text,
  cuisine: text,
  lat: num,
  lng: num,
  rating: num,
  open_hours: text,
  is_open: flag,
  price_band: num,
});
const dish = z.object({
  id: did,
  dish_id: did,
  restaurant_id: rid,
  restaurant_name: text,
  name: text,
  price: money,
  prep_minutes: num,
  eta_minutes: num,
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: flag,
  allergens: z.array(text),
  spice_level: num,
  rating: num,
});
const bill = {
  items: z.array(dish.extend({ quantity: num, subtotal: money })),
  total: money,
  budget: money,
  currency: z.literal('INR'),
  eta_minutes: num,
  requires_second_confirmation: flag,
};
const ship = { address: text, city: text };
const order = {
  ...bill,
  ...ship,
  order_id: id,
  created_at: num,
  status: text,
  cancelled: flag.optional(),
};
const filter = z
  .object({
    query: text,
    cuisine: text,
    city: text,
    restaurant_id: rid,
    veg: flag,
    diet: diets,
    jain_friendly: flag,
    min_price: money,
    max_price: money,
    budget: money,
    min_rating: num.min(0).max(5),
    min_spice: num,
    max_spice: num,
    exclude_allergens: z.array(text).max(16),
    max_eta_minutes: money,
    max_eta: money,
    include_closed: flag,
    limit: num.int().min(1).max(20),
    per_restaurant: num.int().min(1).max(25),
  })
  .partial()
  .strict();
const empty = z.object({}).strict();
const tools = {
  search_restaurants: [
    'Find open restaurants and matching dishes within the profile. ETA in minutes. Use query for dish names.',
    filter,
    {
      restaurants: z.array(
        restaurant.extend({
          restaurant_id: rid,
          dishes: z.array(dish),
          matches: num,
          eta_minutes: num,
          min_price: num,
          distance_km: num,
          travel_minutes: num,
        }),
      ),
    },
  ],
  get_menu: [
    'See eligible dishes for one restaurant in the profile city. Check restaurant.is_open.',
    z.object({ restaurant_id: rid }).strict(),
    { restaurant, dishes: z.array(dish) },
  ],
  add_to_cart: [
    'Add servings, set a quantity, or atomically swap an existing dish via replace_dish_id.',
    z
      .object({
        dish_id: did,
        quantity: num.int().min(1).max(50).default(1),
        mode: z.enum(['add', 'set']).default('add'),
        replace_dish_id: did.optional(),
        restaurant_id: rid.optional(),
      })
      .strict(),
    bill,
  ],
  remove_from_cart: [
    'Remove one dish or clear the cart.',
    z.object({ dish_id: did.optional(), clear: flag.optional() }).strict(),
    bill,
  ],
  view_cart: ['Read this user’s current cart.', empty, bill],
  preview_order: [
    'Show the final total and address to the user, then wait for explicit confirmation. ID expires in five minutes.',
    empty,
    { ...bill, ...ship, confirmation_id: id, expires_at: num },
  ],
  place_order: [
    'Only after explicit approval. If RECONFIRM_REQUIRED, ask the user again before calling with the new ID.',
    z.object({ confirmation_id: id }).strict(),
    {
      ...z.object(order).partial().shape,
      status: text,
      total: money,
      confirmation_id: id.optional(),
      message: text.optional(),
    },
  ],
  track_order: ['Read an order belonging to this user.', z.object({ order_id: id }).strict(), order],
  cancel_order: ['Cancel before preparation begins.', z.object({ order_id: id }).strict(), order],
};
const reads = new Set(['search_restaurants', 'get_menu', 'view_cart', 'track_order']);
export async function invoke(ctx, name, args) {
  requireThat(Object.hasOwn(tools, name), 'Unknown tool.');
  const [, input, output] = tools[name];
  const values = input.parse(args);
  const next = structuredClone(ctx.state);
  const result = z.object(output).parse(apply(next, name, values));
  if (!reads.has(name)) await ctx.commit(next);
  return result;
}
export async function mcp(request, ctx) {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const server = new McpServer({ name: 'twiggy-genie', version: '1.0.0' });
  for (const [name, [description, inputSchema, outputSchema]] of Object.entries(tools)) {
    server.registerTool(
      name,
      { description, inputSchema, outputSchema, annotations: { readOnlyHint: reads.has(name) } },
      async (args) => {
        try {
          const data = await invoke(ctx, name, args);
          return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
        } catch (e) {
          if (!(e instanceof Problem)) console.error('tool failed:', name, e.name);
          return {
            isError: true,
            content: [
              { type: 'text', text: e instanceof Problem ? e.message : 'Invalid tool request.' },
            ],
          };
        }
      },
    );
  }
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: 32768,
  });
  await server.connect(transport);
  return transport.handleRequest(request);
}
// Same SDK transport as remote clients, without a public network round trip.
export function dispatcher(ctx, emit) {
  let seq = 0;
  return async (name, args = {}) => {
    const request = new Request('https://internal.invalid/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: ++seq,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    });
    const { result, error } = await (await mcp(request, ctx)).json();
    const data = result?.structuredContent;
    const ok = !!data && !result.isError;
    emit('tool', {
      name,
      args: name === 'place_order' ? { confirmation_id: '[private]' } : args,
      ok,
      summary: !ok
        ? 'Blocked'
        : data.status ||
          (data.restaurants
            ? data.restaurants.length + ' restaurants'
            : data.dishes
              ? data.dishes.length + ' dishes'
              : '₹' + data.total),
    });
    requireThat(ok, result?.content?.[0]?.text || error?.message || 'Tool failed.');
    return data;
  };
}

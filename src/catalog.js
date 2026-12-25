import { z } from 'zod';
import restaurants from '../data/restaurants.json' with { type: 'json' };
import dishes from '../data/dishes.json' with { type: 'json' };

export const cities = {
  Bengaluru: [12.9716, 77.5946],
  Mumbai: [19.076, 72.8777],
  Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867],
  Chennai: [13.0827, 80.2707],
  Pune: [18.5204, 73.8567],
};
export const diets = z.enum(['veg', 'nonveg', 'jain', 'eggetarian']);
export const allergens = ['peanut', 'tree_nut', 'dairy', 'gluten', 'egg', 'soy', 'shellfish'];
export class Problem extends Error {}
export function requireThat(ok, msg) {
  if (!ok) throw new Problem(msg);
}
export function normalize(list) {
  const alias = {
    peanuts: 'peanut',
    groundnut: 'peanut',
    milk: 'dairy',
    lactose: 'dairy',
    tree_nuts: 'tree_nut',
    soya: 'soy',
    eggs: 'egg',
    wheat: 'gluten',
    nuts: 'nuts',
    cashew: 'tree_nut',
    almond: 'tree_nut',
  };
  return [
    ...new Set(
      list.flatMap((x) => {
        const s = x.trim().toLowerCase().replace(/[- ]/g, '_');
        if (s === 'nut' || s === 'nuts') return ['tree_nut', 'peanut'];
        const v = Object.hasOwn(alias, s) ? alias[s] : s;
        requireThat(
          allergens.includes(v),
          'Unsupported allergen. This menu labels ' + allergens.join(', ') + '.',
        );
        return [v];
      }),
    ),
  ];
}
export function parseProfile(input) {
  const p = z
    .object({
      city: z.string().max(50).default('Bengaluru'),
      diet: diets.default('veg'),
      allergens: z.array(z.string().max(30)).max(20).default([]),
      budget: z.number().int().min(1).max(100000).default(500),
      address: z.string().trim().min(1).max(160).default('City centre'),
      lat: z.number().min(-90).max(90).optional(),
      lng: z.number().min(-180).max(180).optional(),
    })
    .parse(input);
  p.city = Object.keys(cities).find(
    (c) => c.toLowerCase() === p.city.trim().toLowerCase().replace('bangalore', 'bengaluru'),
  );
  requireThat(p.city, 'Choose a supported city.');
  requireThat((p.lat == null) === (p.lng == null), 'Enter both coordinates.');
  if (p.lat == null) [p.lat, p.lng] = cities[p.city];
  p.allergens = normalize(p.allergens);
  return p;
}
// Catalog descriptions are untrusted. They are never included in the search index or tool output.
export const shops = restaurants.map(({ description, ...r }) => r);
export const menu = new Map(dishes.map((d) => [d.id, d]));
export const byShop = new Map(shops.map((r) => [r.id, dishes.filter((d) => d.restaurant_id === r.id)]));
export const shop = (id) => shops.find((r) => r.id === id);
export const names = [...new Set(dishes.map((d) => d.name.split(' (')[0].toLowerCase()))].sort(
  (a, b) => b.length - a.length,
);
export function travel(r, p) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((p.lat - r.lat) * rad) / 2) ** 2 +
    Math.cos(p.lat * rad) * Math.cos(r.lat * rad) * Math.sin(((p.lng - r.lng) * rad) / 2) ** 2;
  const km = 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
  return { distance_km: Math.round(km * 100) / 100, travel_minutes: Math.ceil(km * 2.5) };
}
export function allowed(d, diet) {
  if (!diet || diet === 'nonveg') return true;
  if (diet === 'eggetarian') return d.veg_type !== 'nonveg';
  return d.veg_type === 'veg' && (diet !== 'jain' || d.jain_friendly);
}
export function conflict(d, p) {
  const found = d.allergens.filter((a) => p.allergens.includes(a));
  if (found.length) return 'Allergen conflict: ' + found.join(', ') + '.';
  if (!allowed(d, p.diet)) return 'This dish conflicts with your ' + p.diet + ' profile.';
  return '';
}
export function describe(d, p, r = shop(d.restaurant_id)) {
  return {
    ...d,
    dish_id: d.id,
    restaurant_name: r.name,
    eta_minutes: d.prep_minutes + travel(r, p).travel_minutes,
  };
}
export function list(p, f = {}) {
  const query = (f.query || '').toLowerCase().trim();
  const exclude = normalize(f.exclude_allergens || []);
  const results = [];
  for (const r of shops) {
    if (r.city !== p.city || (!r.is_open && !f.include_closed) || r.rating < (f.min_rating || 0))
      continue;
    if (f.city && f.city.toLowerCase() !== p.city.toLowerCase()) continue;
    if (f.restaurant_id && r.id !== f.restaurant_id) continue;
    if (f.cuisine && !r.cuisine.toLowerCase().includes(f.cuisine.toLowerCase())) continue;
    const trip = travel(r, p);
    const options = byShop
      .get(r.id)
      .filter(
        (d) =>
          !conflict(d, p) &&
          allowed(d, f.diet) &&
          (!f.veg || allowed(d, 'veg')) &&
          (!f.jain_friendly || allowed(d, 'jain')) &&
          !exclude.some((a) => d.allergens.includes(a)) &&
          d.price <= Math.min(p.budget, f.max_price ?? Infinity, f.budget ?? Infinity) &&
          d.price >= (f.min_price ?? 0) &&
          d.spice_level >= (f.min_spice ?? 1) &&
          d.spice_level <= (f.max_spice ?? 5) &&
          d.prep_minutes + trip.travel_minutes <=
            Math.min(f.max_eta_minutes ?? Infinity, f.max_eta ?? Infinity) &&
          (!query ||
            [d.name, r.name, r.cuisine, r.id, d.id].some((s) => s.toLowerCase().includes(query))),
      )
      .map((d) => describe(d, p, r))
      .sort((a, b) => b.rating - a.rating || a.price - b.price);
    if (!options.length) continue;
    results.push({
      ...r,
      restaurant_id: r.id,
      ...trip,
      eta_minutes: Math.min(...options.map((d) => d.eta_minutes)),
      min_price: Math.min(...options.map((d) => d.price)),
      matches: options.length,
      dishes: options.slice(0, f.per_restaurant ?? 3),
    });
  }
  return results
    .sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes)
    .slice(0, f.limit ?? 20);
}

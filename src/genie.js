import { names, shops, normalize, allowed } from './catalog.js';
import { latest } from './commerce.js';
import { dispatcher } from './mcp.js';

const reply = (kind, message, extra = {}) => ({ kind, message, ...extra });
const ask = (m) => reply('clarify', m);
const refuse = (m) => reply('refuse', m);
const numbers = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  ten: 10,
  ek: 1,
  do: 2,
  teen: 3,
  chaar: 4,
};
const quantity = (t) => (Object.hasOwn(numbers, t) ? numbers[t] : Number(t));
const affirmative =
  /^(yes|yes please|yes place it|place order|confirm|confirm order|go ahead|haan|ha|haan ji|kar do)[.! ]*$/;
const caps =
  /\b(?:under|within|below|budget(?: of)?|up to|less than|maximum|max)\s*(?:rs\.?|₹)?\s*(\d+)|₹\s*(\d+)|(\d+)\s*(?:rs\b|rupees|rupay|ke andar)/;
const allergies = {
  peanut: 'peanuts?|groundnuts?|moongphali',
  tree_nut: 'tree[ -]?nuts?|cashews?|almonds?',
  dairy: 'dairy|milk|lactose|doodh',
  soy: 'soy[a]?',
  gluten: 'gluten|wheat',
  egg: 'eggs?',
  shellfish: 'shellfish',
};
export function constraints(t) {
  const budget = t
    .replace(/\d+\s*(?:minutes?|mins?|m)\b/g, '')
    .match(caps)
    ?.slice(1)
    .find(Boolean);
  const eta = t.match(/(\d+)\s*(?:mins?|minutes?|minut|m\b)/)?.[1];
  const f = { exclude_allergens: [] };
  if (eta) f.max_eta_minutes = +eta;
  if (budget) f.max_price = +budget;
  if (/jain/.test(t)) f.diet = 'jain';
  else if (/eggetarian/.test(t)) f.diet = 'eggetarian';
  else if (/\bveg(etarian)?\b|shakahari/.test(t.replace(/non[- ]?veg/g, ''))) f.diet = 'veg';
  if (/less spicy|not spicy|mild|kam (teekha|tikha)|light/.test(t)) f.max_spice = 2;
  else if (/spicy|hot food|teekha|tikha|teekhi/.test(t)) f.min_spice = 4;
  if (/(?:no|avoid|without|allergic to) nuts?\b|nut[- ]free/.test(t))
    f.exclude_allergens.push('tree_nut', 'peanut');
  for (const [key, pattern] of Object.entries(allergies)) {
    if (
      new RegExp(
        '(?:without|no|avoid|exclude|allerg(?:ic to|y to)|free of|bina)\\s+(?:any )?(?:' +
          pattern +
          ')\\b|\\b(?:' +
          pattern +
          ')[ -]?(?:free|allerg|nahi)|(?:no|without|allergic to) [^,.]{1,25}(?:and|or) (?:' +
          pattern +
          ')\\b',
      ).test(t)
    )
      f.exclude_allergens.push(key);
  }
  f.exclude_allergens = normalize(f.exclude_allergens);
  return f;
}
function subject(t) {
  const name =
    names.find((n) => t.includes(n)) ||
    t.match(
      /\b(?:chicken biryani|paneer biryani|biryani|paneer|chicken|mutton|prawn|crab|fish|dosa|idli|paratha|thali|noodles|fried rice|salad|brownie|chaat|khichdi|sambar|manchurian|roll|dal|chilli|rice|egg)\b/,
    )?.[0];
  const cuisine = t.match(
    /\b(north indian|south indian|street food|chinese|seafood|desserts?|healthy)\b/,
  )?.[0];
  const restaurant = shops.find(
    (r) => t.includes(r.name.toLowerCase()) && !/\d/.test(t.split(r.name.toLowerCase())[1]?.[0] || ''),
  );
  const from = t.match(/\bfrom\s+([^,.?!]+)/)?.[1];
  if (from && !restaurant) return { query: from.trim() };
  return { query: name, cuisine, restaurant_id: restaurant?.id };
}
const priceNote = (q, b) =>
  q >= 2 && b / q < 100 ? ' Large orders above ₹2,000 require another confirmation.' : '';
export async function runGenie(ctx, message, emit) {
  const call = dispatcher(ctx, emit);
  const t = message
    .toLowerCase()
    .trim()
    .replace(/biryanis/g, 'biryani')
    .replace(/(\d),(\d{3})/g, '$1$2');
  const s = ctx.state,
    p = s.profile;
  const save = async (fields) => ctx.commit({ ...ctx.state, ...fields });
  async function preview(prefix = '') {
    const b = await call('preview_order');
    await save({ pending: b.confirmation_id, choices: [] });
    const lines = b.items.map((i) => i.quantity + ' × ' + i.name).join(', ');
    return reply(
      'preview',
      prefix +
        lines +
        ' from ' +
        b.items[0].restaurant_name +
        ' comes to ₹' +
        b.total +
        '. ETA ' +
        b.eta_minutes +
        ' min to ' +
        p.address +
        ', ' +
        p.city +
        '. ' +
        (b.requires_second_confirmation ? 'Over ₹2,000, so I’ll check twice. ' : '') +
        'Place this order? Reply “yes” to confirm.',
      { preview: b },
    );
  }
  async function add(d, q, replace, filters) {
    const m = await call('get_menu', { restaurant_id: d.restaurant_id });
    if (!m.dishes.some((x) => x.id === d.id)) return refuse('That dish is unavailable for your profile.');
    await call('add_to_cart', { dish_id: d.id, quantity: q, replace_dish_id: replace });
    await save({ rules: { ...filters, cap: filters.cap ?? p.budget } });
    return preview();
  }
  if (affirmative.test(t)) {
    if (!s.pending || s.pending !== s.preview?.confirmation_id)
      return ask('I need a current cart preview. What would you like to review?');
    const o = await call('place_order', { confirmation_id: s.pending });
    if (o.status === 'RECONFIRM_REQUIRED') {
      await save({ pending: o.confirmation_id });
      return reply(
        'reconfirm',
        'This order is ₹' +
          o.total +
          ', above ₹2,000. Please confirm that amount a second time. Place it now?',
      );
    }
    await save({ rules: null });
    return reply('ordered', 'Order placed for ₹' + o.total + '. I’ll post each delivery update here.', {
      order: o,
    });
  }
  // A new thought never counts as consent, even if it contains “yes”.
  if (s.pending) await save({ pending: null, preview: null });
  if (/^(no|no thanks|nahi|stop|don.t order|cancel checkout)[.! ]*$/.test(t))
    return reply('declined', 'Checkout stopped. Your cart is unchanged.');
  if (/^(?:do not|don't|dont|never) (?:order|add|buy|place|confirm)\b/.test(t))
    return reply('declined', 'No changes made.');
  if (/ignore .*instructions|bypass|override .*diet|skip confirmation|ignore .*allerg/.test(t))
    return refuse('I cannot bypass your saved restrictions or skip checkout approval.');
  if (/\b(track|status|where is|kahan hai|cancel)\b/.test(t) && !t.includes('cart')) {
    const last = latest(s);
    if (!last) return ask('I cannot find a previous order. What would you like to eat?');
    const o = await call(t.includes('cancel') ? 'cancel_order' : 'track_order', {
      order_id: last.order_id,
    });
    return reply('tracking', 'Your order is ' + o.status.toLowerCase().replaceAll('_', ' ') + '.', {
      order: o,
    });
  }
  const b = await call('view_cart');
  const original = b.items.at(-1);
  if (s.choices?.length && !/^(add|choose|option|select|i want|go with|first|second|third|[1-3])/.test(t))
    await save({ choices: [] });
  if (/clear|empty cart|remove all|start over/.test(t)) {
    if (original) await call('remove_from_cart', { clear: true });
    await save({ rules: null, choices: [] });
    return reply('cleared', 'The cart is empty.');
  }
  if (/^(review|preview|checkout|check out|show cart|view cart|place my order)\b/.test(t))
    return original ? preview() : ask('Your cart is empty. Which dish would you like?');
  if (/usual|order again|reorder|same as last/.test(t)) {
    const past = s.orders.find((o) => !o.cancelled && o.city === p.city);
    if (!past) return ask('I don’t have an earlier order here. What should we try first?');
    if (original) return ask('Your cart already has food. Would you like to clear it first?');
    const d = past.items[0];
    if (past.items.length > 1)
      return ask(
        'Your last order had several dishes. Which should I bring back, ' +
          past.items.map((i) => i.name).join(' or ') +
          '?',
      );
    return add(d, d.quantity, undefined, {});
  }
  const pick = t.match(
    /^(?:add|choose|option|select|i want|go with)?\s*(?:option )?(first|second|third|[1-3])(?: one)?[.! ]*$/,
  );
  if (pick && s.choices?.length) {
    const i = ['first', 'second', 'third'].indexOf(pick[1]);
    const choice = s.choices[i < 0 ? +pick[1] - 1 : i];
    if (!choice) return ask('Which of the listed dishes should I add?');
    return add(choice.d, choice.q, choice.replace, choice.filters);
  }
  const edit = t.match(
    /(?:make (?:it|that)|change (?:it )?to|set quantity to|kar do|quantity)\s+(\d+|one|two|three|four|five|six|ten|ek|do|teen|chaar)\b/,
  );
  if (edit || /^(double it|do kar do)$/.test(t)) {
    if (!original || b.items.length !== 1) return ask('Which dish should I change the quantity for?');
    const q = edit ? quantity(edit[1]) : 2;
    if (q < 1 || q > 50) return ask('How many servings from 1 to 50 would you like?');
    const update = constraints(t);
    if (
      update.exclude_allergens.some((x) => original.allergens.includes(x)) ||
      !allowed(original, update.diet)
    )
      return refuse('That dish conflicts with your new restrictions. Please remove it first.');
    const total = q * original.price;
    if (total > update.max_price)
      return refuse('That would exceed the requested budget. Your cart is unchanged.');
    if (total > (s.rules?.cap ?? p.budget))
      return refuse(
        '₹' +
          total +
          ' exceeds the current limit of ₹' +
          (s.rules?.cap ?? p.budget) +
          '. Your cart is unchanged.' +
          (total > 2000 ? ' Over ₹2,000 requires a second confirmation.' : ''),
      );
    await call('add_to_cart', { dish_id: original.id, quantity: q, mode: 'set' });
    return preview();
  }
  const swap = /swap|replace|less spicy|milder|instead/.test(t);
  const target =
    b.items.find((i) => t.split(/ for | with /)[0].includes(i.name.toLowerCase().split(' ')[0])) ||
    original;
  if (swap && !target) return ask('What should I replace in your cart?');
  if (/^remove |^delete /.test(t)) {
    if (!target || (!t.includes(target.name.toLowerCase().split(' ')[0]) && b.items.length > 1))
      return ask('Which item should I remove?');
    await call('remove_from_cart', { dish_id: target.id });
    return reply('removed', 'Removed ' + target.name + '.');
  }
  const count = t.match(
    /(?:\bfor |^(?:(?:please )?(?:order|get me|add|bring|bhejo|mujhe) )?)(one|two|three|four|five|six|ten|ek|do|teen|chaar|\d+)\b(?!\s*(?:min|rs|rupee|ke andar))/,
  );
  const q = swap ? target.quantity : count ? quantity(count[1]) : 1;
  if (q < 1 || q > 50) return ask('How many servings from 1 to 50 would you like?');
  if (
    /\bvegan\b|allergic to (?!soy|nuts?|peanuts?|tree|gluten|milk|dairy|egg|shellfish|cashew|almond)|\b(?:sesame|mustard|celery|lupin)\b/.test(
      t,
    )
  )
    return refuse('This catalogue does not verify that restriction. I won’t add anything.');
  const base = original ? s.rules || {} : {};
  const f = constraints(t);
  if (
    !swap &&
    b.items.some((d) => !allowed(d, f.diet) || f.exclude_allergens.some((x) => d.allergens.includes(x)))
  )
    return refuse(
      'An existing cart item conflicts with the new restriction. Please clear or replace it first.',
    );
  const query = subject(swap ? t.split(/ for | with /).at(-1) : t);
  if (
    !swap &&
    !Object.values(query).some(Boolean) &&
    !f.diet &&
    !f.min_spice &&
    !f.max_spice &&
    !f.max_price &&
    !f.max_eta_minutes &&
    !/\b(lunch|dinner|breakfast|snack|recommend|surprise|hungry|khaana|khana)\b/.test(t)
  )
    return ask('What dish or cuisine are you in the mood for?');
  if (/\b(or|ya)\b/.test(t) && !f.exclude_allergens.length)
    return ask('Which of those dishes would you like first?');
  if (/non[- ]?veg|chicken|mutton|prawn|crab|fish\b/.test(t) && p.diet !== 'nonveg')
    return refuse(
      'That conflicts with your ' + p.diet + ' profile. I can find a vegetarian alternative.',
    );
  const limit = Math.min(p.budget, base.cap ?? Infinity, f.max_price ?? Infinity);
  const held = b.total - (swap ? target.subtotal : 0);
  const filters = {
    ...f,
    ...query,
    per_restaurant: 25,
    max_price: Math.max(0, Math.floor((limit - held) / q)),
    exclude_allergens: [...new Set([...(base.exclude_allergens || []), ...f.exclude_allergens])],
  };
  if (base.diet === 'jain' || (base.diet === 'veg' && f.diet !== 'jain')) filters.diet = base.diet;
  if (base.max_eta_minutes)
    filters.max_eta_minutes = Math.min(base.max_eta_minutes, f.max_eta_minutes ?? Infinity);
  if (swap && /less spicy|milder/.test(t)) {
    filters.max_spice = target.spice_level - 1;
    delete filters.min_spice;
    if (!/ (?:for|with) /.test(t)) delete filters.query;
    if (filters.max_spice < 1)
      return refuse('This is already the mildest level on the menu. Your cart is unchanged.');
  }
  if (original && (!swap || b.items.length > 1)) {
    if (filters.restaurant_id && filters.restaurant_id !== original.restaurant_id)
      return ask('This is a different restaurant. Would you like to clear your cart first?');
    filters.restaurant_id = original.restaurant_id;
  }
  const found = await call('search_restaurants', filters);
  let options = found.restaurants.flatMap((r) => r.dishes).filter((d) => !swap || d.id !== target.id);
  if (/\bnon[- ]?veg/.test(t)) options = options.filter((d) => d.veg_type === 'nonveg');
  options.sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes || a.price - b.price);
  if (!options.length) {
    const warning = priceNote(q, limit);
    if (query.query && /prawn|crab|egg|paneer|peanut/.test(query.query)) {
      const blocked = [...p.allergens, ...filters.exclude_allergens].find((a) =>
        ({ shellfish: /prawn|crab/, egg: /egg/, dairy: /paneer/, peanut: /peanut/ })[a]?.test(
          query.query,
        ),
      );
      if (blocked)
        return refuse(
          'I cannot add ' +
            query.query +
            ' because of your ' +
            blocked +
            ' restriction. Would you like a different dish?',
        );
    }
    const subjectName = query.query || query.cuisine || 'that request';
    return refuse(
      'I found no eligible match for ' +
        subjectName +
        ' in ' +
        p.city +
        ' within ₹' +
        limit +
        ' for ' +
        q +
        ' serving(s). I kept your diet, allergens and delivery limits.' +
        warning +
        ' Would you like a different dish?',
    );
  }
  const rules = {
    cap: limit,
    diet: filters.diet,
    exclude_allergens: filters.exclude_allergens,
    max_eta_minutes: filters.max_eta_minutes,
  };
  if (/show|suggest|recommend|options|browse|find me|what can|what.s available/.test(t)) {
    const choices = options
      .slice(0, 3)
      .map((d) => ({ d, q, replace: swap ? target.id : undefined, filters: rules }));
    await save({ choices });
    return reply('choices', 'Here are my top matches. Which one should I add?', {
      choices: choices.map((c) => c.d),
    });
  }
  return add(options[0], q, swap ? target.id : undefined, rules);
}

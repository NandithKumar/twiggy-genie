import { byShop, conflict, describe, list, menu, requireThat, shop } from './catalog.js';

export const steps = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
export function status(order, now = Date.now()) {
  return {
    ...order,
    status: order.cancelled
      ? 'CANCELLED'
      : steps[Math.max(0, Math.min(4, Math.floor((now - order.created_at) / 15000)))],
  };
}
export function latest(s) {
  return s.orders.length ? status(s.orders[0]) : null;
}
export function cart(s, lines = s.lines) {
  const p = s.profile;
  const items = lines.map(({ dish_id, quantity }) => {
    const d = menu.get(dish_id);
    requireThat(d, 'Unknown dish.');
    const r = shop(d.restaurant_id);
    requireThat(r.city === p.city, 'This restaurant is outside your delivery city.');
    requireThat(r.is_open, 'This restaurant is closed.');
    requireThat(!conflict(d, p), conflict(d, p));
    requireThat(
      Number.isInteger(quantity) && quantity > 0 && quantity <= 50,
      'Choose 1 to 50 servings.',
    );
    return { ...describe(d, p), quantity, subtotal: d.price * quantity };
  });
  requireThat(
    new Set(items.map((i) => i.restaurant_id)).size <= 1,
    'Please start a new cart to change restaurants.',
  );
  const total = items.reduce((t, i) => t + i.subtotal, 0);
  requireThat(
    total <= p.budget,
    '₹' +
      total +
      ' exceeds your ₹' +
      p.budget +
      ' budget. Reduce the quantity or change the budget in Preferences.' +
      (total > 2000 ? ' Orders over ₹2,000 need a second confirmation.' : ''),
  );
  return {
    items,
    total,
    budget: p.budget,
    eta_minutes: Math.max(0, ...items.map((i) => i.eta_minutes)),
    currency: 'INR',
    requires_second_confirmation: total > 2000,
  };
}
export function invalidate(s) {
  s.preview = null;
  s.pending = null;
  s.choices = [];
}
export function apply(s, name, a, now = Date.now()) {
  const p = s.profile;
  switch (name) {
    case 'search_restaurants':
      return { restaurants: list(p, a) };
    case 'get_menu': {
      const r = shop(a.restaurant_id);
      requireThat(r && r.city === p.city, 'Restaurant unavailable in your city.');
      return {
        restaurant: r,
        dishes: byShop
          .get(r.id)
          .filter((d) => !conflict(d, p) && d.price <= p.budget)
          .map((d) => describe(d, p, r)),
      };
    }
    case 'view_cart':
      return cart(s);
    case 'add_to_cart': {
      requireThat(
        !a.restaurant_id || menu.get(a.dish_id)?.restaurant_id === a.restaurant_id,
        'Restaurant mismatch.',
      );
      let lines = structuredClone(s.lines);
      if (a.replace_dish_id) {
        requireThat(
          lines.some((l) => l.dish_id === a.replace_dish_id),
          'That item is no longer in your cart.',
        );
        lines = lines.filter((l) => l.dish_id !== a.replace_dish_id);
      }
      const found = lines.find((l) => l.dish_id === a.dish_id);
      if (found) found.quantity = a.mode === 'set' ? a.quantity : found.quantity + a.quantity;
      else lines.push({ dish_id: a.dish_id, quantity: a.quantity });
      const result = cart(s, lines);
      s.lines = lines;
      invalidate(s);
      return result;
    }
    case 'remove_from_cart': {
      const next = a.dish_id ? s.lines.filter((l) => l.dish_id !== a.dish_id) : [];
      requireThat(a.clear || a.dish_id, 'Specify a dish or clear=true.');
      requireThat(next.length < s.lines.length, 'No matching item.');
      s.lines = next;
      invalidate(s);
      return cart(s);
    }
    case 'preview_order': {
      const bill = cart(s);
      requireThat(bill.items.length, 'The cart is empty.');
      s.preview = {
        confirmation_id: crypto.randomUUID(),
        expires_at: now + 300000,
        snapshot: JSON.stringify([bill, p]),
        stage: 1,
      };
      return {
        ...bill,
        address: p.address,
        city: p.city,
        confirmation_id: s.preview.confirmation_id,
        expires_at: s.preview.expires_at,
      };
    }
    case 'place_order': {
      const c = s.preview,
        bill = cart(s);
      requireThat(
        c &&
          c.confirmation_id === a.confirmation_id &&
          c.expires_at > now &&
          c.snapshot === JSON.stringify([bill, p]) &&
          bill.items.length,
        'Invalid, stale or expired confirmation. Preview the cart again.',
      );
      if (bill.total > 2000 && c.stage === 1) {
        c.stage = 2;
        c.confirmation_id = crypto.randomUUID();
        return {
          status: 'RECONFIRM_REQUIRED',
          total: bill.total,
          confirmation_id: c.confirmation_id,
          message: 'Over ₹2,000. Ask the user again before using this new confirmation ID.',
        };
      }
      const order = {
        ...bill,
        order_id: crypto.randomUUID(),
        created_at: now,
        address: p.address,
        city: p.city,
      };
      s.orders.unshift(order);
      s.orders.length = Math.min(s.orders.length, 40);
      s.lines = [];
      invalidate(s);
      return status(order, now);
    }
    case 'track_order':
    case 'cancel_order': {
      const o = s.orders.find((o) => o.order_id === a.order_id);
      requireThat(o, 'No such order on this account.');
      if (name === 'cancel_order') {
        requireThat(
          ['PLACED', 'ACCEPTED'].includes(status(o, now).status),
          'Cancellation is only available before preparation.',
        );
        o.cancelled = true;
      }
      return status(o, now);
    }
    default:
      requireThat(false, 'Unknown tool.');
  }
}

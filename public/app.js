'use strict';
const $ = (id) => document.getElementById(id);
const safe = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const paths = {
  chat: 'M4 18a9 9 0 1 1 4 2L3 21Z M12 7v9 M8 11.5h8',
  browse: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20 M16 8l-2.8 5.2L8 16l2.8-5.2Z',
  orders: 'M5 3h14v18l-3.5-2-3.5 2-3.5-2L5 21Z M9 8h6 M9 12h5',
  pin: 'M20 10q0 5-8 12-8-7-8-12a8 8 0 0 1 16 0 M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  down: 'M6 9l6 6 6-6',
  cart: 'M4 7h16l1 14H3Z M8 9V6a4 4 0 0 1 8 0v3',
  plus: 'M12 5v14M5 12h14',
  money: 'M3 6h16v14H3zM3 6l13-4v4 M21 11h-6v4h6z',
  leaf: 'M5 18Q1 5 21 3q0 20-16 15ZM3 21l11-11',
  mic: 'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0ZM5 10v2a7 7 0 0 0 14 0v-2 M12 19v3',
  send: 'M21 3 3 10l8 3 3 8Z M11 13 21 3',
  check: 'M12 2 4 6v6q0 6 8 10 8-4 8-10V6Z M8 12l3 3 5-6',
  flame: 'M13 2q0 5-5 9L6 8q-5 12 6 14 12-2 5-14l-1 4Z',
  clock: 'M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20 M12 6v6l4 2',
  close: 'M6 6l12 12M18 6 6 18',
  sound: 'M3 9h4l5-5v16l-5-5H3Z M16 8q4 4 0 8 M19 4q7 8 0 16',
  mute: 'M3 9h4l5-5v16l-5-5H3Z M16 10l5 5m0-5-5 5',
};
const icon = (k, n = 18) =>
  '<svg aria-hidden="true" width="' +
  n +
  '" height="' +
  n +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="' +
  paths[k] +
  '"/></svg>';
const empty =
  '<svg viewBox="0 0 142 120" fill="none"><circle cx="71" cy="63" r="55" fill="#fff3e9"/><g stroke-linecap="round" stroke-linejoin="round" stroke-width="2.6" stroke="#ed6937"><path d="M42 45h57l8 53H35Z" fill="#ffdbc0"/><path d="M43 45h47l6 53H35Z" fill="#fffaf6"/><path d="M52 52V39a13 13 0 0 1 26 0v13M56 69v2m18-2v2m-13 7q4 5 9 0"/><path d="m107 26 2-7 2 7 6 2-6 2-2 7-2-7-6-2Z" fill="#ffb87b"/><path d="m18 54 3-9 3 9 7 2-7 2-3 9-3-9-7-2Z" fill="#ffb87b"/><path d="m115 84 4-4m-6 10 9 1M35 32l-6-6"/></g></svg>';
const labels = { chat: 'Ask Genie', browse: 'Explore', orders: 'Orders' };
const steps = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
let token = sessionStorage.getItem('twiggy'),
  me,
  tab = 'chat',
  busy = false,
  sound = false,
  watch,
  watchId,
  noticeTimer;
const notify = (s) => {
  $('notice').textContent = s;
  $('notice').hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => ($('notice').hidden = true), 4200);
};
const route = async (path, body, method, signal) => {
  const res = await fetch('/api/' + path, {
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { authorization: 'Bearer ' + token } : {}),
    },
    method: method || (body ? 'POST' : 'GET'),
    body: body ? JSON.stringify(body) : undefined,
    signal,
  });
  if (!res.ok) throw Error((await res.json().catch(() => ({}))).error || 'Request failed. Try again.');
  return res;
};
const api = async (...args) => (await route(...args)).json();
async function events(res, on) {
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    const parts = buffer.split('\n\n');
    buffer = parts.pop();
    for (const frame of parts) {
      const [event, data] = frame.split('\n');
      if (event && data) on(event.slice(7), JSON.parse(data.slice(6)));
    }
  }
}
async function init() {
  if (!token) {
    token = (await api('eval/token', { city: 'Bengaluru', diet: 'veg', allergens: [], budget: 500 }))
      .token;
    sessionStorage.setItem('twiggy', token);
  }
  try {
    await refresh();
  } catch (e) {
    if (e.message.includes('Sign in again')) {
      token = null;
      sessionStorage.removeItem('twiggy');
      return init();
    }
    throw e;
  }
  show('chat');
  welcome();
  if (me.pending)
    answer(
      'There’s a pending checkout. Review your cart before confirming.',
      '<button class="outline" data-say="Review cart">Review cart</button>',
    );
}
function welcome() {
  $('feed').innerHTML =
    '<section id="welcome"><img src="/logo.svg" alt=""><h1>What are you <em>craving?</em></h1><p>Tell me your mood, budget or dietary needs. I’ll find a match.</p><div class="cards">' +
    [
      ['Paneer favourites', 'Order paneer'],
      ['South Indian', 'Get me a dosa'],
      ['Chinese classics', 'Order Chinese food'],
    ]
      .map(
        ([label, msg], i) =>
          '<button class="food" data-say="' +
          msg +
          '"><span class="photo" style="--pos:' +
          i * 50 +
          '%"></span><span class="row">' +
          label +
          '<i class="plus">' +
          icon('plus', 16) +
          '</i></span></button>',
      )
      .join('') +
    '</div><div class="chips">' +
    [
      ['flame', 'Spicy under ₹300', 'Order something spicy under ₹300'],
      ['clock', 'Within 30 min', 'Show options arriving in 30 minutes'],
      ['leaf', 'Jain friendly', 'Show Jain food'],
    ]
      .map(
        ([k, label, msg]) =>
          '<button class="chip" data-say="' + msg + '">' + icon(k, 17) + label + '</button>',
      )
      .join('') +
    '</div></section>';
}
async function refresh() {
  const previous = me;
  me = await api('me');
  // Recover updates even if a mobile proxy cut the stream.
  for (const order of me.orders) {
    const old = previous?.orders.find((row) => row.order_id === order.order_id);
    if (old && old.status !== order.status)
      answer('Order update · ' + order.status.toLowerCase().replaceAll('_', ' '));
  }
  $('login').textContent = me.registered ? 'Sign out' : 'Sign in';
  const p = me.profile;
  $('location').innerHTML = icon('pin') + safe(p.city) + icon('down', 15);
  $('settings').innerHTML =
    '<div class="row"><h2>Preferences</h2><button class="link" id="edit">Edit</button></div><div class="pref">' +
    icon('pin') +
    safe(p.address) +
    ', ' +
    safe(p.city) +
    '</div><div class="pref">' +
    icon('money') +
    '₹' +
    p.budget +
    ' budget</div><div class="tags"><span class="tag veg">' +
    safe({ veg: 'Vegetarian', nonveg: 'Non-veg', jain: 'Jain', eggetarian: 'Eggetarian' }[p.diet]) +
    '</span><span class="tag">' +
    (p.allergens.length ? 'Avoid ' + safe(p.allergens.join(', ')) : 'No allergens set') +
    '</span></div>';
  $('edit').onclick = () => modal('profile');
  renderCart(me.cart);
  renderOrders();
  const active = me.orders.find((o) => steps.slice(0, 4).includes(o.status));
  if (active && watchId !== active.order_id) track(active.order_id);
  else if (!active) {
    watch?.abort();
    watchId = null;
  }
}
function renderCart(cart) {
  me.cart = cart;
  const items = cart.items;
  $('count').textContent = items.reduce((n, i) => n + i.quantity, 0);
  $('cart').innerHTML = !items.length
    ? '<div class="empty">' +
      empty +
      '<h3>Your cart is empty</h3><p class="dim">Ask Genie for a recommendation or explore nearby menus.</p></div>'
    : '<div class="pref">' +
      safe(items[0].restaurant_name) +
      '</div>' +
      items
        .map(
          (d) =>
            '<div class="cartitem"><div class="row"><strong>' +
            safe(d.name) +
            '</strong>₹' +
            d.subtotal +
            '</div><div class="row"><small>' +
            d.eta_minutes +
            ' min · ' +
            safe(d.veg_type) +
            ' · ' +
            d.spice_level +
            '/5 spice</small><div class="qty"><button data-edit="' +
            d.id +
            '" data-q="' +
            (d.quantity - 1) +
            '" aria-label="Decrease quantity">−</button>' +
            d.quantity +
            '<button data-edit="' +
            d.id +
            '" data-q="' +
            (d.quantity + 1) +
            '" aria-label="Increase quantity">+</button></div></div><small>Listed allergens · ' +
            safe(d.allergens.join(', ') || 'None') +
            '</small></div>',
        )
        .join('') +
      '<div class="row pref"><b>Total</b><b>₹' +
      cart.total +
      '</b></div><button class="primary" data-say="Review cart">Review order</button>';
  $('cartJump').hidden = !items.length;
  $('cartJump').textContent = 'View cart · ₹' + cart.total;
}
function renderOrders() {
  $('orders').innerHTML =
    '<h2>My orders</h2>' +
    (!me.orders.length ? '<p class="dim">Confirmed orders and live updates will appear here.</p>' : '') +
    me.orders
      .map((o) => {
        const index = steps.indexOf(o.status);
        return (
          '<div class="tile"><div class="row"><h3>' +
          safe(o.items[0].restaurant_name) +
          '</h3><b>₹' +
          o.total +
          '</b></div><p>' +
          safe(o.items.map((d) => d.quantity + ' × ' + d.name).join(', ')) +
          '</p><p class="dim">' +
          new Date(o.created_at).toLocaleString('en-IN') +
          ' · ' +
          safe(o.city) +
          '</p><div class="track">' +
          steps.map((_, i) => '<i class="' + (i <= index ? 'on' : '') + '"></i>').join('') +
          '</div><div class="row"><b>' +
          safe(o.status.replaceAll('_', ' ')) +
          '</b>' +
          (index >= 0 && index < 2
            ? '<button class="link" data-cancel="' + o.order_id + '">Cancel order</button>'
            : '') +
          '</div></div>'
        );
      })
      .join('');
}
async function track(id) {
  watch?.abort();
  watch = new AbortController();
  watchId = id;
  try {
    await events(
      await route('events?order_id=' + encodeURIComponent(id), null, 'GET', watch.signal),
      (event, o) => {
        if (event !== 'status' || watchId !== id) return;
        const prev = me.orders.find((i) => i.order_id === o.order_id);
        if (prev && prev.status !== o.status && steps.indexOf(o.status) > steps.indexOf(prev.status)) {
          prev.status = o.status;
          renderOrders();
          answer('Order update · ' + o.status.toLowerCase().replaceAll('_', ' '));
        }
      },
    );
  } catch (e) {
    if (e.name === 'AbortError') return;
  }
  if (watchId === id) {
    watchId = null;
    setTimeout(() => refresh().catch(() => {}), 1500);
  }
}
function show(name) {
  tab = name;
  for (const k of Object.keys(labels)) $(k).hidden = k !== name;
  $('tabs').innerHTML = Object.entries(labels)
    .map(
      ([k, v]) =>
        '<button data-tab="' +
        k +
        '" class="' +
        (k === name ? 'active' : '') +
        '">' +
        icon(k) +
        v +
        '</button>',
    )
    .join('');
  if (name === 'browse') browse();
  if (name === 'orders') refresh().catch((e) => notify(e.message));
  if (name === 'chat') end();
}
async function browse(q = '', id) {
  $('browse').innerHTML =
    '<h2>Explore ' +
    safe(me.profile.city) +
    '</h2><form class="search" id="find"><input class="field" name="q" value="' +
    safe(q) +
    '" placeholder="Dish, cuisine or restaurant" aria-label="Search menus"><button class="dark">Search</button></form><p class="dim">Showing dishes within your saved preferences and budget.</p><div id="results">Finding menus…</div>';
  $('find').onsubmit = (e) => {
    e.preventDefault();
    browse(new FormData(e.target).get('q'));
  };
  try {
    const data = await api(
      id ? 'restaurants/' + id + '/menu' : 'restaurants?query=' + encodeURIComponent(q),
    );
    $('results').innerHTML = id
      ? '<div class="row pref"><h3>' +
        safe(data.restaurant.name) +
        '</h3><button class="link" data-tab="browse">All restaurants</button></div>' +
        data.dishes
          .map(
            (d) =>
              '<div class="tile"><div class="row"><b>' +
              safe(d.name) +
              ' · ₹' +
              d.price +
              '</b><button class="outline" data-add="' +
              d.id +
              '">Add +</button></div><p class="dim">' +
              d.eta_minutes +
              ' min · ' +
              d.veg_type +
              (d.jain_friendly ? ' · Jain' : '') +
              ' · Spice ' +
              d.spice_level +
              '/5 · Allergens ' +
              safe(d.allergens.join(', ') || 'none listed') +
              '</p></div>',
          )
          .join('')
      : data.restaurants
          .map(
            (r) =>
              '<div class="tile"><div class="row"><h3>' +
              safe(r.name) +
              ' · ★ ' +
              r.rating +
              '</h3><button class="link" data-shop="' +
              r.id +
              '">View menu</button></div><p class="dim">' +
              safe(r.cuisine) +
              ' · From ₹' +
              r.min_price +
              ' · ' +
              r.eta_minutes +
              ' min and up</p><div class="choices">' +
              r.dishes
                .map(
                  (d) =>
                    '<button class="choice" data-add="' +
                    d.id +
                    '">' +
                    safe(d.name) +
                    '<small>₹' +
                    d.price +
                    ' · ' +
                    d.eta_minutes +
                    ' min · Add +</small></button>',
                )
                .join('') +
              '</div></div>',
          )
          .join('') || '<p class="pref">No eligible menus. Try another search.</p>';
  } catch (e) {
    notify(e.message);
  }
}
function end() {
  $('feed').scrollTop = $('feed').scrollHeight;
}
function answer(message = '', extra = '') {
  const a = document.createElement('div');
  a.className = 'answer';
  a.innerHTML =
    '<div class="msgheader"><img src="/logo.svg" alt="">Genie</div><div class="trace"></div><div class="copy">' +
    safe(message) +
    '</div><div class="actions">' +
    extra +
    '</div>';
  $('feed').append(a);
  end();
  return a;
}
async function say(message) {
  if (!message.trim() || busy) return;
  busy = true;
  $('send').disabled = true;
  show('chat');
  $('welcome')?.remove();
  const row = document.createElement('div');
  row.className = 'bubble';
  row.textContent = message;
  $('feed').append(row);
  $('feed')
    .querySelectorAll('.actions')
    .forEach((el) => el.replaceChildren());
  const a = answer('Looking into that…');
  const copy = a.querySelector('.copy');
  $('text').value = '';
  try {
    const stream = await route('chat', { message });
    copy.textContent = '';
    await events(stream, (event, d) => {
      if (event === 'tool')
        a.querySelector('.trace').insertAdjacentHTML(
          'beforeend',
          '<details><summary>' +
            safe(d.name) +
            ' · ' +
            safe(d.summary) +
            '</summary><pre>' +
            safe(JSON.stringify(d.args, null, 2)) +
            '</pre></details>',
        );
      if (event === 'delta') copy.textContent += d;
      if (event === 'failure') copy.textContent = d.message;
      if (event === 'done') {
        copy.textContent = d.message;
        renderCart(d.cart);
        const actions = a.querySelector('.actions');
        if (['preview', 'reconfirm'].includes(d.kind))
          actions.innerHTML =
            '<button class="primary" data-say="Yes">' +
            (d.kind === 'reconfirm' ? 'Confirm again' : 'Yes, place order') +
            '</button><button class="outline" data-say="No">Not now</button>';
        if (d.choices)
          actions.innerHTML = d.choices
            .map(
              (item, i) =>
                '<button class="choice" data-say="Option ' +
                (i + 1) +
                '">' +
                safe(item.name) +
                '<small>₹' +
                item.price +
                ' · ' +
                item.eta_minutes +
                ' min</small></button>',
            )
            .join('');
        if (d.kind === 'ordered')
          actions.innerHTML = '<button class="outline" data-tab="orders">Track order</button>';
        if (sound) {
          const voice = new SpeechSynthesisUtterance(d.message);
          voice.lang = 'en-IN';
          speechSynthesis.speak(voice);
        }
      }
      end();
    });
    await refresh();
  } catch (e) {
    copy.textContent = e.message;
  } finally {
    busy = false;
    $('send').disabled = false;
    end();
  }
}
function modal(type) {
  const p = me.profile,
    profile = type === 'profile',
    signup = type === 'signup';
  const select = (key, items) =>
    '<select name="' +
    key +
    '" class="field">' +
    items.map((x) => '<option ' + (p[key] === x ? 'selected' : '') + '>' + x + '</option>').join('') +
    '</select>';
  $('dialogTitle').textContent = profile ? 'Preferences' : signup ? 'Create an account' : 'Sign in';
  $('form').innerHTML =
    (profile
      ? '<label>City' +
        select('city', ['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune']) +
        '</label><label>Delivery label<input class="field" name="address" maxlength="160" required value="' +
        safe(p.address) +
        '"></label><small>Simulation only. Use a fictional label. ETA uses the city centre unless coordinates are supplied.</small><div class="row"><label>Latitude<input class="field" type="number" step="any" name="lat" value="' +
        p.lat +
        '"></label><label>Longitude<input class="field" type="number" name="lng" step="any" value="' +
        p.lng +
        '"></label></div><div class="row"><label>Diet' +
        select('diet', ['veg', 'nonveg', 'jain', 'eggetarian']) +
        '</label><label>Budget (₹)<input class="field" type="number" name="budget" required min="1" max="100000" value="' +
        p.budget +
        '"></label></div><label>Avoid allergens</label><div class="tags">' +
        ['peanut', 'tree_nut', 'dairy', 'egg', 'soy', 'gluten', 'shellfish']
          .map(
            (x) =>
              '<label><input type="checkbox" name="allergens" value="' +
              x +
              '" ' +
              (p.allergens.includes(x) ? 'checked' : '') +
              '>' +
              x.replace('_', ' ') +
              '</label>',
          )
          .join('') +
        '</div><small>Saving clears the cart. Always verify ingredients with the restaurant in real life.</small>'
      : '<label>Email<input class="field" name="email" type="email" required></label><label>Password<input class="field" name="password" type="password" minlength="10" maxlength="128" required></label><small>Use a demo password of at least 10 characters. Guest carts and orders do not transfer. ' +
        (signup ? 'Your current preferences will be copied.' : '') +
        '</small>') +
    '<div class="error"></div><button class="primary">' +
    (profile ? 'Save preferences' : signup ? 'Create account' : 'Sign in') +
    '</button>' +
    (!profile
      ? '<button type="button" class="link" id="toggle">' +
        (signup ? 'Already registered? Sign in' : 'Create a new account') +
        '</button>'
      : '');
  if (!profile) $('toggle').onclick = () => modal(signup ? 'login' : 'signup');
  else
    $('form').elements.city.onchange = () => {
      for (const k of ['lat', 'lng']) $('form').elements[k].value = '';
    };
  $('form').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target),
      data = Object.fromEntries(f);
    try {
      if (profile) {
        for (const k of ['lat', 'lng', 'budget']) {
          if (data[k] === '') delete data[k];
          else data[k] = Number(data[k]);
        }
        data.allergens = f.getAll('allergens');
        await api('profile', data, 'PUT');
      } else {
        token = (await api(type, { ...data, profile: p })).token;
        sessionStorage.setItem('twiggy', token);
      }
      $('modal').close();
      await init();
    } catch (e) {
      $('form').querySelector('.error').textContent = e.message;
    }
  };
  if (!$('modal').open) $('modal').showModal();
}
$('close').onclick = () => $('modal').close();
$('location').onclick = () => modal('profile');
$('login').onclick = async () => {
  if (!me.registered) return modal('login');
  await api('logout', {});
  sessionStorage.removeItem('twiggy');
  location.reload();
};
$('cartJump').onclick = () => $('cart').scrollIntoView({ behavior: 'smooth' });
$('composer').onsubmit = (e) => {
  e.preventDefault();
  say($('text').value);
};
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('button');
  if (!btn || busy) return;
  const d = btn.dataset;
  if (d.tab) show(d.tab);
  if (d.say) say(d.say);
  if (d.shop) browse('', d.shop);
  try {
    if (d.edit || d.add || d.cancel) {
      if (d.cancel) await api('orders/cancel', { order_id: d.cancel });
      else if (d.q === '0') await api('cart/remove', { dish_id: d.edit });
      else
        await api('cart', {
          dish_id: d.add || d.edit,
          mode: d.add ? 'add' : 'set',
          quantity: Number(d.q || 1),
        });
      $('feed')
        .querySelectorAll('.actions')
        .forEach((el) => el.replaceChildren());
      await refresh();
      notify(d.cancel ? 'Order cancelled' : 'Cart updated · ₹' + me.cart.total);
    }
  } catch (e) {
    notify(e.message);
  }
});
$('mic').innerHTML = icon('mic', 22);
$('send').innerHTML = icon('send', 21);
$('sound').innerHTML = icon('mute', 16);
$('cartTitle').innerHTML = icon('cart', 22) + 'Your cart';
$('safety').innerHTML = icon('check', 15);
$('sound').onclick = () => {
  if (!window.speechSynthesis) return notify('Speech is unavailable in this browser.');
  sound = !sound;
  if (!sound) speechSynthesis.cancel();
  $('sound').innerHTML = icon(sound ? 'sound' : 'mute', 16);
  notify(sound ? 'Spoken replies on' : 'Spoken replies off');
};
$('mic').onclick = () => {
  const Voice = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Voice) return notify('Voice input needs a supported browser such as Chrome.');
  const rec = new Voice();
  rec.lang = 'en-IN';
  rec.onresult = (e) => {
    $('text').value = e.results[0][0].transcript;
    $('text').focus();
  };
  rec.onstart = () => notify('Listening… Review your words before sending.');
  rec.onerror = () => notify('Voice input unavailable. Check microphone access.');
  rec.start();
};
init()
  .then(() => ($('send').disabled = false))
  .catch((e) => notify(e.message));

import { z } from 'zod';
import { parseProfile, requireThat, Problem } from './catalog.js';

const bytes = (s) => new TextEncoder().encode(s);
const hex = (b) => Array.from(new Uint8Array(b), (n) => n.toString(16).padStart(2, '0')).join('');
const digest = async (s) => hex(await crypto.subtle.digest('SHA-256', bytes(s)));
const fresh = () => hex(crypto.getRandomValues(new Uint8Array(32)));
async function passwordHash(password, salt) {
  const key = await crypto.subtle.importKey('raw', bytes(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: bytes(salt), iterations: 100000 },
    key,
    256,
  );
  return hex(bits);
}
const credentials = z.object({
  email: z.string().trim().email().max(180).toLowerCase(),
  password: z.string().min(10).max(128),
});
export async function session(db, mode, body) {
  const token = fresh(),
    hash = await digest(token);
  const guest = mode === 'eval/token',
    expires = Date.now() + (guest ? 24 : 168) * 3600000;
  const login = guest ? null : credentials.parse(body);
  if (mode === 'login') {
    const row = await db
      .prepare('SELECT id,password FROM users WHERE email=?')
      .bind(login.email)
      .first();
    const attempt = await passwordHash(login.password, row?.id || crypto.randomUUID());
    let diff = 0;
    for (let i = 0; i < 64; i++) diff |= attempt.charCodeAt(i) ^ (row?.password || '').charCodeAt(i);
    requireThat(row && diff === 0, 'Email or password is incorrect.');
    await db
      .prepare('UPDATE users SET token=?,expires=?,rev=rev+1 WHERE id=?')
      .bind(hash, expires, row.id)
      .run();
  } else {
    const profile = parseProfile(guest ? body : body.profile || body);
    const state = JSON.stringify({
      profile,
      lines: [],
      orders: [],
      preview: null,
      pending: null,
      choices: [],
    });
    const id = crypto.randomUUID();
    const result = await db
      .prepare('INSERT OR IGNORE INTO users(id,email,password,token,expires,state) VALUES(?,?,?,?,?,?)')
      .bind(
        id,
        login?.email ?? null,
        guest ? null : await passwordHash(login.password, id),
        hash,
        expires,
        state,
      )
      .run();
    requireThat(result.meta.changes === 1, 'Account unavailable. Try signing in.');
  }
  return { token };
}
export async function authenticate(db, req) {
  const raw = /^Bearer ([0-9a-f]{64})$/i.exec(req.headers.get('authorization') || '')?.[1];
  if (!raw) return null;
  const row = await db
    .prepare('SELECT id,state,rev,email FROM users WHERE token=? AND expires>?')
    .bind(await digest(raw), Date.now())
    .first();
  if (!row) return null;
  return {
    state: JSON.parse(row.state),
    registered: !!row.email,
    async commit(state) {
      const encoded = JSON.stringify(state);
      requireThat(encoded.length < 500000, 'Account storage full.');
      const result = await db
        .prepare('UPDATE users SET state=?,rev=rev+1 WHERE id=? AND rev=? AND expires>?')
        .bind(encoded, row.id, row.rev, Date.now())
        .run();
      if (result.meta.changes !== 1)
        throw new Problem('Cart changed in another session. Refresh and review again.');
      row.rev++;
      this.state = state;
    },
    async logout() {
      await db
        .prepare('UPDATE users SET expires=0,rev=rev+1 WHERE id=? AND rev=?')
        .bind(row.id, row.rev)
        .run();
    },
  };
}

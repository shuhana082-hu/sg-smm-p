import { Hono } from 'hono';
import { all, get, run, batch, now, round, getSetting, allSettings } from './db.js';
import * as auth from './auth.js';
import * as core from './core.js';

export const user = new Hono();
export const body = async (c) => { try { const b = await c.req.json(); return b && typeof b === 'object' ? b : {}; } catch { return {}; } };
export const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);

function publicUser(u) {
  return { id: u.id, username: u.username, email: u.email, balance: round(u.balance), spent: round(u.spent), role: u.role, currency: u.currency, api_key: u.api_key, ref_code: u.ref_code, discount: u.discount };
}
async function publicConfig() {
  const s = await allSettings();
  const methods = JSON.parse(s.payment_methods || '[]').filter((m) => m.enabled).map(({ id, name, currency, rate, min, instructions }) => ({ id, name, currency, rate, min, instructions }));
  return {
    site_name: s.site_name, tagline: s.tagline, whatsapp: s.whatsapp, support_email: s.support_email, currencies: JSON.parse(s.currencies || '{}'),
    registration: s.registration === '1', maintenance: s.maintenance === '1', min_deposit: Number(s.min_deposit), affiliate_percent: Number(s.affiliate_percent),
    affiliate_min_payout: Number(s.affiliate_min_payout), payment_methods: methods, home_title: s.home_title, home_text: s.home_text,
  };
}

user.get('/config', async (c) => c.json(await publicConfig()));

/* ---------- auth ---------- */
user.post('/register', async (c) => {
  const b = await body(c);
  if ((await getSetting('registration')) !== '1') throw new core.HttpError(403, 'Registration is closed');
  if (!(await auth.rateLimit(`reg:${auth.clientIp(c)}`, 10, 3600))) throw new core.HttpError(429, 'Too many attempts, try later');
  const username = str(b.username, 30), email = str(b.email, 120).toLowerCase(), password = String(b.password || '');
  if (!/^[A-Za-z0-9_.-]{3,30}$/.test(username)) throw core.bad('Username: 3-30 letters, numbers, . _ -');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw core.bad('Enter a valid email');
  if (password.length < 6) throw core.bad('Password must be at least 6 characters');
  if (await get('SELECT id FROM users WHERE username=? OR email=?', username, email)) throw core.bad('Username or email already registered');
  const ref = str(b.ref, 40);
  const referrer = ref ? (await get('SELECT id FROM users WHERE ref_code=?', ref))?.id || null : null;
  const first = !(await get('SELECT id FROM users LIMIT 1'));
  const r = await run('INSERT INTO users(username,email,password_hash,api_key,role,ref_code,referred_by,created_at,last_login) VALUES(?,?,?,?,?,?,?,?,?)',
    username, email, await auth.hashPassword(password, c.env), auth.newKey(16), first ? 'admin' : 'user', auth.newKey(5), referrer, now(), now());
  const u = await get('SELECT * FROM users WHERE id=?', r.lastInsertRowid);
  await auth.setSession(c, u);
  return c.json({ user: publicUser(u) });
});

user.post('/login', async (c) => {
  const b = await body(c);
  const id = str(b.username, 120);
  if (!(await auth.rateLimit(`login:ip:${auth.clientIp(c)}`, 15, 600)) || !(await auth.rateLimit(`login:u:${id.toLowerCase()}`, 8, 600))) throw new core.HttpError(429, 'Too many attempts, try again in a few minutes');
  const u = await get('SELECT * FROM users WHERE username=? OR email=?', id, id);
  if (!u || !(await auth.verifyPassword(String(b.password || ''), u.password_hash))) throw new core.HttpError(401, 'Wrong username or password');
  if (u.status !== 'active') throw new core.HttpError(403, 'This account is disabled');
  await run('UPDATE users SET last_login=? WHERE id=?', now(), u.id);
  await auth.setSession(c, u);
  return c.json({ user: publicUser(u) });
});
user.post('/logout', (c) => { auth.clearSession(c); return c.json({ ok: true }); });

user.use('*', auth.requireUser);

user.get('/me', async (c) => {
  const u = c.get('user');
  const unread = (await get('SELECT COUNT(*) n FROM tickets WHERE user_id=? AND user_unread=1', u.id)).n;
  return c.json({ user: publicUser(u), unread_tickets: unread });
});
user.post('/me/password', async (c) => {
  const u = c.get('user'), b = await body(c);
  if (!(await auth.verifyPassword(String(b.current || ''), u.password_hash))) throw core.bad('Current password is incorrect');
  if (String(b.next || '').length < 6) throw core.bad('New password must be at least 6 characters');
  await run('UPDATE users SET password_hash=? WHERE id=?', await auth.hashPassword(String(b.next), c.env), u.id);
  await auth.setSession(c, await get('SELECT * FROM users WHERE id=?', u.id));
  return c.json({ ok: true });
});
user.post('/me/currency', async (c) => {
  const b = await body(c), cur = str(b.currency, 8);
  if (!JSON.parse((await getSetting('currencies')) || '{}')[cur]) throw core.bad('Unsupported currency');
  await run('UPDATE users SET currency=? WHERE id=?', cur, c.get('user').id);
  return c.json({ ok: true });
});
user.post('/me/api-key', async (c) => {
  const k = auth.newKey(16);
  await run('UPDATE users SET api_key=? WHERE id=?', k, c.get('user').id);
  return c.json({ api_key: k });
});

/* ---------- catalog ---------- */
user.get('/catalog', async (c) => {
  const u = c.get('user');
  const cats = await all("SELECT id,name,platform FROM categories WHERE status='active' ORDER BY sort, id");
  const services = await all("SELECT s.* FROM services s JOIN categories c ON c.id=s.category_id WHERE s.status='active' AND c.status='active' ORDER BY s.sort, s.id");
  return c.json({ categories: cats, services: services.map((s) => core.serviceForUser(s, u)) });
});

/* ---------- orders ---------- */
user.post('/orders', async (c) => {
  const u = c.get('user'), b = await body(c);
  if (!(await auth.rateLimit(`ord:${u.id}`, 60, 60))) throw new core.HttpError(429, 'Slow down a little');
  const r = await core.placeOrder({ userId: u.id, serviceId: parseInt(b.service, 10), link: b.link, quantity: b.quantity, comments: b.comments, runs: b.runs, interval: b.interval });
  if (r.drip) c.executionCtx.waitUntil(core.runDripfeeds().catch(() => {}));
  return c.json(r);
});
user.post('/orders/bulk', async (c) => {
  const u = c.get('user'), b = await body(c);
  const lines = String(b.orders || '').replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.length) throw core.bad('Paste at least one line');
  if (lines.length > 25) throw core.bad('Maximum 25 orders per batch');
  const results = [];
  for (const [i, line] of lines.entries()) {
    const parts = line.split('|').map((x) => x.trim());
    if (parts.length < 3) { results.push({ line: i + 1, error: 'Format: service_id|quantity|link' }); continue; }
    try { const r = await core.placeOrder({ userId: u.id, serviceId: parseInt(parts[0], 10), quantity: parts[1], link: parts[2] }); results.push({ line: i + 1, order: r.order, charge: r.charge }); }
    catch (e) { results.push({ line: i + 1, error: e.message }); }
  }
  return c.json({ results });
});
user.get('/orders', async (c) => {
  const u = c.get('user'), q = c.req.query();
  const page = Math.max(parseInt(q.page, 10) || 1, 1), per = 20;
  const where = ['o.user_id=?', 'o.parent_id IS NULL'], args = [u.id];
  if (q.status && q.status !== 'All') { where.push('o.status=?'); args.push(String(q.status)); }
  const s = str(q.q, 100);
  if (s) { where.push('(CAST(o.id AS TEXT)=? OR o.link LIKE ?)'); args.push(s, `%${s}%`); }
  const total = (await get(`SELECT COUNT(*) n FROM orders o WHERE ${where.join(' AND ')}`, ...args)).n;
  const rows = await all(`SELECT o.id,o.link,o.quantity,o.charge,o.start_count,o.remains,o.status,o.created_at,o.is_dripfeed,o.runs,o.runs_done,o.note,s.name AS service,s.id AS service_id,s.refill,s.cancel
    FROM orders o JOIN services s ON s.id=o.service_id WHERE ${where.join(' AND ')} ORDER BY o.id DESC LIMIT ${per} OFFSET ${(page - 1) * per}`, ...args);
  return c.json({ rows, total, page, pages: Math.ceil(total / per) });
});
user.post('/orders/:id/refill', async (c) => c.json({ refill: await core.requestRefill(c.get('user').id, parseInt(c.req.param('id'), 10)) }));
user.post('/orders/:id/cancel', async (c) => c.json(await core.cancelOrder(c.get('user').id, parseInt(c.req.param('id'), 10))));
user.get('/refills', async (c) => c.json({ rows: await all('SELECT r.id,r.order_id,r.status,r.created_at,s.name AS service,o.link FROM refills r JOIN orders o ON o.id=r.order_id JOIN services s ON s.id=o.service_id WHERE r.user_id=? ORDER BY r.id DESC LIMIT 200', c.get('user').id) }));
user.get('/dripfeeds', async (c) => c.json({ rows: await all('SELECT o.id,o.link,o.quantity,o.charge,o.runs,o.runs_done,o.interval_min,o.next_run,o.status,o.created_at,s.name AS service FROM orders o JOIN services s ON s.id=o.service_id WHERE o.user_id=? AND o.is_dripfeed=1 AND o.parent_id IS NULL ORDER BY o.id DESC LIMIT 200', c.get('user').id) }));

/* ---------- funds ---------- */
user.get('/funds', async (c) => {
  const id = c.get('user').id;
  return c.json({
    rows: await all('SELECT id,method,amount,local_amount,local_currency,txn_id,status,note,created_at FROM funds WHERE user_id=? ORDER BY id DESC LIMIT 100', id),
    transactions: await all('SELECT kind,amount,balance_after,ref,created_at FROM transactions WHERE user_id=? ORDER BY id DESC LIMIT 100', id),
  });
});
user.post('/funds', async (c) => {
  const u = c.get('user'), b = await body(c);
  const methods = JSON.parse((await getSetting('payment_methods')) || '[]');
  const m = methods.find((x) => x.id === b.method && x.enabled);
  if (!m) throw core.bad('Select a payment method');
  const local = Number(b.amount);
  if (!(local > 0)) throw core.bad('Enter a valid amount');
  const usd = round(local / (m.rate || 1), 4);
  const min = Math.max(Number(m.min) || 0, Number(await getSetting('min_deposit')) || 0);
  if (usd + 1e-9 < min) throw core.bad(`Minimum deposit is $${min}`);
  const txn = str(b.txn_id, 80);
  if (!txn) throw core.bad('Transaction ID is required');
  if (await get('SELECT id FROM funds WHERE txn_id=? AND method=?', txn, m.name)) throw core.bad('This transaction ID was already submitted');
  if ((await get("SELECT COUNT(*) n FROM funds WHERE user_id=? AND status='Pending'", u.id)).n >= 5) throw core.bad('You have too many pending payments');
  const t = now();
  await run('INSERT INTO funds(user_id,method,amount,local_amount,local_currency,txn_id,sender,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)', u.id, m.name, usd, local, m.currency, txn, str(b.sender, 60), 'Pending', t, t);
  return c.json({ ok: true, usd });
});
user.post('/coupon', async (c) => {
  const u = c.get('user'), b = await body(c);
  if (!(await auth.rateLimit(`cp:${u.id}`, 10, 600))) throw new core.HttpError(429, 'Too many attempts');
  return c.json({ amount: await core.redeemCoupon(u.id, b.code) });
});
user.get('/coupon', async (c) => c.json({ rows: await all('SELECT c.code, u.amount, u.created_at FROM coupon_uses u JOIN coupons c ON c.id=u.coupon_id WHERE u.user_id=? ORDER BY u.id DESC LIMIT 100', c.get('user').id) }));

/* ---------- tickets ---------- */
user.get('/tickets', async (c) => c.json({ rows: await all('SELECT id,subject,status,user_unread,created_at,updated_at FROM tickets WHERE user_id=? ORDER BY updated_at DESC LIMIT 100', c.get('user').id) }));
user.post('/tickets', async (c) => {
  const u = c.get('user'), b = await body(c);
  const subject = str(b.subject, 120), text = str(b.message, 5000);
  if (!subject || !text) throw core.bad('Subject and message are required');
  if (!(await auth.rateLimit(`tk:${u.id}`, 5, 3600))) throw new core.HttpError(429, 'Too many tickets, try later');
  const t = now();
  const r = await run('INSERT INTO tickets(user_id,subject,status,admin_unread,created_at,updated_at) VALUES(?,?,?,?,?,?)', u.id, subject, 'Open', 1, t, t);
  await run('INSERT INTO ticket_messages(ticket_id,author,body,created_at) VALUES(?,?,?,?)', r.lastInsertRowid, 'user', text, t);
  return c.json({ id: r.lastInsertRowid });
});
user.get('/tickets/:id', async (c) => {
  const t = await get('SELECT * FROM tickets WHERE id=? AND user_id=?', parseInt(c.req.param('id'), 10), c.get('user').id);
  if (!t) throw new core.HttpError(404, 'Ticket not found');
  await run('UPDATE tickets SET user_unread=0 WHERE id=?', t.id);
  return c.json({ ticket: t, messages: await all('SELECT author,body,created_at FROM ticket_messages WHERE ticket_id=? ORDER BY id', t.id) });
});
user.post('/tickets/:id/reply', async (c) => {
  const u = c.get('user'), b = await body(c);
  const t = await get('SELECT * FROM tickets WHERE id=? AND user_id=?', parseInt(c.req.param('id'), 10), u.id);
  if (!t) throw new core.HttpError(404, 'Ticket not found');
  const text = str(b.message, 5000);
  if (!text) throw core.bad('Write a message');
  if (!(await auth.rateLimit(`tr:${u.id}`, 20, 600))) throw new core.HttpError(429, 'Too many messages');
  await run('INSERT INTO ticket_messages(ticket_id,author,body,created_at) VALUES(?,?,?,?)', t.id, 'user', text, now());
  await run("UPDATE tickets SET status='Open', admin_unread=1, updated_at=? WHERE id=?", now(), t.id);
  return c.json({ ok: true });
});

/* ---------- affiliates & updates ---------- */
user.get('/affiliates', async (c) => {
  const u = c.get('user');
  return c.json({ ref_code: u.ref_code, percent: Number(await getSetting('affiliate_percent')), balance: round(u.aff_balance), earned: round(u.aff_earned), min_payout: Number(await getSetting('affiliate_min_payout')), referrals: await all('SELECT username, created_at FROM users WHERE referred_by=? ORDER BY id DESC LIMIT 200', u.id) });
});
user.post('/affiliates/payout', async (c) => {
  const u = c.get('user');
  const min = Number(await getSetting('affiliate_min_payout')) || 0;
  const fresh = await get('SELECT aff_balance FROM users WHERE id=?', u.id);
  if (fresh.aff_balance <= 0 || fresh.aff_balance < min) throw core.bad(`Minimum payout is $${min}`);
  // guarded: only the request that zeroes the balance gets paid
  const won = await run('UPDATE users SET aff_balance=0 WHERE id=? AND aff_balance=?', u.id, fresh.aff_balance);
  if (!won.changes) throw core.bad('Payout already processed');
  await core.creditUser(u.id, fresh.aff_balance, 'affiliate', null);
  return c.json({ amount: round(fresh.aff_balance) });
});
user.get('/updates', async (c) => c.json({ rows: await all('SELECT id,kind,title,body,created_at FROM updates ORDER BY id DESC LIMIT 100') }));

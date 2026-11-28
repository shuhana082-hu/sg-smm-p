// Standard SMM panel API v2 (key based, no cookies).
import { Hono } from 'hono';
import { all, get, round } from './db.js';
import * as auth from './auth.js';
import * as core from './core.js';

export const apiv2 = new Hono();
const fmt = (n) => String(round(n, 5));
const orderView = (o) => ({ charge: fmt(o.charge), start_count: String(o.start_count ?? 0), status: o.status, remains: String(o.remains ?? 0), currency: 'USD' });
const ids = (v, max = 100) => String(v || '').split(',').map((x) => parseInt(x, 10)).filter(Boolean).slice(0, max);

async function params(c) {
  const out = { ...c.req.query() };
  const ct = c.req.header('content-type') || '';
  try {
    if (ct.includes('application/json')) Object.assign(out, await c.req.json());
    else if (c.req.method === 'POST') Object.assign(out, Object.fromEntries(new URLSearchParams(await c.req.text())));
  } catch { /* ignore */ }
  return out;
}

async function handle(c) {
  const p = await params(c);
  if (!auth.softLimit(`api:${auth.clientIp(c)}`, 300, 60)) return c.json({ error: 'Rate limit exceeded' }, 429);
  const user = p.key ? await get('SELECT * FROM users WHERE api_key=?', String(p.key)) : null;
  if (!user || user.status !== 'active') return c.json({ error: 'Invalid API key' });
  try {
    switch (String(p.action)) {
      case 'services': {
        const rows = await all("SELECT s.* FROM services s JOIN categories c ON c.id=s.category_id WHERE s.status='active' AND c.status='active' ORDER BY c.sort, c.id, s.sort, s.id");
        const cat = new Map((await all('SELECT id,name FROM categories')).map((x) => [x.id, x.name]));
        return c.json(rows.map((s) => ({ service: s.id, name: s.name, type: s.type, category: cat.get(s.category_id), rate: fmt(core.serviceForUser(s, user).rate), min: String(s.min), max: String(s.max), refill: !!s.refill, cancel: !!s.cancel, dripfeed: !!s.dripfeed })));
      }
      case 'balance': return c.json({ balance: fmt(user.balance), currency: 'USD' });
      case 'add': {
        const r = await core.placeOrder({ userId: user.id, serviceId: parseInt(p.service, 10), link: p.link, quantity: p.quantity, comments: p.comments, runs: p.runs, interval: p.interval });
        if (r.drip) c.executionCtx.waitUntil(core.runDripfeeds().catch(() => {}));
        return c.json({ order: r.order });
      }
      case 'status': {
        if (p.orders) {
          const out = {};
          for (const id of ids(p.orders)) { const o = await get('SELECT * FROM orders WHERE id=? AND user_id=?', id, user.id); out[id] = o ? orderView(o) : { error: 'Incorrect order ID' }; }
          return c.json(out);
        }
        const o = await get('SELECT * FROM orders WHERE id=? AND user_id=?', parseInt(p.order, 10), user.id);
        return c.json(o ? orderView(o) : { error: 'Incorrect order ID' });
      }
      case 'refill': {
        const list = p.orders ? ids(p.orders) : [parseInt(p.order, 10)];
        const out = [];
        for (const id of list) { try { out.push({ order: id, refill: await core.requestRefill(user.id, id) }); } catch (e) { out.push({ order: id, refill: { error: e.message } }); } }
        return c.json(p.orders ? out : (out[0].refill.error ? { error: out[0].refill.error } : { refill: out[0].refill }));
      }
      case 'refill_status': {
        const list = p.refills ? ids(p.refills) : [parseInt(p.refill, 10)];
        const out = [];
        for (const id of list) { const r = await get('SELECT status FROM refills WHERE id=? AND user_id=?', id, user.id); out.push({ refill: id, status: r ? r.status : { error: 'Refill not found' } }); }
        return c.json(p.refills ? out : (out[0].status.error ? { error: out[0].status.error } : { status: out[0].status }));
      }
      case 'cancel': {
        const out = [];
        for (const id of ids(p.orders)) { try { await core.cancelOrder(user.id, id); out.push({ order: id, cancel: 1 }); } catch (e) { out.push({ order: id, cancel: { error: e.message } }); } }
        return c.json(out);
      }
      default: return c.json({ error: 'Incorrect action' });
    }
  } catch (e) {
    if (!(e instanceof core.HttpError)) console.error('[api]', e);
    return c.json({ error: e.status ? e.message : 'Server error' });
  }
}
apiv2.post('/', handle);
apiv2.get('/', handle);

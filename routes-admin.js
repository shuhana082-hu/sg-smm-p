import { Hono } from 'hono';
import { all, get, run, batch, now, round, getSetting, setSetting, allSettings } from './db.js';
import * as auth from './auth.js';
import * as core from './core.js';
import * as provider from './provider.js';
import { body, str } from './routes-user.js';

export const admin = new Hono();
admin.use('*', auth.requireAdmin);

const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const flag = (v) => (v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0);
const chunk = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };
const idParam = (c) => parseInt(c.req.param('id'), 10);

const PLATFORMS = [
  ['instagram', /insta|\big\b/i], ['facebook', /facebook|\bfb\b/i], ['youtube', /youtube|\byt\b/i], ['twitter', /twitter|\bx\b[ -]|\bx\.com|tweet/i],
  ['spotify', /spotify/i], ['tiktok', /tik ?tok/i], ['telegram', /telegram|\btg\b/i], ['linkedin', /linkedin/i], ['discord', /discord/i],
  ['website', /website|traffic|visitors|seo|web ?site/i],
];
const detectPlatform = (name) => (PLATFORMS.find(([, re]) => re.test(name)) || ['others'])[0];
const TYPES = ['Default', 'Package', 'Custom Comments'];
function mapType(t) {
  const v = String(t || 'Default').toLowerCase();
  return v === 'default' ? 'Default' : v === 'package' ? 'Package' : v === 'custom comments' ? 'Custom Comments' : null;
}

admin.get('/stats', async (c) => {
  const day = now() - 86400;
  const [users, orders, today, pending, rev, cost, pf, ot, svc, provs, recent] = await Promise.all([
    get('SELECT COUNT(*) n FROM users'),
    get('SELECT COUNT(*) n FROM orders WHERE parent_id IS NULL'),
    get('SELECT COUNT(*) n FROM orders WHERE parent_id IS NULL AND created_at>=?', day),
    get("SELECT COUNT(*) n FROM orders WHERE parent_id IS NULL AND status IN ('Pending','Processing','In progress')"),
    get('SELECT COALESCE(SUM(charge-refunded),0) r FROM orders WHERE parent_id IS NULL'),
    get('SELECT COALESCE(SUM(cost),0) c FROM orders'),
    get("SELECT COUNT(*) n FROM funds WHERE status='Pending'"),
    get("SELECT COUNT(*) n FROM tickets WHERE admin_unread=1 AND status<>'Closed'"),
    get("SELECT COUNT(*) n FROM services WHERE status='active'"),
    all('SELECT id,name,balance,currency,status FROM providers'),
    all('SELECT o.id,o.charge,o.status,o.created_at,u.username,s.name AS service FROM orders o JOIN users u ON u.id=o.user_id JOIN services s ON s.id=o.service_id WHERE o.parent_id IS NULL ORDER BY o.id DESC LIMIT 8'),
  ]);
  return c.json({ users: users.n, orders: orders.n, orders_today: today.n, pending_orders: pending.n, revenue: round(rev.r), cost: round(cost.c), pending_funds: pf.n, open_tickets: ot.n, services: svc.n, providers: provs, recent_orders: recent });
});

/* ---------- providers ---------- */
const maskKey = (k) => (k.length > 8 ? `${k.slice(0, 4)}${'*'.repeat(Math.max(k.length - 8, 4))}${k.slice(-4)}` : '****');
admin.get('/providers', async (c) => {
  const rows = await all('SELECT p.*, (SELECT COUNT(*) FROM services s WHERE s.provider_id=p.id) AS services FROM providers p ORDER BY p.id');
  return c.json({ rows: rows.map((p) => ({ ...p, api_key: maskKey(p.api_key) })) });
});
admin.post('/providers', async (c) => {
  const b = await body(c);
  const name = str(b.name, 60), url = str(b.api_url, 300), key = str(b.api_key, 200);
  if (!name || !url || !key) throw core.bad('Name, API URL and API key are required');
  try { const u = new URL(url); if (!/^https?:$/.test(u.protocol)) throw 0; } catch { throw core.bad('API URL must be a valid http(s) URL'); }
  let balance = null, currency = null;
  try { const r = await provider.balance({ name, api_url: url, api_key: key }); balance = parseFloat(r.balance); currency = r.currency || null; }
  catch (e) { if (b.force !== true) throw core.bad(`Could not connect to provider: ${e.message}`); }
  const r = await run('INSERT INTO providers(name,api_url,api_key,balance,currency,rate_multiplier,status,created_at) VALUES(?,?,?,?,?,?,?,?)', name, url, key, balance, currency, num(b.rate_multiplier, 1) || 1, 'active', now());
  return c.json({ id: r.lastInsertRowid, balance, currency });
});
admin.put('/providers/:id', async (c) => {
  const b = await body(c);
  const p = await get('SELECT * FROM providers WHERE id=?', idParam(c));
  if (!p) throw new core.HttpError(404, 'Not found');
  const key = b.api_key && !String(b.api_key).includes('*') ? str(b.api_key, 200) : p.api_key;
  await run('UPDATE providers SET name=?, api_url=?, api_key=?, rate_multiplier=?, status=? WHERE id=?', str(b.name, 60) || p.name, str(b.api_url, 300) || p.api_url, key, num(b.rate_multiplier, p.rate_multiplier) || 1, b.status === 'disabled' ? 'disabled' : 'active', p.id);
  return c.json({ ok: true });
});
admin.delete('/providers/:id', async (c) => {
  const id = idParam(c);
  await batch([["UPDATE services SET status='disabled' WHERE provider_id=?", id], ['DELETE FROM providers WHERE id=?', id]]);
  return c.json({ ok: true });
});
admin.post('/providers/:id/test', async (c) => {
  const p = await get('SELECT * FROM providers WHERE id=?', idParam(c));
  if (!p) throw new core.HttpError(404, 'Not found');
  try {
    const b = await provider.balance(p);
    await run('UPDATE providers SET balance=?, currency=? WHERE id=?', parseFloat(b.balance), b.currency || null, p.id);
    return c.json({ balance: parseFloat(b.balance), currency: b.currency });
  } catch (e) { throw core.bad(e.message); }
});
admin.get('/providers/:id/services', async (c) => {
  const p = await get('SELECT * FROM providers WHERE id=?', idParam(c));
  if (!p) throw new core.HttpError(404, 'Not found');
  let list;
  try { list = await provider.services(p); } catch (e) { throw core.bad(e.message); }
  if (!Array.isArray(list)) throw core.bad('Unexpected provider response');
  const have = new Set((await all('SELECT provider_service FROM services WHERE provider_id=?', p.id)).map((r) => r.provider_service));
  return c.json({ rows: list.map((s) => ({ service: String(s.service), name: s.name, type: s.type, category: s.category, rate: Number(s.rate), min: Number(s.min), max: Number(s.max), refill: flag(s.refill), cancel: flag(s.cancel), dripfeed: flag(s.dripfeed), imported: have.has(String(s.service)), supported: !!mapType(s.type) })) });
});
admin.post('/providers/:id/import', async (c) => {
  const b = await body(c);
  const p = await get('SELECT * FROM providers WHERE id=?', idParam(c));
  if (!p) throw new core.HttpError(404, 'Not found');
  const markup = num(b.markup, num(await getSetting('default_markup'), 30));
  const wanted = Array.isArray(b.services) ? new Set(b.services.map(String)) : null;
  const catsWanted = Array.isArray(b.categories) ? new Set(b.categories) : null;
  let list;
  try { list = await provider.services(p); } catch (e) { throw core.bad(e.message); }
  if (!Array.isArray(list)) throw core.bad('Unexpected provider response');
  const have = new Set((await all('SELECT provider_service FROM services WHERE provider_id=?', p.id)).map((r) => r.provider_service));
  let skipped = 0, unsupported = 0;
  const todo = [];
  for (const s of list) {
    const sid = String(s.service);
    if (wanted && !wanted.has(sid)) continue;
    if (catsWanted && !catsWanted.has(s.category)) continue;
    const type = mapType(s.type);
    if (!type) { unsupported++; continue; }
    if (have.has(sid)) { skipped++; continue; }
    todo.push({ s, sid, type, cname: str(s.category || 'Uncategorized', 150) });
  }
  // categories (batched), then services (batched)
  const existing = new Map((await all('SELECT id,name FROM categories')).map((x) => [x.name, x.id]));
  const newCats = [...new Set(todo.map((t) => t.cname))].filter((n) => !existing.has(n));
  for (const part of chunk(newCats, 50)) await batch(part.map((n) => ['INSERT INTO categories(name,platform,sort) VALUES(?,?,0)', n, detectPlatform(n)]));
  const catIds = new Map((await all('SELECT id,name FROM categories')).map((x) => [x.name, x.id]));
  const t = now();
  for (const part of chunk(todo, 40)) {
    await batch(part.map(({ s, sid, type, cname }) => {
      const prate = num(s.rate);
      return [`INSERT OR IGNORE INTO services(category_id,name,description,type,rate,min,max,package_qty,provider_id,provider_service,provider_rate,markup,refill,cancel,dripfeed,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        catIds.get(cname), str(s.name, 250), str(s.desc || s.description || '', 2000), type, round(prate * p.rate_multiplier * (1 + markup / 100), 4), parseInt(s.min, 10) || 1, parseInt(s.max, 10) || 1000000,
        type === 'Package' ? Math.max(parseInt(s.min, 10) || 1, 1) : null, p.id, sid, prate, markup, flag(s.refill), flag(s.cancel), flag(s.dripfeed), t];
    }));
  }
  return c.json({ added: todo.length, skipped, unsupported });
});
admin.post('/providers/:id/sync', async (c) => {
  const p = await get('SELECT * FROM providers WHERE id=?', idParam(c));
  if (!p) throw new core.HttpError(404, 'Not found');
  let list;
  try { list = await provider.services(p); } catch (e) { throw core.bad(e.message); }
  const map = new Map(list.map((s) => [String(s.service), s]));
  const defMarkup = num(await getSetting('default_markup'), 30);
  const ops = []; let changed = 0, disabled = 0;
  for (const s of await all('SELECT * FROM services WHERE provider_id=?', p.id)) {
    const ps = map.get(s.provider_service);
    if (!ps) { if (s.status === 'active') { ops.push(["UPDATE services SET status='disabled' WHERE id=?", s.id]); disabled++; } continue; }
    const prate = num(ps.rate);
    if (Math.abs(prate - s.provider_rate) > 1e-9 || s.min !== parseInt(ps.min, 10) || s.max !== parseInt(ps.max, 10)) {
      const m = s.markup ?? defMarkup;
      ops.push(['UPDATE services SET provider_rate=?, rate=?, min=?, max=?, refill=?, cancel=?, dripfeed=? WHERE id=?', prate, round(prate * p.rate_multiplier * (1 + m / 100), 4), parseInt(ps.min, 10) || s.min, parseInt(ps.max, 10) || s.max, flag(ps.refill), flag(ps.cancel), flag(ps.dripfeed), s.id]);
      changed++;
    }
  }
  for (const part of chunk(ops, 50)) await batch(part);
  if (changed || disabled) await run('INSERT INTO updates(kind,title,body,created_at) VALUES(?,?,?,?)', 'services', 'Service prices synchronised', `${changed} service(s) updated, ${disabled} disabled.`, now());
  return c.json({ changed, disabled });
});

/* ---------- categories ---------- */
admin.get('/categories', async (c) => c.json({ rows: await all('SELECT c.*, (SELECT COUNT(*) FROM services s WHERE s.category_id=c.id) AS services FROM categories c ORDER BY c.sort, c.id') }));
admin.post('/categories', async (c) => {
  const b = await body(c), name = str(b.name, 150);
  if (!name) throw core.bad('Name is required');
  const r = await run('INSERT INTO categories(name,platform,sort,status) VALUES(?,?,?,?)', name, str(b.platform, 20) || detectPlatform(name), parseInt(b.sort, 10) || 0, b.status === 'disabled' ? 'disabled' : 'active');
  return c.json({ id: r.lastInsertRowid });
});
admin.put('/categories/:id', async (c) => {
  const b = await body(c);
  const cat = await get('SELECT * FROM categories WHERE id=?', idParam(c));
  if (!cat) throw new core.HttpError(404, 'Not found');
  await run('UPDATE categories SET name=?, platform=?, sort=?, status=? WHERE id=?', str(b.name, 150) || cat.name, str(b.platform, 20) || cat.platform, parseInt(b.sort, 10) || 0, b.status === 'disabled' ? 'disabled' : 'active', cat.id);
  return c.json({ ok: true });
});
admin.delete('/categories/:id', async (c) => {
  const id = idParam(c);
  if (await get('SELECT 1 x FROM orders o JOIN services s ON s.id=o.service_id WHERE s.category_id=? LIMIT 1', id)) {
    await run("UPDATE categories SET status='disabled' WHERE id=?", id);
    return c.json({ ok: true, disabled: true });
  }
  await run('DELETE FROM categories WHERE id=?', id);
  return c.json({ ok: true });
});

/* ---------- services & packages ---------- */
async function serviceFields(b, existing) {
  const type = TYPES.includes(b.type) ? b.type : existing?.type || 'Default';
  const f = {
    category_id: parseInt(b.category_id, 10) || existing?.category_id,
    name: str(b.name, 250) || existing?.name,
    description: b.description !== undefined ? str(b.description, 3000) : existing?.description || '',
    type, rate: round(num(b.rate, existing?.rate ?? 0), 4),
    min: parseInt(b.min, 10) || existing?.min || 10, max: parseInt(b.max, 10) || existing?.max || 10000,
    package_qty: type === 'Package' ? parseInt(b.package_qty, 10) || existing?.package_qty || null : null,
    provider_id: b.provider_id === '' || b.provider_id === null ? null : (b.provider_id !== undefined ? parseInt(b.provider_id, 10) || null : existing?.provider_id ?? null),
    provider_service: b.provider_service !== undefined ? (str(b.provider_service, 40) || null) : existing?.provider_service ?? null,
    provider_rate: round(num(b.provider_rate, existing?.provider_rate ?? 0), 4),
    refill: b.refill !== undefined ? flag(b.refill) : existing?.refill ?? 0, cancel: b.cancel !== undefined ? flag(b.cancel) : existing?.cancel ?? 0, dripfeed: b.dripfeed !== undefined ? flag(b.dripfeed) : existing?.dripfeed ?? 0,
    avg_time: b.avg_time !== undefined ? str(b.avg_time, 60) : existing?.avg_time || '', badge: b.badge !== undefined ? str(b.badge, 20) : existing?.badge || '',
    sort: b.sort !== undefined ? parseInt(b.sort, 10) || 0 : existing?.sort ?? 0, status: b.status ? (b.status === 'disabled' ? 'disabled' : 'active') : existing?.status || 'active',
  };
  if (!f.category_id || !(await get('SELECT id FROM categories WHERE id=?', f.category_id))) throw core.bad('Select a category');
  if (!f.name) throw core.bad('Name is required');
  if (f.rate < 0) throw core.bad('Invalid price');
  if (f.type === 'Package') { if (!f.package_qty) throw core.bad('Package quantity is required'); f.min = f.max = f.package_qty; }
  if (f.max < f.min) throw core.bad('Max must be >= Min');
  if (f.provider_id && !f.provider_service) throw core.bad('Provider service ID is required when a provider is selected');
  return f;
}
admin.get('/services', async (c) => {
  const q = c.req.query();
  const where = ['1=1'], args = [];
  if (q.category) { where.push('s.category_id=?'); args.push(parseInt(q.category, 10)); }
  if (q.provider) { if (q.provider === 'manual') where.push('s.provider_id IS NULL'); else { where.push('s.provider_id=?'); args.push(parseInt(q.provider, 10)); } }
  if (q.status) { where.push('s.status=?'); args.push(String(q.status)); }
  if (q.type) { where.push('s.type=?'); args.push(String(q.type)); }
  const s = str(q.q, 80);
  if (s) { where.push('(s.name LIKE ? OR CAST(s.id AS TEXT)=? OR s.provider_service=?)'); args.push(`%${s}%`, s, s); }
  const page = Math.max(parseInt(q.page, 10) || 1, 1), per = 50;
  const total = (await get(`SELECT COUNT(*) n FROM services s WHERE ${where.join(' AND ')}`, ...args)).n;
  const rows = await all(`SELECT s.*, c.name AS category, p.name AS provider FROM services s JOIN categories c ON c.id=s.category_id LEFT JOIN providers p ON p.id=s.provider_id WHERE ${where.join(' AND ')} ORDER BY c.sort, c.id, s.sort, s.id LIMIT ${per} OFFSET ${(page - 1) * per}`, ...args);
  return c.json({ rows, total, page, pages: Math.ceil(total / per) });
});
const SVC_COLS = 'category_id,name,description,type,rate,min,max,package_qty,provider_id,provider_service,provider_rate,refill,cancel,dripfeed,avg_time,badge,sort,status';
admin.post('/services', async (c) => {
  const f = await serviceFields(await body(c));
  const r = await run(`INSERT INTO services(${SVC_COLS},created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, f.category_id, f.name, f.description, f.type, f.rate, f.min, f.max, f.package_qty, f.provider_id, f.provider_service, f.provider_rate, f.refill, f.cancel, f.dripfeed, f.avg_time, f.badge, f.sort, f.status, now());
  return c.json({ id: r.lastInsertRowid });
});
admin.put('/services/:id', async (c) => {
  const s = await get('SELECT * FROM services WHERE id=?', idParam(c));
  if (!s) throw new core.HttpError(404, 'Not found');
  const f = await serviceFields(await body(c), s);
  await run(`UPDATE services SET ${SVC_COLS.split(',').map((k) => `${k}=?`).join(',')} WHERE id=?`, f.category_id, f.name, f.description, f.type, f.rate, f.min, f.max, f.package_qty, f.provider_id, f.provider_service, f.provider_rate, f.refill, f.cancel, f.dripfeed, f.avg_time, f.badge, f.sort, f.status, s.id);
  return c.json({ ok: true });
});
admin.post('/services/bulk', async (c) => {
  const b = await body(c);
  const ids = (b.ids || []).map((x) => parseInt(x, 10)).filter(Boolean);
  if (!ids.length) throw core.bad('Select services first');
  const act = b.action;
  let n = 0;
  const val = num(b.value, NaN);
  if (['markup', 'price_percent'].includes(act) && !Number.isFinite(val)) throw core.bad('Enter a percentage');
  if (act === 'move' && !(await get('SELECT id FROM categories WHERE id=?', parseInt(b.value, 10)))) throw core.bad('Choose a category');
  if (!['enable', 'disable', 'markup', 'price_percent', 'move', 'delete'].includes(act)) throw core.bad('Unknown action');
  for (const part of chunk(ids, 80)) {
    const ph = part.map(() => '?').join(',');
    if (act === 'enable' || act === 'disable') n += (await run(`UPDATE services SET status=? WHERE id IN (${ph})`, act === 'enable' ? 'active' : 'disabled', ...part)).changes;
    else if (act === 'price_percent') n += (await run(`UPDATE services SET rate = ROUND(rate * (1 + ? / 100.0), 4) WHERE id IN (${ph})`, val, ...part)).changes;
    else if (act === 'move') n += (await run(`UPDATE services SET category_id=? WHERE id IN (${ph})`, parseInt(b.value, 10), ...part)).changes;
    else if (act === 'markup') {
      const rows = await all(`SELECT s.id, s.provider_rate, p.rate_multiplier FROM services s JOIN providers p ON p.id=s.provider_id WHERE s.id IN (${ph})`, ...part);
      if (rows.length) await batch(rows.map((s) => ['UPDATE services SET markup=?, rate=? WHERE id=?', val, round(s.provider_rate * s.rate_multiplier * (1 + val / 100), 4), s.id]));
      n += rows.length;
    } else if (act === 'delete') {
      await run(`UPDATE services SET status='disabled' WHERE id IN (${ph}) AND id IN (SELECT service_id FROM orders)`, ...part);
      await run(`DELETE FROM services WHERE id IN (${ph}) AND id NOT IN (SELECT service_id FROM orders)`, ...part);
      n += part.length;
    }
  }
  return c.json({ affected: n });
});
admin.delete('/services/:id', async (c) => {
  const id = idParam(c);
  if (await get('SELECT 1 x FROM orders WHERE service_id=? LIMIT 1', id)) { await run("UPDATE services SET status='disabled' WHERE id=?", id); return c.json({ ok: true, disabled: true }); }
  await run('DELETE FROM services WHERE id=?', id);
  return c.json({ ok: true });
});

/* ---------- orders ---------- */
admin.get('/orders', async (c) => {
  const q = c.req.query();
  const where = ['o.parent_id IS NULL'], args = [];
  if (q.status && q.status !== 'All') { where.push('o.status=?'); args.push(String(q.status)); }
  const s = str(q.q, 100);
  if (s) { where.push('(CAST(o.id AS TEXT)=? OR o.link LIKE ? OR u.username LIKE ? OR o.provider_order=?)'); args.push(s, `%${s}%`, `%${s}%`, s); }
  const page = Math.max(parseInt(q.page, 10) || 1, 1), per = 30;
  const total = (await get(`SELECT COUNT(*) n FROM orders o JOIN users u ON u.id=o.user_id WHERE ${where.join(' AND ')}`, ...args)).n;
  const rows = await all(`SELECT o.*, u.username, s.name AS service, p.name AS provider FROM orders o JOIN users u ON u.id=o.user_id JOIN services s ON s.id=o.service_id LEFT JOIN providers p ON p.id=o.provider_id WHERE ${where.join(' AND ')} ORDER BY o.id DESC LIMIT ${per} OFFSET ${(page - 1) * per}`, ...args);
  return c.json({ rows, total, page, pages: Math.ceil(total / per) });
});
admin.put('/orders/:id', async (c) => {
  const b = await body(c);
  const o = await get('SELECT * FROM orders WHERE id=?', idParam(c));
  if (!o) throw new core.HttpError(404, 'Not found');
  const status = ['Pending', 'In progress', 'Processing', 'Completed', 'Partial', 'Canceled'].includes(b.status) ? b.status : o.status;
  if (core.FINAL.includes(o.status) && status !== o.status && (o.status === 'Canceled' || o.status === 'Partial')) throw core.bad('Refunded orders cannot change status');
  if (o.is_dripfeed && !o.parent_id && status === 'Canceled') { await core.cancelOrder(o.user_id, o.id); return c.json({ ok: true }); }
  await core.applyOrderState(o.id, { status, start_count: b.start_count, remains: b.remains });
  return c.json({ ok: true });
});
admin.post('/orders/:id/resubmit', async (c) => {
  const o = await get('SELECT * FROM orders WHERE id=?', idParam(c));
  if (!o || !o.provider_id || o.provider_order) throw core.bad('Order cannot be resubmitted');
  const s = await get('SELECT * FROM services WHERE id=?', o.service_id);
  try {
    const params = { service: s.provider_service, link: o.link, quantity: o.quantity };
    if (s.type === 'Custom Comments') { params.comments = o.comments; delete params.quantity; }
    const r = await provider.add(await provider.byId(o.provider_id), params);
    await run('UPDATE orders SET provider_order=?, updated_at=? WHERE id=?', String(r.order), now(), o.id);
  } catch (e) { throw core.bad(e.message); }
  return c.json({ ok: true });
});

/* ---------- users ---------- */
admin.get('/users', async (c) => {
  const q = c.req.query(), s = str(q.q, 80);
  const page = Math.max(parseInt(q.page, 10) || 1, 1), per = 30;
  const where = s ? 'WHERE username LIKE ? OR email LIKE ? OR CAST(id AS TEXT)=?' : '';
  const args = s ? [`%${s}%`, `%${s}%`, s] : [];
  const total = (await get(`SELECT COUNT(*) n FROM users ${where}`, ...args)).n;
  const rows = await all(`SELECT id,username,email,balance,spent,role,status,discount,created_at,last_login,(SELECT COUNT(*) FROM orders o WHERE o.user_id=users.id AND o.parent_id IS NULL) AS orders FROM users ${where} ORDER BY id DESC LIMIT ${per} OFFSET ${(page - 1) * per}`, ...args);
  return c.json({ rows, total, page, pages: Math.ceil(total / per) });
});
admin.put('/users/:id', async (c) => {
  const b = await body(c), me = c.get('user');
  const u = await get('SELECT * FROM users WHERE id=?', idParam(c));
  if (!u) throw new core.HttpError(404, 'Not found');
  if (b.password && String(b.password).length < 6) throw core.bad('Password must be at least 6 characters');
  const adj = num(b.balance_adjust, 0);
  if (adj) await core.creditUser(u.id, adj, adj > 0 ? 'admin_add' : 'admin_deduct', 'admin');
  const self = u.id === me.id;
  await run('UPDATE users SET discount=?, status=?, role=? WHERE id=?', Math.min(Math.max(num(b.discount, u.discount), 0), 100), self ? 'active' : (b.status === 'banned' ? 'banned' : 'active'), self ? 'admin' : (b.role === 'admin' ? 'admin' : 'user'), u.id);
  if (b.password) await run('UPDATE users SET password_hash=? WHERE id=?', await auth.hashPassword(String(b.password), c.env), u.id);
  return c.json({ ok: true });
});

/* ---------- funds ---------- */
admin.get('/funds', async (c) => {
  const st = c.req.query('status');
  const f = st && st !== 'All' ? st : null;
  return c.json({ rows: await all(`SELECT f.*, u.username FROM funds f JOIN users u ON u.id=f.user_id ${f ? 'WHERE f.status=?' : ''} ORDER BY (f.status='Pending') DESC, f.id DESC LIMIT 200`, ...(f ? [f] : [])) });
});
admin.post('/funds/:id/approve', async (c) => { await core.approveFund(idParam(c), str((await body(c)).note, 200)); return c.json({ ok: true }); });
admin.post('/funds/:id/reject', async (c) => {
  const b = await body(c);
  const r = await run("UPDATE funds SET status='Rejected', note=?, updated_at=? WHERE id=? AND status='Pending'", str(b.note, 200) || null, now(), idParam(c));
  if (!r.changes) throw core.bad('Already processed');
  return c.json({ ok: true });
});

/* ---------- tickets ---------- */
admin.get('/tickets', async (c) => c.json({ rows: await all("SELECT t.id,t.subject,t.status,t.admin_unread,t.created_at,t.updated_at,u.username FROM tickets t JOIN users u ON u.id=t.user_id ORDER BY (t.status='Closed'), t.admin_unread DESC, t.updated_at DESC LIMIT 200") }));
admin.get('/tickets/:id', async (c) => {
  const t = await get('SELECT t.*, u.username FROM tickets t JOIN users u ON u.id=t.user_id WHERE t.id=?', idParam(c));
  if (!t) throw new core.HttpError(404, 'Not found');
  await run('UPDATE tickets SET admin_unread=0 WHERE id=?', t.id);
  return c.json({ ticket: t, messages: await all('SELECT author,body,created_at FROM ticket_messages WHERE ticket_id=? ORDER BY id', t.id) });
});
admin.post('/tickets/:id/reply', async (c) => {
  const id = idParam(c), b = await body(c), text = str(b.message, 5000);
  if (!(await get('SELECT id FROM tickets WHERE id=?', id))) throw new core.HttpError(404, 'Not found');
  if (text) await run('INSERT INTO ticket_messages(ticket_id,author,body,created_at) VALUES(?,?,?,?)', id, 'admin', text, now());
  await run('UPDATE tickets SET status=?, user_unread=1, admin_unread=0, updated_at=? WHERE id=?', b.close ? 'Closed' : 'Answered', now(), id);
  return c.json({ ok: true });
});

/* ---------- refills / coupons / updates ---------- */
admin.get('/refills', async (c) => c.json({ rows: await all('SELECT r.*, u.username, s.name AS service FROM refills r JOIN users u ON u.id=r.user_id JOIN orders o ON o.id=r.order_id JOIN services s ON s.id=o.service_id ORDER BY r.id DESC LIMIT 200') }));
admin.put('/refills/:id', async (c) => {
  const b = await body(c);
  const st = ['Pending', 'In progress', 'Completed', 'Rejected'].includes(b.status) ? b.status : null;
  if (!st) throw core.bad('Invalid status');
  await run('UPDATE refills SET status=?, updated_at=? WHERE id=?', st, now(), idParam(c));
  return c.json({ ok: true });
});
admin.get('/coupons', async (c) => c.json({ rows: await all('SELECT * FROM coupons ORDER BY id DESC LIMIT 300') }));
admin.post('/coupons', async (c) => {
  const b = await body(c);
  const code = str(b.code, 40).replace(/\s+/g, ''), amount = round(num(b.amount, 0));
  if (!code || amount <= 0) throw core.bad('Code and a positive amount are required');
  if (await get('SELECT id FROM coupons WHERE code=?', code)) throw core.bad('Code already exists');
  const exp = b.expires_at ? Math.floor(new Date(b.expires_at).getTime() / 1000) : null;
  await run('INSERT INTO coupons(code,amount,max_uses,expires_at,created_at) VALUES(?,?,?,?,?)', code, amount, Math.max(parseInt(b.max_uses, 10) || 1, 1), Number.isFinite(exp) ? exp : null, now());
  return c.json({ ok: true });
});
admin.put('/coupons/:id', async (c) => { await run('UPDATE coupons SET status=? WHERE id=?', (await body(c)).status === 'disabled' ? 'disabled' : 'active', idParam(c)); return c.json({ ok: true }); });
admin.delete('/coupons/:id', async (c) => { await run('DELETE FROM coupons WHERE id=?', idParam(c)); return c.json({ ok: true }); });
admin.get('/updates', async (c) => c.json({ rows: await all('SELECT * FROM updates ORDER BY id DESC LIMIT 200') }));
admin.post('/updates', async (c) => {
  const b = await body(c), title = str(b.title, 150);
  if (!title) throw core.bad('Title is required');
  await run('INSERT INTO updates(kind,title,body,created_at) VALUES(?,?,?,?)', ['news', 'services', 'maintenance'].includes(b.kind) ? b.kind : 'news', title, str(b.body, 3000), now());
  return c.json({ ok: true });
});
admin.delete('/updates/:id', async (c) => { await run('DELETE FROM updates WHERE id=?', idParam(c)); return c.json({ ok: true }); });

/* ---------- settings ---------- */
const SETTING_KEYS = ['site_name', 'tagline', 'whatsapp', 'support_email', 'min_deposit', 'affiliate_percent', 'affiliate_min_payout', 'default_markup', 'registration', 'maintenance', 'refill_cooldown_hours', 'payment_methods', 'currencies', 'home_title', 'home_text'];
admin.get('/settings', async (c) => { const s = await allSettings(); return c.json(Object.fromEntries(SETTING_KEYS.map((k) => [k, s[k]]))); });
admin.put('/settings', async (c) => {
  const b = await body(c);
  for (const k of SETTING_KEYS) {
    if (b[k] === undefined) continue;
    let v = b[k];
    if (k === 'payment_methods' || k === 'currencies') {
      try {
        const parsed = typeof v === 'string' ? JSON.parse(v) : v;
        if (k === 'payment_methods' && !Array.isArray(parsed)) throw 0;
        if (k === 'currencies' && (typeof parsed !== 'object' || !parsed.USD)) throw core.bad('Currencies must include USD');
        v = JSON.stringify(parsed);
      } catch (e) { throw e instanceof core.HttpError ? e : core.bad(`${k} must be valid JSON`); }
    }
    await setSetting(k, typeof v === 'boolean' ? (v ? '1' : '0') : String(v).slice(0, 5000));
  }
  return c.json({ ok: true });
});

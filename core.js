// Business logic, ported to D1 (no interactive transactions: every money movement is
// guarded by a conditional UPDATE so it can only happen once, even if cron ticks overlap).
import { all, get, run, batch, now, round, getSetting } from './db.js';
import * as provider from './provider.js';

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const bad = (m) => new HttpError(400, m);
export const FINAL = ['Completed', 'Partial', 'Canceled'];

/* ---------- balance ---------- */
export async function creditUser(userId, amount, kind, ref) {
  amount = round(amount);
  await batch([
    ['UPDATE users SET balance = balance + ? WHERE id=?', amount, userId],
    ['INSERT INTO transactions(user_id,kind,amount,balance_after,ref,created_at) SELECT id, ?, ?, ROUND(balance, 4), ?, ? FROM users WHERE id=?', kind, amount, ref || null, now(), userId],
  ]);
}

/* ---------- pricing ---------- */
const userMultiplier = (user) => 1 - Math.min(Math.max(Number(user.discount) || 0, 0), 100) / 100;
export function calcCharge(service, user, quantity) {
  const m = userMultiplier(user);
  return service.type === 'Package' ? round(service.rate * m) : round((service.rate / 1000) * quantity * m);
}
async function calcCost(service, quantity) {
  if (!service.provider_id) return 0;
  const p = await provider.byId(service.provider_id);
  const mult = p ? p.rate_multiplier : 1;
  return service.type === 'Package' ? round(service.provider_rate * mult) : round((service.provider_rate / 1000) * quantity * mult);
}
export function serviceForUser(s, user) {
  const m = userMultiplier(user);
  return { id: s.id, category_id: s.category_id, name: s.name, description: s.description, type: s.type, rate: round(s.rate * m, 4), min: s.min, max: s.max, package_qty: s.package_qty, refill: !!s.refill, cancel: !!s.cancel, dripfeed: !!s.dripfeed, avg_time: s.avg_time, badge: s.badge };
}

export function normStatus(s) {
  const v = String(s || '').toLowerCase().replace(/[_-]/g, ' ').trim();
  if (['pending', 'queued'].includes(v)) return 'Pending';
  if (['in progress', 'inprogress', 'running', 'active'].includes(v)) return 'In progress';
  if (v === 'processing') return 'Processing';
  if (['completed', 'complete', 'success', 'done', 'finished'].includes(v)) return 'Completed';
  if (['partial', 'partially completed'].includes(v)) return 'Partial';
  if (['canceled', 'cancelled', 'refunded', 'fail', 'failed', 'rejected'].includes(v)) return 'Canceled';
  return 'Pending';
}

/* ---------- ordering ---------- */
async function submitToProvider(order, service) {
  const p = await provider.byId(service.provider_id);
  if (!p || p.status !== 'active') throw new Error('Service temporarily unavailable');
  const params = { service: service.provider_service, link: order.link, quantity: order.quantity };
  if (service.type === 'Custom Comments') { params.comments = order.comments; delete params.quantity; }
  if (service.type === 'Package') params.quantity = service.package_qty || order.quantity;
  const res = await provider.add(p, params);
  const id = res && (res.order ?? res.id);
  if (id === undefined || id === null) throw new Error('Provider did not return an order id');
  return String(id);
}
function validateLink(link) {
  link = String(link || '').trim();
  if (!link) throw bad('Link is required');
  if (link.length > 500) throw bad('Link is too long');
  return link;
}

export async function placeOrder({ userId, serviceId, link, quantity, comments, runs, interval }) {
  const user = await get('SELECT * FROM users WHERE id=?', userId);
  if (!user || user.status !== 'active') throw new HttpError(403, 'Account disabled');
  if ((await getSetting('maintenance')) === '1' && user.role !== 'admin') throw new HttpError(503, 'Panel is under maintenance');
  const service = await get('SELECT s.*, c.status AS cat_status FROM services s JOIN categories c ON c.id=s.category_id WHERE s.id=?', serviceId);
  if (!service || service.status !== 'active' || service.cat_status !== 'active') throw bad('Service not found');
  link = validateLink(link);

  let qty = parseInt(quantity, 10);
  let commentsText = null;
  if (service.type === 'Custom Comments') {
    commentsText = String(comments || '').replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
    if (!commentsText) throw bad('Comments are required');
    qty = commentsText.split('\n').length;
  } else if (service.type === 'Package') qty = service.package_qty || service.min;
  if (!Number.isInteger(qty) || qty <= 0) throw bad('Invalid quantity');
  if (service.type !== 'Package' && (qty < service.min || qty > service.max)) throw bad(`Quantity must be between ${service.min} and ${service.max}`);

  let dripRuns = 0, dripInterval = 0;
  if (runs || interval) {
    if (!service.dripfeed) throw bad('Drip-feed is not available for this service');
    dripRuns = parseInt(runs, 10); dripInterval = parseInt(interval, 10);
    if (!(dripRuns >= 2 && dripRuns <= 1000)) throw bad('Runs must be between 2 and 1000');
    if (!(dripInterval >= 1 && dripInterval <= 1440)) throw bad('Interval must be between 1 and 1440 minutes');
  }
  const totalQty = dripRuns ? qty * dripRuns : qty;
  const charge = dripRuns ? round(calcCharge(service, user, qty) * dripRuns) : calcCharge(service, user, qty);
  const cost = dripRuns ? 0 : await calcCost(service, qty);
  const t = now();

  // 1) atomic, guarded deduction: can never take the balance below zero
  const ded = await run('UPDATE users SET balance = balance - ?, spent = spent + ? WHERE id=? AND balance >= ?', charge, charge, userId, charge - 1e-9);
  if (!ded.changes) throw bad('Not enough funds. Please add funds first.');
  let orderId;
  try {
    const r = await run(
      `INSERT INTO orders(user_id,service_id,link,quantity,charge,cost,status,provider_id,comments,runs,interval_min,is_dripfeed,next_run,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      userId, service.id, link, totalQty, charge, cost, dripRuns ? 'In progress' : 'Pending', service.provider_id, commentsText, dripRuns || null, dripRuns ? dripInterval : null, dripRuns ? 1 : 0, dripRuns ? t : null, t, t);
    orderId = r.lastInsertRowid;
    await run('INSERT INTO transactions(user_id,kind,amount,balance_after,ref,created_at) SELECT id, ?, ?, ROUND(balance, 4), ?, ? FROM users WHERE id=?', 'order', -charge, `order:${orderId}`, t, userId);
  } catch (e) {
    await run('UPDATE users SET balance = balance + ?, spent = spent - ? WHERE id=?', charge, charge, userId);
    throw e;
  }

  if (!dripRuns && service.provider_id) {
    try {
      const pid = await submitToProvider({ link, quantity: qty, comments: commentsText }, service);
      await run('UPDATE orders SET provider_order=?, updated_at=? WHERE id=?', pid, now(), orderId);
    } catch (e) {
      await run('DELETE FROM orders WHERE id=?', orderId);
      await run('UPDATE users SET balance = balance + ?, spent = spent - ? WHERE id=?', charge, charge, userId);
      await run('INSERT INTO transactions(user_id,kind,amount,balance_after,ref,created_at) SELECT id, ?, ?, ROUND(balance, 4), ?, ? FROM users WHERE id=?', 'refund', charge, `order:${orderId}`, now(), userId);
      console.error(`[order ${orderId}] provider submit failed:`, e.message);
      throw new HttpError(502, 'Service is temporarily unavailable, please try again later or choose another service.');
    }
  }
  return { order: orderId, charge, quantity: totalQty, drip: !!dripRuns };
}

/* ---------- refunds / status ---------- */
// Optimistic guard: only the caller that wins the UPDATE moves money.
export async function refundOrder(order, amount) {
  amount = round(amount);
  if (amount <= 0) return 0;
  const won = await run('UPDATE orders SET refunded = refunded + ?, updated_at=? WHERE id=? AND refunded = ?', amount, now(), order.id, order.refunded);
  if (!won.changes) return 0;
  const ownerId = order.parent_id ? (await get('SELECT user_id FROM orders WHERE id=?', order.parent_id)).user_id : order.user_id;
  await creditUser(ownerId, amount, 'refund', `order:${order.parent_id || order.id}`);
  await run('UPDATE users SET spent = MAX(spent - ?, 0) WHERE id=?', amount, ownerId);
  if (order.parent_id) await run('UPDATE orders SET refunded = refunded + ? WHERE id=?', amount, order.parent_id);
  return amount;
}

export async function applyOrderState(orderId, { status, start_count, remains }) {
  const o = await get('SELECT * FROM orders WHERE id=?', orderId);
  if (!o) return;
  const sc = start_count === undefined || start_count === null || start_count === '' ? o.start_count : parseInt(start_count, 10);
  const rm = remains === undefined || remains === null || remains === '' ? o.remains : parseInt(remains, 10);
  await run('UPDATE orders SET status=?, start_count=?, remains=?, updated_at=? WHERE id=?', status, Number.isNaN(sc) ? null : sc, Number.isNaN(rm) ? null : rm, now(), orderId);
  const base = await get('SELECT * FROM orders WHERE id=?', orderId);
  if (status === 'Canceled') await refundOrder(base, base.charge - base.refunded);
  else if (status === 'Partial') {
    const rem = Math.min(Math.max(rm || 0, 0), base.quantity);
    const due = round(base.charge * (rem / base.quantity));
    if (due > base.refunded) await refundOrder(base, due - base.refunded);
  }
}

export async function requestRefill(userId, orderId) {
  const o = await get('SELECT o.*, s.refill FROM orders o JOIN services s ON s.id=o.service_id WHERE o.id=? AND o.user_id=?', orderId, userId);
  if (!o) throw new HttpError(404, 'Order not found');
  if (!o.refill) throw bad('Refill is not available for this service');
  if (o.status !== 'Completed') throw bad('Only completed orders can be refilled');
  const cool = Number((await getSetting('refill_cooldown_hours')) || 24) * 3600;
  const last = await get('SELECT created_at FROM refills WHERE order_id=? ORDER BY id DESC LIMIT 1', orderId);
  if (last && now() - last.created_at < cool) throw bad('A refill was already requested recently. Please wait before requesting again.');
  if (await get("SELECT id FROM refills WHERE order_id=? AND status IN ('Pending','In progress','Processing')", orderId)) throw bad('A refill for this order is already in progress');
  let pr = null;
  if (o.provider_id && o.provider_order) {
    try { const r = await provider.refill(await provider.byId(o.provider_id), o.provider_order); pr = String(r.refill ?? r.id ?? ''); }
    catch (e) { throw bad(`Refill rejected: ${e.message}`); }
  }
  const t = now();
  return (await run('INSERT INTO refills(order_id,user_id,provider_refill,status,created_at,updated_at) VALUES(?,?,?,?,?,?)', orderId, userId, pr || null, 'Pending', t, t)).lastInsertRowid;
}

export async function cancelOrder(userId, orderId) {
  const o = await get('SELECT o.*, s.cancel AS can_cancel FROM orders o JOIN services s ON s.id=o.service_id WHERE o.id=? AND o.user_id=?', orderId, userId);
  if (!o) throw new HttpError(404, 'Order not found');
  if (FINAL.includes(o.status)) throw bad('Order is already finished');
  if (o.is_dripfeed) return stopDripfeed(o);
  if (!o.can_cancel) throw bad('This service does not support cancellation');
  if (o.provider_id && o.provider_order) {
    if (o.status !== 'Pending') throw bad('Only pending orders can be canceled');
    try { await provider.cancel(await provider.byId(o.provider_id), [o.provider_order]); } catch (e) { throw bad(`Cancel rejected: ${e.message}`); }
    await run('UPDATE orders SET note=? WHERE id=?', 'Cancel requested', o.id);
    return { requested: true };
  }
  await applyOrderState(o.id, { status: 'Canceled' });
  return { canceled: true };
}

async function stopDripfeed(parent) {
  // Flip the status first: the runner only creates runs while status is open, so runs_done is stable afterwards.
  const claim = await run("UPDATE orders SET status='Canceled', next_run=NULL, updated_at=? WHERE id=? AND status IN ('In progress','Pending')", now(), parent.id);
  if (!claim.changes) return { canceled: true };
  const p = await get('SELECT * FROM orders WHERE id=?', parent.id);
  const left = p.runs - p.runs_done;
  await refundOrder(p, round((p.charge / p.runs) * left));
  if (p.runs_done > 0) await run("UPDATE orders SET status='Partial' WHERE id=?", p.id);
  return { canceled: true };
}

/* ---------- funds / coupons ---------- */
export async function approveFund(fundId, adminNote) {
  const f = await get('SELECT * FROM funds WHERE id=?', fundId);
  if (!f) throw new HttpError(404, 'Not found');
  const won = await run("UPDATE funds SET status='Approved', note=COALESCE(?,note), updated_at=? WHERE id=? AND status='Pending'", adminNote || null, now(), fundId);
  if (!won.changes) throw bad('Already processed');
  await creditUser(f.user_id, f.amount, 'deposit', `fund:${f.id}`);
  const u = await get('SELECT referred_by FROM users WHERE id=?', f.user_id);
  const pct = Number((await getSetting('affiliate_percent')) || 0);
  if (u && u.referred_by && pct > 0) {
    const com = round((f.amount * pct) / 100);
    await run('UPDATE users SET aff_balance = aff_balance + ?, aff_earned = aff_earned + ? WHERE id=?', com, com, u.referred_by);
  }
}

export async function redeemCoupon(userId, code) {
  code = String(code || '').trim();
  if (!code) throw bad('Enter a coupon code');
  const c = await get('SELECT * FROM coupons WHERE code=?', code);
  if (!c || c.status !== 'active') throw bad('Invalid coupon code');
  if (c.expires_at && c.expires_at < now()) throw bad('This coupon has expired');
  if (await get('SELECT id FROM coupon_uses WHERE coupon_id=? AND user_id=?', c.id, userId)) throw bad('You have already used this coupon');
  const slot = await run("UPDATE coupons SET used = used + 1 WHERE id=? AND status='active' AND used < max_uses", c.id);
  if (!slot.changes) throw bad('This coupon has reached its usage limit');
  try { await run('INSERT INTO coupon_uses(coupon_id,user_id,amount,created_at) VALUES(?,?,?,?)', c.id, userId, c.amount, now()); }
  catch { await run('UPDATE coupons SET used = used - 1 WHERE id=?', c.id); throw bad('You have already used this coupon'); }
  await creditUser(userId, c.amount, 'coupon', `coupon:${c.code}`);
  return c.amount;
}

/* ---------- background jobs (run from the cron trigger) ---------- */
const SYNC_LIMIT = 60; // keep each tick well inside Workers subrequest limits
export async function syncOrders() {
  const rows = await all(`SELECT id, provider_id, provider_order FROM orders WHERE provider_order IS NOT NULL AND status IN ('Pending','In progress','Processing') ORDER BY updated_at ASC LIMIT ${SYNC_LIMIT}`);
  const groups = new Map();
  for (const r of rows) { if (!groups.has(r.provider_id)) groups.set(r.provider_id, []); groups.get(r.provider_id).push(r); }
  for (const [pid, list] of groups) {
    const p = await provider.byId(pid);
    if (!p || p.status !== 'active') continue;
    let map = null;
    try { map = await provider.multiStatus(p, list.map((c) => c.provider_order)); } catch (e) { console.error('[sync] multi status failed:', e.message); }
    for (const o of list) {
      let st = map && !Array.isArray(map) ? map[o.provider_order] : null;
      if (!st) { try { st = await provider.status(p, o.provider_order); } catch { await run('UPDATE orders SET updated_at=? WHERE id=?', now(), o.id); continue; } }
      if (st.error || !st.status) { await run('UPDATE orders SET updated_at=? WHERE id=?', now(), o.id); continue; }
      try { await applyOrderState(o.id, { status: normStatus(st.status), start_count: st.start_count, remains: st.remains }); }
      catch (e) { console.error('[sync] apply failed:', e.message); }
    }
  }
}

export async function syncRefills() {
  const rows = await all(`SELECT r.id, r.provider_refill, o.provider_id FROM refills r JOIN orders o ON o.id=r.order_id WHERE r.status IN ('Pending','In progress','Processing') AND r.provider_refill IS NOT NULL AND r.provider_refill<>'' LIMIT 30`);
  for (const r of rows) {
    const p = await provider.byId(r.provider_id);
    if (!p) continue;
    try {
      const st = await provider.refillStatus(p, r.provider_refill);
      if (st && st.status) await run('UPDATE refills SET status=?, updated_at=? WHERE id=?', normStatus(st.status), now(), r.id);
    } catch { /* retry next tick */ }
  }
}

export async function runDripfeeds() {
  const t = now();
  const due = await all(`SELECT * FROM orders WHERE is_dripfeed=1 AND parent_id IS NULL AND status IN ('In progress','Pending') AND runs_done < runs AND next_run IS NOT NULL AND next_run <= ? LIMIT 20`, t);
  for (const p of due) {
    const service = await get('SELECT * FROM services WHERE id=?', p.service_id);
    const per = Math.round(p.quantity / p.runs);
    const share = round(p.charge / p.runs);
    const cost = service ? await calcCost(service, per) : 0;
    const t2 = now();
    // claim this run (fails if another tick or a stop request got there first)
    const claim = await run("UPDATE orders SET runs_done = runs_done + 1, next_run=?, updated_at=? WHERE id=? AND runs_done=? AND status IN ('In progress','Pending')", t2 + p.interval_min * 60, t2, p.id, p.runs_done);
    if (!claim.changes) continue;
    let childId;
    try {
      childId = (await run(`INSERT INTO orders(user_id,service_id,link,quantity,charge,cost,status,provider_id,comments,parent_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
        p.user_id, p.service_id, p.link, per, share, cost, 'Pending', p.provider_id, p.comments, p.id, t2, t2)).lastInsertRowid;
    } catch (e) { await run('UPDATE orders SET runs_done = runs_done - 1 WHERE id=?', p.id); continue; }
    if (service && service.provider_id) {
      try { await run('UPDATE orders SET provider_order=?, updated_at=? WHERE id=?', await submitToProvider({ link: p.link, quantity: per, comments: p.comments }, service), now(), childId); }
      catch (e) { console.error(`[dripfeed ${p.id}] run failed:`, e.message); await applyOrderState(childId, { status: 'Canceled' }); }
    }
  }
  const open = await all("SELECT id FROM orders WHERE is_dripfeed=1 AND parent_id IS NULL AND status='In progress' AND runs_done >= runs LIMIT 20");
  for (const p of open) {
    const kids = await all('SELECT status FROM orders WHERE parent_id=?', p.id);
    if (kids.length && kids.every((k) => FINAL.includes(k.status))) {
      await run("UPDATE orders SET status=?, next_run=NULL, updated_at=? WHERE id=? AND status='In progress'", kids.every((k) => k.status === 'Canceled') ? 'Canceled' : 'Completed', now(), p.id);
    }
  }
}

export async function refreshProviderBalances() {
  for (const p of await all("SELECT * FROM providers WHERE status='active'")) {
    try { const b = await provider.balance(p); await run('UPDATE providers SET balance=?, currency=? WHERE id=?', parseFloat(b.balance), b.currency || null, p.id); } catch { /* ignore */ }
  }
}

export async function cronTick() {
  await runDripfeeds();
  await syncOrders();
  await syncRefills();
  const m = new Date().getUTCMinutes();
  if (m % 10 === 0) {
    await refreshProviderBalances();
    await run('DELETE FROM rate_limits WHERE reset_at < ?', now());
  }
}

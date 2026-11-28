// D1 helpers. The binding is set once per isolate via init(env).
import { SCHEMA } from './schema.js';

let DB = null;
let ready = null;

const clean = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);
const stmt = (sql, p) => DB.prepare(sql).bind(...p.map(clean));

export function init(env) {
  if (!env.DB) throw new Error('D1 binding "DB" is missing. Check wrangler.toml / Bindings.');
  DB = env.DB;
  if (!ready) ready = ensureSchema().catch((e) => { ready = null; throw e; });
  return ready;
}
async function ensureSchema() {
  const t = await DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='rate_limits'").first();
  if (!t) await DB.batch(SCHEMA.map((s) => DB.prepare(s)));
  await seedSettings();
}

export const now = () => Math.floor(Date.now() / 1000);
export const round = (n, d = 4) => Math.round((Number(n) + Number.EPSILON) * 10 ** d) / 10 ** d;

export const all = async (sql, ...p) => (await stmt(sql, p).all()).results;
export const get = async (sql, ...p) => (await stmt(sql, p).first()) || undefined;
export async function run(sql, ...p) {
  const r = await stmt(sql, p).run();
  return { changes: r.meta.changes ?? 0, lastInsertRowid: r.meta.last_row_id };
}
// Atomic multi-statement write. items: [sql, ...params]
export const batch = (items) => DB.batch(items.map(([sql, ...p]) => stmt(sql, p)));

const DEFAULT_SETTINGS = {
  site_name: 'SMM Panel',
  tagline: 'Digital Marketing Agency',
  currencies: JSON.stringify({ USD: { rate: 1, symbol: '$' }, BDT: { rate: 122, symbol: '৳' } }),
  whatsapp: '',
  support_email: '',
  min_deposit: '1',
  affiliate_percent: '5',
  affiliate_min_payout: '1',
  default_markup: '30',
  registration: '1',
  maintenance: '0',
  refill_cooldown_hours: '24',
  payment_methods: JSON.stringify([
    { id: 'bkash', name: 'bKash (Personal)', currency: 'BDT', rate: 125, min: 1, instructions: 'Send Money to 01XXXXXXXXX then submit the Transaction ID below.', enabled: true },
    { id: 'nagad', name: 'Nagad (Personal)', currency: 'BDT', rate: 125, min: 1, instructions: 'Send Money to 01XXXXXXXXX then submit the Transaction ID below.', enabled: true },
    { id: 'usdt', name: 'USDT (TRC20)', currency: 'USD', rate: 1, min: 5, instructions: 'Send USDT (TRC20) to the wallet address, then submit the TXID below.', enabled: false },
  ]),
  home_title: 'Grow faster with a fast and reliable SMM panel',
  home_text: 'Buy followers, likes, views and more for social platforms. Orders start within seconds and prices begin at just $0.001 per 1000.',
};
async function seedSettings() {
  await batch(Object.entries(DEFAULT_SETTINGS).map(([k, v]) => ['INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)', k, v]));
}
export const getSetting = async (k) => (await get('SELECT value FROM settings WHERE key=?', k))?.value;
export const setSetting = (k, v) => run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, String(v));
export const allSettings = async () => Object.fromEntries((await all('SELECT key,value FROM settings')).map((r) => [r.key, r.value]));

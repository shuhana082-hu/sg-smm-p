// Client for the standard SMM provider API v2.
import { get } from './db.js';

function assertUrl(u) {
  let url;
  try { url = new URL(u); } catch { throw new Error('Invalid API URL'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('API URL must be http(s)');
  return url.toString();
}
export async function call(provider, params, timeoutMs = 25000) {
  const url = assertUrl(provider.api_url);
  const body = new URLSearchParams({ key: provider.api_key });
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') body.append(k, String(v));
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Mozilla/5.0 (compatible; SMMPanel/1.0)' }, body, signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { throw new Error(`Provider returned non-JSON (HTTP ${res.status})`); }
  if (json && !Array.isArray(json) && json.error) throw new Error(String(json.error));
  return json;
}
export const byId = (id) => get('SELECT * FROM providers WHERE id=?', id);
export const services = (p) => call(p, { action: 'services' }, 60000);
export const balance = (p) => call(p, { action: 'balance' });
export const add = (p, d) => call(p, { action: 'add', ...d });
export const status = (p, id) => call(p, { action: 'status', order: id });
export const multiStatus = (p, ids) => call(p, { action: 'status', orders: ids.join(',') });
export const refill = (p, id) => call(p, { action: 'refill', order: id });
export const refillStatus = (p, id) => call(p, { action: 'refill_status', refill: id });
export const cancel = (p, ids) => call(p, { action: 'cancel', orders: ids.join(',') });

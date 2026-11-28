// Web Crypto based auth (PBKDF2 password hashes, HMAC signed session cookie).
import { get, run, now } from './db.js';

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s) => new Uint8Array(s.match(/.{2}/g).map((h) => parseInt(h, 16)));
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function pbkdf2(pw, salt, iter) {
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256);
}
export async function hashPassword(pw, env) {
  const iter = Math.min(Math.max(parseInt(env.PBKDF2_ITERATIONS, 10) || 100000, 1000), 100000);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `p1$${iter}$${hex(salt)}$${hex(await pbkdf2(pw, salt, iter))}`;
}
export async function verifyPassword(pw, stored) {
  const [v, iter, saltHex, hashHex] = String(stored).split('$');
  if (v !== 'p1') return false;
  const h = new Uint8Array(await pbkdf2(pw, unhex(saltHex), Number(iter)));
  const b = unhex(hashHex);
  if (h.length !== b.length) return false;
  let diff = 0; for (let i = 0; i < h.length; i++) diff |= h[i] ^ b[i];
  return diff === 0;
}

let hmacKey = null;
async function key(env) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 16) throw new Error('SESSION_SECRET is not set (min 16 chars). Add it as a Secret.');
  if (!hmacKey) hmacKey = await crypto.subtle.importKey('raw', enc.encode(env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  return hmacKey;
}
export async function sign(payload, env) {
  const body = b64u(enc.encode(JSON.stringify(payload)));
  const mac = b64u(await crypto.subtle.sign('HMAC', await key(env), enc.encode(body)));
  return `${body}.${mac}`;
}
export async function verifyToken(token, env) {
  if (!token || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  let ok = false;
  try { ok = await crypto.subtle.verify('HMAC', await key(env), fromB64u(mac), enc.encode(body)); } catch { return null; }
  if (!ok) return null;
  try { const p = JSON.parse(new TextDecoder().decode(fromB64u(body))); return p.exp < Date.now() / 1000 ? null : p; } catch { return null; }
}
export function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.get('cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
export async function setSession(c, user) {
  const exp = Math.floor(Date.now() / 1000) + 30 * 86400;
  const token = await sign({ uid: user.id, exp, v: user.password_hash.slice(-8) }, c.env);
  const secure = new URL(c.req.url).protocol === 'https:';
  c.header('Set-Cookie', `sid=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 86400}${secure ? '; Secure' : ''}`);
}
export const clearSession = (c) => c.header('Set-Cookie', 'sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');

export async function loadUser(c, next) {
  const p = await verifyToken(parseCookies(c.req.raw).sid, c.env);
  if (p) {
    const u = await get('SELECT * FROM users WHERE id=?', p.uid);
    if (u && u.status === 'active' && u.password_hash.slice(-8) === p.v) c.set('user', u);
  }
  await next();
}
export const requireUser = async (c, next) => (c.get('user') ? next() : c.json({ error: 'Please sign in' }, 401));
export const requireAdmin = async (c, next) => (c.get('user')?.role === 'admin' ? next() : c.json({ error: 'Admin only' }, 403));
export async function jsonOnly(c, next) {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method) && !(c.req.header('content-type') || '').startsWith('application/json')) return c.json({ error: 'JSON required' }, 415);
  await next();
}

// Persistent (D1) fixed-window rate limiter - works across isolates.
export async function rateLimit(key, max, windowSec) {
  const t = now();
  const r = await get(
    `INSERT INTO rate_limits(key,count,reset_at) VALUES(?,1,?)
     ON CONFLICT(key) DO UPDATE SET count = CASE WHEN reset_at < ? THEN 1 ELSE count + 1 END, reset_at = CASE WHEN reset_at < ? THEN ? ELSE reset_at END
     RETURNING count`, key, t + windowSec, t, t, t + windowSec);
  return r.count <= max;
}
// Cheap per-isolate limiter for high-volume endpoints (API v2).
const hits = new Map();
export function softLimit(key, max, windowSec) {
  const t = Date.now();
  const arr = (hits.get(key) || []).filter((x) => t - x < windowSec * 1000);
  if (arr.length >= max) { hits.set(key, arr); return false; }
  arr.push(t); hits.set(key, arr);
  if (hits.size > 5000) hits.clear();
  return true;
}
export const newKey = (n = 16) => hex(crypto.getRandomValues(new Uint8Array(n)));
export const clientIp = (c) => c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || 'local';

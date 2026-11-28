import { Hono } from 'hono';
import { init } from './db.js';
import * as auth from './auth.js';
import * as core from './core.js';
import { user } from './routes-user.js';
import { admin } from './routes-admin.js';
import { apiv2 } from './apiv2.js';

const app = new Hono();

app.use('/api/*', async (c, next) => {
  await init(c.env); // binds D1 and creates tables on first run
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'same-origin');
  await next();
});

app.route('/api/v2', apiv2);

const web = new Hono();
web.use('*', auth.loadUser);
web.use('*', auth.jsonOnly);
web.route('/admin', admin);
web.route('/', user);
app.route('/api/app', web);

app.notFound((c) => (c.req.path.startsWith('/api/') ? c.json({ error: 'Not found' }, 404) : c.env.ASSETS.fetch(c.req.raw)));
app.onError((e, c) => {
  if (e instanceof core.HttpError) return c.json({ error: e.message }, e.status);
  if (e instanceof SyntaxError) return c.json({ error: 'Bad JSON' }, 400);
  console.error(e);
  const setup = /SESSION_SECRET|D1 binding/.test(e.message || '');
  return c.json({ error: setup ? e.message : 'Server error' }, 500);
});

export default {
  fetch: app.fetch,
  // Cron trigger (every minute): provider status sync, refills, drip-feed runs.
  async scheduled(_event, env, ctx) {
    ctx.waitUntil((async () => { await init(env); await core.cronTick(); })().catch((e) => console.error('[cron]', e)));
  },
};

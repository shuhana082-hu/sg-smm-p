/* User-facing panel (hash-routed single page app) */
(() => {
  const { icon, esc, $, $$, api, toast, modal, confirmBox, fmtDate, fmtNum, badge, debounce, copyText, pager, PLATFORM_ICON, PLATFORM_LABEL } = UI;
  const A = '/api/app';
  const S = { cfg: null, user: null, unread: 0, catalog: null, newOrder: { platform: 'all', cat: null, svc: null } };

  /* ---------- formatting ---------- */
  function cur() { return (S.cfg.currencies[S.user?.currency]) || S.cfg.currencies.USD || { rate: 1, symbol: '$' }; }
  function money(usd, digits) {
    const c = cur();
    const v = Number(usd || 0) * c.rate;
    const d = digits ?? (Math.abs(v) < 1 && v !== 0 ? 4 : 2);
    return `${c.symbol}${v.toLocaleString(undefined, { minimumFractionDigits: Math.min(d, 2), maximumFractionDigits: d })}`;
  }
  const brandName = () => S.cfg.site_name;
  const logo = (size = 40) => `<div class="logo" style="width:${size}px;height:${size}px">${icon('bolt', Math.round(size * 0.55))}</div>`;

  /* ---------- boot ---------- */
  async function boot() {
    try { S.cfg = await api('GET', `${A}/config`); } catch (e) { $('#app').innerHTML = `<div class="empty">Cannot load the panel (${esc(e.message)})</div>`; return; }
    document.title = S.cfg.site_name;
    try { const me = await api('GET', `${A}/me`); S.user = me.user; S.unread = me.unread_tickets; } catch { S.user = null; }
    window.addEventListener('hashchange', route);
    route();
  }

  function route() {
    document.body.classList.remove('nav-open');
    const hash = location.hash.replace(/^#\/?/, '');
    if (!S.user) return renderPublic(hash.split('?')[0]);
    if (!$('#view')) renderShell();
    const [page, arg] = hash.split('/');
    const r = ROUTES[page || 'new'] || ROUTES.new;
    setActive(page || 'new');
    $('#page-title').textContent = (NAV.find((n) => n.id === (page || 'new')) || { label: 'Account' }).label;
    window.scrollTo(0, 0);
    Promise.resolve(r(arg)).catch((e) => { if (e.status === 401) { S.user = null; route(); } else $('#view').innerHTML = `<div class="card empty">${icon('alert', 28)}<div>${esc(e.message)}</div></div>`; });
  }

  /* ---------- public: landing + auth ---------- */
  function renderPublic(page) {
    const cfg = S.cfg;
    const nav = `<div class="landing-nav"><div class="brand">${logo()}<div><b>${esc(cfg.site_name)}</b><small>${esc(cfg.tagline)}</small></div></div><div class="row"><button class="icon-btn" data-theme aria-label="Toggle theme">${icon('moon', 20)}</button><a class="btn ghost sm" href="#/login">Sign in</a></div></div>`;
    let inner;
    if (page === 'login' || page === 'register') {
      const reg = page === 'register';
      let ref = '';
      try { ref = new URLSearchParams(location.search).get('ref') || sessionStorage.getItem('ref') || ''; if (ref) sessionStorage.setItem('ref', ref); } catch { /* ignore */ }
      inner = `<div class="hero" style="padding-top:24px"><div class="card auth-card stack" style="text-align:left">
        <h2>${reg ? 'Create your account' : 'Welcome back'}</h2>
        ${cfg.maintenance ? `<div class="alert warn">${icon('alert', 18)}<span>The panel is under maintenance. Orders are paused.</span></div>` : ''}
        <form id="auth" class="stack" novalidate>
          <label class="f">${reg ? 'Username' : 'Username or email'}<input class="input" name="username" autocomplete="username" required></label>
          ${reg ? '<label class="f">Email<input class="input" type="email" name="email" autocomplete="email" required></label>' : ''}
          <label class="f">Password<input class="input" type="password" name="password" autocomplete="${reg ? 'new-password' : 'current-password'}" required></label>
          ${reg ? `<label class="f">Confirm password<input class="input" type="password" name="password2" autocomplete="new-password" required></label>` : ''}
          <div class="alert bad hidden" id="auth-err"></div>
          <button class="btn block" type="submit">${reg ? 'Create account' : 'Sign in'} ${icon('arrow', 18)}</button>
        </form>
        <div class="muted" style="text-align:center">${reg ? 'Already registered? <a href="#/login">Sign in</a>' : (cfg.registration ? 'New here? <a href="#/register">Create an account</a>' : 'Registration is currently closed.')}</div>
      </div></div>`;
    } else {
      const parts = (cfg.home_title || '').split(' ');
      const mid = Math.max(Math.floor(parts.length / 2), 1);
      inner = `<div class="hero">
        <div class="pill">${icon('check', 18)} Fast start. Secure. 24/7 support.</div>
        <h1>${esc(parts.slice(0, mid).join(' '))} <em>${esc(parts.slice(mid).join(' '))}</em></h1>
        <p>${esc(cfg.home_text)}</p>
        <div class="cta">${cfg.registration ? '<a class="btn" href="#/register">Sign up free ' + icon('arrow', 18) + '</a>' : ''}<a class="btn ghost" href="#/login">Sign in now</a></div>
      </div>
      <div class="features">
        ${[['bolt', 'Instant start', 'Orders are sent to the supplier the moment you place them.'], ['refresh', 'Refill and drip-feed', 'Auto refill on supported services and scheduled drip-feed delivery.'], ['code', 'Developer API', 'Resell with the standard SMM API: services, add, status, refill, balance.'], ['shield', 'Safe and private', 'Hashed passwords, private API key per account, ticket support.']].map(([i, t, d]) => `<div class="feature"><div class="ico">${icon(i, 22)}</div><b>${t}</b><span class="muted">${d}</span></div>`).join('')}
      </div>`;
    }
    $('#app').innerHTML = `<div class="landing">${nav}${inner}</div>${whatsappBtn()}`;
    $('[data-theme]').onclick = UI.toggleTheme;
    const f = $('#auth');
    if (f) f.onsubmit = async (e) => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(f));
      const err = $('#auth-err'); err.classList.add('hidden');
      if (page === 'register' && fd.password !== fd.password2) { err.textContent = 'Passwords do not match'; err.classList.remove('hidden'); return; }
      const btn = $('button[type=submit]', f); btn.disabled = true;
      try {
        let ref = ''; try { ref = sessionStorage.getItem('ref') || ''; } catch { /* ignore */ }
        const r = await api('POST', `${A}/${page === 'register' ? 'register' : 'login'}`, { ...fd, ref });
        S.user = r.user; S.unread = 0; location.hash = '#/new'; route();
      } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); btn.disabled = false; }
    };
  }
  function whatsappBtn() {
    const n = (S.cfg.whatsapp || '').replace(/[^\d]/g, '');
    return n ? `<a class="float-help" href="https://wa.me/${n}" target="_blank" rel="noopener" aria-label="Chat with support">${icon('message', 26)}</a>` : '';
  }

  /* ---------- shell ---------- */
  const NAV = [
    { id: 'new', label: 'New order', icon: 'cart' }, { id: 'bulk', label: 'Bulk Order', icon: 'list' },
    { id: 'orders', label: 'Orders History', icon: 'history' }, { id: 'refills', label: 'Refill History', icon: 'refresh' },
    { id: 'services', label: 'Services', icon: 'server' }, { id: 'funds', label: 'Add funds', icon: 'wallet' },
    { id: 'tickets', label: 'Tickets Support', icon: 'message' }, { id: 'affiliates', label: 'Affiliates', icon: 'users' },
    { id: 'updates', label: 'Updates', icon: 'bell' }, { id: 'api', label: 'API', icon: 'code' },
    { id: 'dripfeeds', label: 'Dripfeeds', icon: 'drip' }, { id: 'coupon', label: 'Coupon code', icon: 'ticket' },
  ];
  function renderShell() {
    const u = S.user;
    $('#app').innerHTML = `<div class="shell">
      <aside class="sidebar" id="sidebar">
        <div class="row between"><div class="brand">${logo()}<div><b>${esc(brandName())}</b><small>${esc(S.cfg.tagline)}</small></div></div><button class="icon-btn sm burger-close hide-desk" data-nav-close aria-label="Close menu" style="display:none">${icon('x', 18)}</button></div>
        <a class="me" href="#/account" style="color:inherit"><div class="avatar">${esc(u.username[0])}</div><div style="min-width:0"><div class="nm">${esc(u.username)}</div><div class="sub">Balance ${money(u.balance, 2)}</div></div></a>
        <nav class="nav" id="nav">${NAV.map((n) => `<a href="#/${n.id}" data-id="${n.id}">${icon(n.icon, 20)}<span>${n.label}</span>${n.id === 'tickets' ? `<span class="count" id="tk-count" ${S.unread ? '' : 'hidden'}>${S.unread}</span>` : ''}</a>`).join('')}
          ${u.role === 'admin' ? `<div class="sep">Administration</div><a href="/admin" target="_self">${icon('shield', 20)}<span>Admin panel</span></a>` : ''}</nav>
        <div style="margin-top:auto" class="nav"><a href="#" id="logout">${icon('logout', 20)}<span>Sign out</span></a></div>
      </aside>
      <div class="scrim" data-nav-close></div>
      <div class="main">
        <header class="topbar"><button class="icon-btn burger" id="burger" aria-label="Open menu">${icon('menu', 20)}</button><h2 id="page-title"></h2><div class="spacer"></div>
          <select class="input cur-select" id="cur" aria-label="Currency">${Object.keys(S.cfg.currencies).map((c) => `<option ${c === u.currency ? 'selected' : ''}>${c}</option>`).join('')}</select>
          <button class="icon-btn" id="theme" aria-label="Toggle theme">${icon('moon', 20)}</button>
          <a class="avatar" href="#/account" aria-label="Account" style="text-decoration:none">${esc(u.username[0])}</a>
        </header>
        <main class="content" id="view"></main>
      </div></div>${whatsappBtn()}`;
    $('#burger').onclick = () => document.body.classList.toggle('nav-open');
    $$('[data-nav-close]').forEach((b) => (b.onclick = () => document.body.classList.remove('nav-open')));
    $('#theme').onclick = UI.toggleTheme;
    $('#logout').onclick = async (e) => { e.preventDefault(); await api('POST', `${A}/logout`).catch(() => {}); S.user = null; location.hash = '#/login'; location.reload(); };
    $('#cur').onchange = async (e) => { await api('POST', `${A}/me/currency`, { currency: e.target.value }); S.user.currency = e.target.value; refreshChrome(); route(); };
  }
  function setActive(id) { $$('#nav a[data-id]').forEach((a) => a.classList.toggle('on', a.dataset.id === id)); }
  async function refreshMe() {
    try { const me = await api('GET', `${A}/me`); S.user = me.user; S.unread = me.unread_tickets; refreshChrome(); } catch { /* ignore */ }
  }
  function refreshChrome() {
    const sub = $('.me .sub'); if (sub) sub.textContent = `Balance ${money(S.user.balance, 2)}`;
    const c = $('#tk-count'); if (c) { c.textContent = S.unread; c.hidden = !S.unread; }
  }
  const view = (html) => { $('#view').innerHTML = html; };
  const loading = () => view('<div class="card stack"><div class="skeleton" style="width:40%"></div><div class="skeleton"></div><div class="skeleton" style="width:70%"></div></div>');
  const emptyState = (ic, text) => `<div class="empty">${icon(ic, 34)}<div>${esc(text)}</div></div>`;
  const statsRow = () => `<div class="stats">
    <div class="stat"><div class="ico">${icon('user', 24)}</div><div style="min-width:0"><div class="lbl">Username</div><div class="val" style="font-size:18px">${esc(S.user.username)}</div></div></div>
    <div class="stat"><div class="ico g">${icon('wallet', 24)}</div><div><div class="lbl">My balance</div><div class="val">${money(S.user.balance, 2)}</div></div></div>
    <div class="stat"><div class="ico p">${icon('box', 24)}</div><div><div class="lbl">Total orders</div><div class="val" id="st-orders">...</div></div></div>
    <div class="stat"><div class="ico o">${icon('dollar', 24)}</div><div><div class="lbl">Spent balance</div><div class="val">${money(S.user.spent, 2)}</div></div></div></div>`;

  async function catalog(force) {
    if (!S.catalog || force) S.catalog = await api('GET', `${A}/catalog`);
    return S.catalog;
  }

  /* ---------- picker sheet ---------- */
  function pickSheet({ title, items, selected, render, onPick, searchText }) {
    const m = modal({ title, sheet: true, body: `<div class="input-icon">${icon('search', 18)}<input class="input" placeholder="Search..." id="pk-q" autocomplete="off"></div><div class="pick-list" id="pk-list"></div>` });
    const list = $('#pk-list', m.el);
    const draw = (q = '') => {
      const ql = q.trim().toLowerCase();
      const shown = (ql ? items.filter((i) => searchText(i).toLowerCase().includes(ql)) : items).slice(0, 150);
      list.innerHTML = shown.length ? shown.map((i) => `<button class="pick ${i.id === selected ? 'on' : ''}" data-id="${i.id}">${render(i)}${i.id === selected ? icon('check', 18, 'tick') : ''}</button>`).join('') : '<div class="empty">Nothing found</div>';
    };
    draw();
    $('#pk-q', m.el).oninput = debounce((e) => draw(e.target.value), 120);
    list.onclick = (e) => { const b = e.target.closest('.pick'); if (!b) return; m.close(); onPick(items.find((i) => String(i.id) === b.dataset.id)); };
    setTimeout(() => $('#pk-q', m.el)?.focus(), 50);
  }

  /* ---------- pages ---------- */
  const ROUTES = {};

  ROUTES.new = async () => {
    loading();
    const cat = await catalog();
    const st = S.newOrder;
    const platforms = ['all', ...new Set(cat.categories.map((c) => c.platform))].sort((a, b) => (a === 'all' ? -1 : b === 'all' ? 1 : Object.keys(PLATFORM_LABEL).indexOf(a) - Object.keys(PLATFORM_LABEL).indexOf(b)));
    const catsFor = () => cat.categories.filter((c) => st.platform === 'all' || c.platform === st.platform);
    const svcsFor = (cid) => cat.services.filter((s) => s.category_id === cid);
    if (!catsFor().find((c) => c.id === st.cat)) { st.cat = catsFor()[0]?.id ?? null; st.svc = null; }
    if (st.cat && !svcsFor(st.cat).find((s) => s.id === st.svc)) st.svc = svcsFor(st.cat)[0]?.id ?? null;

    view(`${statsRow()}
      <div class="tiles" id="tiles">${platforms.map((p) => `<button class="tile ${st.platform === p ? 'on' : ''}" data-p="${p}"><span class="ico">${icon(PLATFORM_ICON[p] || 'apps', 22)}</span>${esc(PLATFORM_LABEL[p] || p)}</button>`).join('')}</div>
      <div class="card stack">
        <div class="tabs"><button class="tab on">${icon('cart', 18)} New Order</button><a class="tab" href="#/funds" style="text-decoration:none">${icon('card', 18)} Add Funds</a></div>
        <div class="input-icon">${icon('search', 18)}<input class="input" id="gsearch" placeholder="Search any service by name or ID" autocomplete="off"></div>
        <label class="f">Category<button type="button" class="select-btn" id="pick-cat"><span class="txt" id="cat-txt"></span>${icon('down', 18)}</button></label>
        <label class="f">Service<button type="button" class="select-btn" id="pick-svc"><span class="txt" id="svc-txt"></span>${icon('down', 18)}</button></label>
        <div id="svc-info"></div>
        <form id="order-form" class="stack" novalidate>
          <label class="f">Link<input class="input" name="link" placeholder="https://" autocomplete="off" required></label>
          <div id="qty-area"></div>
          <div id="drip-area"></div>
          <div class="charge-box"><span>Charge</span><b id="charge">${money(0, 2)}</b></div>
          <button class="btn block" type="submit" id="submit">${icon('check', 18)} Submit order</button>
        </form>
      </div>`);
    api('GET', `${A}/orders?page=1`).then((r) => { const el = $('#st-orders'); if (el) el.textContent = fmtNum(r.total); }).catch(() => {});

    $('#tiles').onclick = (e) => { const b = e.target.closest('.tile'); if (!b) return; st.platform = b.dataset.p; st.cat = null; st.svc = null; ROUTES.new(); };
    const svcLabel = (s) => `<span class="chip">${s.id}</span>${esc(s.name)} ${s.badge ? `<span class="new-tag">${esc(s.badge)}</span>` : ''}`;
    const syncPickers = () => {
      const c = cat.categories.find((x) => x.id === st.cat), s = cat.services.find((x) => x.id === st.svc);
      $('#cat-txt').textContent = c ? c.name : 'No categories available';
      $('#svc-txt').innerHTML = s ? `${svcLabel(s)} <span class="price">${money(s.type === 'Package' ? s.rate : s.rate, 4)}${s.type === 'Package' ? '' : ' / 1K'}</span>` : 'No services in this category';
      drawService();
    };
    $('#pick-cat').onclick = () => pickSheet({ title: 'Select category', items: catsFor(), selected: st.cat, searchText: (c) => c.name, render: (c) => `<span class="nm">${esc(c.name)}</span>`, onPick: (c) => { st.cat = c.id; st.svc = svcsFor(c.id)[0]?.id ?? null; syncPickers(); } });
    $('#pick-svc').onclick = () => pickSheet({ title: 'Select service', items: svcsFor(st.cat), selected: st.svc, searchText: (s) => `${s.id} ${s.name}`, render: (s) => `<span class="chip">${s.id}</span><span class="nm">${esc(s.name)}</span><span class="price">${money(s.rate, 4)}</span>`, onPick: (s) => { st.svc = s.id; syncPickers(); } });
    $('#gsearch').onfocus = () => {
      $('#gsearch').blur();
      pickSheet({ title: 'Search services', items: cat.services, selected: st.svc, searchText: (s) => `${s.id} ${s.name} ${cat.categories.find((c) => c.id === s.category_id)?.name || ''}`, render: (s) => `<span class="chip">${s.id}</span><span class="nm">${esc(s.name)}</span><span class="price">${money(s.rate, 4)}</span>`, onPick: (s) => { st.svc = s.id; st.cat = s.category_id; st.platform = 'all'; ROUTES.new(); } });
    };

    const form = $('#order-form');
    const curSvc = () => cat.services.find((x) => x.id === st.svc);
    function drawService() {
      const s = curSvc();
      $('#svc-info').innerHTML = s ? `<div class="info-box"><div class="kv"><span>Min ${fmtNum(s.min)}</span><span>Max ${fmtNum(s.max)}</span>${s.avg_time ? `<span>Avg ${esc(s.avg_time)}</span>` : ''}<span>${s.refill ? 'Refill' : 'No refill'}</span>${s.cancel ? '<span>Cancel</span>' : ''}${s.dripfeed ? '<span>Drip-feed</span>' : ''}</div>${s.description ? `<div class="desc">${esc(s.description)}</div>` : ''}</div>` : '';
      const q = $('#qty-area');
      if (!s) { q.innerHTML = ''; $('#drip-area').innerHTML = ''; $('#submit').disabled = true; return; }
      $('#submit').disabled = false;
      if (s.type === 'Custom Comments') q.innerHTML = `<label class="f">Comments (one per line)<textarea class="input" name="comments" placeholder="Nice post!&#10;Great content"></textarea></label><label class="f">Quantity<input class="input" name="quantity" readonly value="0"></label>`;
      else if (s.type === 'Package') q.innerHTML = `<label class="f">Package quantity<input class="input" name="quantity" readonly value="${s.package_qty}"></label>`;
      else q.innerHTML = `<label class="f">Quantity<input class="input" name="quantity" type="number" inputmode="numeric" min="${s.min}" max="${s.max}" placeholder="${fmtNum(s.min)} - ${fmtNum(s.max)}"></label>`;
      $('#drip-area').innerHTML = s.dripfeed ? `<label class="check"><input type="checkbox" id="drip"> Drip-feed (deliver in scheduled runs)</label><div class="field-row hidden" id="drip-f" style="margin-top:12px"><label class="f">Runs<input class="input" name="runs" type="number" min="2" max="1000" value="3"></label><label class="f">Interval (minutes)<input class="input" name="interval" type="number" min="1" max="1440" value="30"></label><div class="hint" style="align-self:end">Quantity is per run. Total = quantity x runs.</div></div>` : '';
      const d = $('#drip'); if (d) d.onchange = () => { $('#drip-f').classList.toggle('hidden', !d.checked); calc(); };
      calc();
    }
    function calc() {
      const s = curSvc(); if (!s) return;
      const fd = Object.fromEntries(new FormData(form));
      let qty = parseInt(fd.quantity, 10) || 0;
      if (s.type === 'Custom Comments') { qty = String(fd.comments || '').split('\n').map((x) => x.trim()).filter(Boolean).length; form.elements.quantity.value = qty; }
      let charge = s.type === 'Package' ? s.rate : (s.rate / 1000) * qty;
      if ($('#drip')?.checked) charge *= Math.max(parseInt(fd.runs, 10) || 0, 0);
      $('#charge').textContent = money(charge, 4 > 2 && charge < 1 ? 4 : 2);
    }
    form.addEventListener('input', calc);
    form.onsubmit = async (e) => {
      e.preventDefault();
      const s = curSvc(); if (!s) return;
      const fd = Object.fromEntries(new FormData(form));
      const body = { service: s.id, link: fd.link, quantity: fd.quantity, comments: fd.comments };
      if ($('#drip')?.checked) { body.runs = fd.runs; body.interval = fd.interval; }
      const btn = $('#submit'); btn.disabled = true;
      try {
        const r = await api('POST', `${A}/orders`, body);
        toast(`Order #${r.order} placed. Charged ${money(r.charge, 4)}`);
        form.reset(); await refreshMe(); ROUTES.new();
      } catch (ex) { toast(ex.message, 'err'); btn.disabled = false; }
    };
    syncPickers();
  };

  ROUTES.bulk = async () => {
    view(`<div class="card stack"><h3>Bulk order</h3><div class="alert">${icon('info', 18)}<span>One order per line in this format: <b class="mono">service_id|quantity|link</b>. Up to 100 lines.</span></div>
      <textarea class="input mono" id="bulk" style="min-height:200px" placeholder="1001|1000|https://example.com/post1&#10;1002|500|https://example.com/post2"></textarea>
      <button class="btn" id="go">${icon('check', 18)} Submit orders</button><div id="bulk-res"></div></div>`);
    $('#go').onclick = async () => {
      const btn = $('#go'); btn.disabled = true;
      try {
        const r = await api('POST', `${A}/orders/bulk`, { orders: $('#bulk').value });
        const okN = r.results.filter((x) => x.order).length;
        $('#bulk-res').innerHTML = `<div class="alert ${okN === r.results.length ? 'good' : 'warn'}">${okN} of ${r.results.length} orders placed.</div><div class="table-wrap" style="margin-top:12px"><table class="t"><tr><th>Line</th><th>Result</th></tr>${r.results.map((x) => `<tr><td>${x.line}</td><td>${x.order ? `Order #${x.order} (${money(x.charge, 4)})` : `<span style="color:var(--bad)">${esc(x.error)}</span>`}</td></tr>`).join('')}</table></div>`;
        await refreshMe();
      } catch (e) { toast(e.message, 'err'); }
      btn.disabled = false;
    };
  };

  ROUTES.orders = async () => {
    const st = { status: 'All', q: '', page: 1 };
    const STATUSES = ['All', 'Pending', 'Processing', 'In progress', 'Completed', 'Partial', 'Canceled'];
    view(`<div class="card"><div class="card-head"><h3>Orders history</h3><div class="input-icon" style="min-width:min(260px,100%)">${icon('search', 18)}<input class="input" id="oq" placeholder="Order ID or link"></div></div>
      <div class="row" id="chips" style="margin-bottom:14px">${STATUSES.map((s) => `<button class="btn ghost sm ${s === 'All' ? 'active' : ''}" data-s="${s}">${s}</button>`).join('')}</div><div id="tbl"></div></div>`);
    async function load() {
      const qs = new URLSearchParams({ status: st.status, q: st.q, page: st.page });
      const r = await api('GET', `${A}/orders?${qs}`);
      $('#tbl').innerHTML = r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>ID</th><th>Date</th><th>Link</th><th>Service</th><th class="right">Charge</th><th class="right">Qty</th><th class="right">Start</th><th class="right">Remains</th><th>Status</th><th></th></tr></thead><tbody>${r.rows.map((o) => `<tr>
        <td><b>${o.id}</b></td><td class="nowrap">${fmtDate(o.created_at)}</td><td class="link-cell" title="${esc(o.link)}">${esc(o.link)}</td><td class="name-cell">${esc(o.service)}${o.is_dripfeed ? ` <span class="badge info">${o.runs_done}/${o.runs} runs</span>` : ''}</td>
        <td class="right nowrap">${money(o.charge, 4)}</td><td class="right">${fmtNum(o.quantity)}</td><td class="right">${o.start_count ?? '-'}</td><td class="right">${o.remains ?? '-'}</td><td>${badge(o.status)}</td>
        <td class="nowrap">${o.refill && o.status === 'Completed' ? `<button class="btn ghost sm" data-refill="${o.id}">Refill</button>` : ''}${o.cancel && ['Pending', 'In progress'].includes(o.status) ? ` <button class="btn ghost sm" data-cancel="${o.id}">Cancel</button>` : ''}${o.is_dripfeed && ['In progress', 'Pending'].includes(o.status) ? ` <button class="btn ghost sm" data-cancel="${o.id}">Stop</button>` : ''}</td></tr>`).join('')}</tbody></table></div>${pager(r.page, r.pages)}` : emptyState('box', 'No orders found');
    }
    $('#chips').onclick = (e) => { const b = e.target.closest('[data-s]'); if (!b) return; st.status = b.dataset.s; st.page = 1; $$('#chips .btn').forEach((x) => x.classList.toggle('active', x === b)); load(); };
    $('#oq').oninput = debounce((e) => { st.q = e.target.value; st.page = 1; load(); });
    $('#tbl').onclick = async (e) => {
      const p = e.target.closest('[data-page]'), rf = e.target.closest('[data-refill]'), cn = e.target.closest('[data-cancel]');
      try {
        if (p) { st.page = +p.dataset.page; load(); }
        if (rf) { await api('POST', `${A}/orders/${rf.dataset.refill}/refill`); toast('Refill requested'); }
        if (cn && await confirmBox('Cancel / stop this order? Unused balance is refunded.', 'Yes, cancel')) { const r = await api('POST', `${A}/orders/${cn.dataset.cancel}/cancel`); toast(r.requested ? 'Cancel requested' : 'Order canceled'); await refreshMe(); load(); }
      } catch (ex) { toast(ex.message, 'err'); }
    };
    load().catch((e) => toast(e.message, 'err'));
  };

  ROUTES.refills = async () => {
    const r = await api('GET', `${A}/refills`);
    view(`<div class="card"><h3>Refill history</h3>${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>ID</th><th>Order</th><th>Service</th><th>Link</th><th>Date</th><th>Status</th></tr></thead><tbody>${r.rows.map((x) => `<tr><td>${x.id}</td><td>#${x.order_id}</td><td class="name-cell">${esc(x.service)}</td><td class="link-cell">${esc(x.link)}</td><td class="nowrap">${fmtDate(x.created_at)}</td><td>${badge(x.status)}</td></tr>`).join('')}</tbody></table></div>` : emptyState('refresh', 'No refill requests yet')}</div>`);
  };

  ROUTES.services = async () => {
    loading();
    const cat = await catalog(true);
    view(`<div class="card stack"><div class="card-head"><h3>Services</h3><div class="input-icon" style="min-width:min(300px,100%)">${icon('search', 18)}<input class="input" id="sq" placeholder="Search by name or ID"></div></div>
      <div class="row" id="pf"><button class="btn ghost sm active" data-p="all">All</button>${[...new Set(cat.categories.map((c) => c.platform))].map((p) => `<button class="btn ghost sm" data-p="${p}">${esc(PLATFORM_LABEL[p] || p)}</button>`).join('')}</div><div id="svc-tbl"></div></div>`);
    let plat = 'all', q = '';
    const draw = () => {
      const ql = q.toLowerCase();
      const blocks = cat.categories.filter((c) => plat === 'all' || c.platform === plat).map((c) => {
        const list = cat.services.filter((s) => s.category_id === c.id && (!ql || `${s.id} ${s.name}`.toLowerCase().includes(ql)));
        if (!list.length) return '';
        return `<h4 style="margin:18px 0 8px">${esc(c.name)}</h4><div class="table-wrap"><table class="t"><thead><tr><th>ID</th><th>Service</th><th class="right">Rate / 1K</th><th class="right">Min</th><th class="right">Max</th><th>Avg time</th><th>Refill</th><th>Cancel</th></tr></thead><tbody>${list.map((s) => `<tr><td><span class="chip">${s.id}</span></td><td class="name-cell">${esc(s.name)}${s.type === 'Package' ? ' <span class="badge info">Package</span>' : ''}${s.description ? `<div class="hint">${esc(s.description.slice(0, 160))}</div>` : ''}</td><td class="right nowrap"><span class="price">${money(s.rate, 4)}</span></td><td class="right">${fmtNum(s.min)}</td><td class="right">${fmtNum(s.max)}</td><td>${esc(s.avg_time) || '-'}</td><td>${s.refill ? badge('Yes').replace('muted', 'good') : '<span class="muted">No</span>'}</td><td>${s.cancel ? 'Yes' : '<span class="muted">No</span>'}</td></tr>`).join('')}</tbody></table></div>`;
      }).join('');
      $('#svc-tbl').innerHTML = blocks || emptyState('server', 'No services found');
    };
    $('#sq').oninput = debounce((e) => { q = e.target.value; draw(); });
    $('#pf').onclick = (e) => { const b = e.target.closest('[data-p]'); if (!b) return; plat = b.dataset.p; $$('#pf .btn').forEach((x) => x.classList.toggle('active', x === b)); draw(); };
    draw();
  };

  ROUTES.funds = async () => {
    const [d] = await Promise.all([api('GET', `${A}/funds`), refreshMe()]);
    const methods = S.cfg.payment_methods;
    view(`<div class="stats"><div class="stat"><div class="ico g">${icon('wallet', 24)}</div><div><div class="lbl">Current balance</div><div class="val">${money(S.user.balance, 2)}</div></div></div></div>
      <div class="card stack"><h3>Add funds</h3>${methods.length ? `<form id="fund-form" class="stack" novalidate>
        <label class="f">Payment method<select class="input" name="method" id="pm">${methods.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')}</select></label>
        <div class="alert" id="pm-info"></div>
        <div class="field-row"><label class="f"><span id="amt-lbl">Amount</span><input class="input" name="amount" type="number" step="any" min="0" inputmode="decimal" required></label><label class="f">Sender number / account (optional)<input class="input" name="sender" maxlength="60"></label></div>
        <label class="f">Transaction ID<input class="input" name="txn_id" maxlength="80" required></label>
        <div class="hint" id="usd-eq"></div><button class="btn" type="submit">${icon('check', 18)} Submit payment</button></form>` : '<div class="alert warn">No payment method is available right now. Please open a support ticket.</div>'}</div>
      <div class="card"><h3>Payment history</h3>${d.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>ID</th><th>Date</th><th>Method</th><th class="right">Paid</th><th class="right">Credit</th><th>Txn ID</th><th>Status</th></tr></thead><tbody>${d.rows.map((f) => `<tr><td>${f.id}</td><td class="nowrap">${fmtDate(f.created_at)}</td><td>${esc(f.method)}</td><td class="right nowrap">${f.local_amount} ${esc(f.local_currency)}</td><td class="right nowrap">${money(f.amount, 2)}</td><td class="mono">${esc(f.txn_id)}</td><td>${badge(f.status)}${f.note ? `<div class="hint">${esc(f.note)}</div>` : ''}</td></tr>`).join('')}</tbody></table></div>` : emptyState('wallet', 'No payments yet')}</div>
      <div class="card"><h3>Balance activity</h3>${d.transactions.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Date</th><th>Type</th><th class="right">Amount</th><th class="right">Balance</th><th>Ref</th></tr></thead><tbody>${d.transactions.map((t) => `<tr><td class="nowrap">${fmtDate(t.created_at)}</td><td>${esc(t.kind.replace('_', ' '))}</td><td class="right nowrap" style="color:var(--${t.amount >= 0 ? 'good' : 'bad'})">${t.amount >= 0 ? '+' : ''}${money(t.amount, 4)}</td><td class="right nowrap">${money(t.balance_after, 2)}</td><td class="muted">${esc(t.ref || '')}</td></tr>`).join('')}</tbody></table></div>` : emptyState('history', 'No activity yet')}</div>`);
    const form = $('#fund-form'); if (!form) return;
    const upd = () => {
      const m = methods.find((x) => x.id === form.method.value);
      $('#pm-info').innerHTML = `${icon('info', 18)}<span>${esc(m.instructions)}</span>`;
      $('#amt-lbl').textContent = `Amount (${m.currency})`;
      const a = Number(form.amount.value) || 0;
      $('#usd-eq').textContent = `You will receive $${(a / m.rate).toFixed(2)} (rate: 1 USD = ${m.rate} ${m.currency}). Minimum $${Math.max(m.min, S.cfg.min_deposit)}.`;
    };
    form.addEventListener('input', upd); upd();
    form.onsubmit = async (e) => {
      e.preventDefault();
      try { await api('POST', `${A}/funds`, Object.fromEntries(new FormData(form))); toast('Payment submitted. It will be credited after review.'); ROUTES.funds(); }
      catch (ex) { toast(ex.message, 'err'); }
    };
  };

  ROUTES.tickets = async (id) => {
    if (id) return ticketView(id);
    const r = await api('GET', `${A}/tickets`);
    view(`<div class="card stack"><h3>New ticket</h3><form id="tk-form" class="stack" novalidate><label class="f">Subject<input class="input" name="subject" maxlength="120" required></label><label class="f">Message<textarea class="input" name="message" maxlength="5000" required placeholder="Describe your issue. Include order IDs if relevant."></textarea></label><button class="btn" type="submit">${icon('send', 18)} Send ticket</button></form></div>
      <div class="card"><h3>My tickets</h3>${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>ID</th><th>Subject</th><th>Updated</th><th>Status</th></tr></thead><tbody>${r.rows.map((t) => `<tr style="cursor:pointer" data-t="${t.id}"><td>#${t.id}</td><td><b>${esc(t.subject)}</b> ${t.user_unread ? '<span class="badge warn">New reply</span>' : ''}</td><td class="nowrap">${fmtDate(t.updated_at)}</td><td>${badge(t.status)}</td></tr>`).join('')}</tbody></table></div>` : emptyState('message', 'No tickets yet')}</div>`);
    $('#tk-form').onsubmit = async (e) => { e.preventDefault(); try { const t = await api('POST', `${A}/tickets`, Object.fromEntries(new FormData(e.target))); toast('Ticket created'); location.hash = `#/tickets/${t.id}`; } catch (ex) { toast(ex.message, 'err'); } };
    $$('[data-t]').forEach((tr) => (tr.onclick = () => (location.hash = `#/tickets/${tr.dataset.t}`)));
  };
  async function ticketView(id) {
    const r = await api('GET', `${A}/tickets/${id}`); await refreshMe();
    view(`<div class="card stack"><div class="row between"><div><h3 style="margin:0">#${r.ticket.id} ${esc(r.ticket.subject)}</h3></div>${badge(r.ticket.status)}</div>
      <div class="stack">${r.messages.map((m) => `<div class="msg ${m.author === 'user' ? 'me' : ''}"><b>${m.author === 'user' ? 'You' : 'Support'}</b><div>${esc(m.body)}</div><small>${fmtDate(m.created_at)}</small></div>`).join('')}</div>
      <form id="rp" class="stack"><textarea class="input" name="message" placeholder="Write a reply..." required></textarea><div class="row"><button class="btn" type="submit">${icon('send', 18)} Reply</button><a class="btn ghost" href="#/tickets">Back</a></div></form></div>`);
    $('#rp').onsubmit = async (e) => { e.preventDefault(); try { await api('POST', `${A}/tickets/${id}/reply`, Object.fromEntries(new FormData(e.target))); ticketView(id); } catch (ex) { toast(ex.message, 'err'); } };
  }

  ROUTES.affiliates = async () => {
    const a = await api('GET', `${A}/affiliates`);
    const link = `${location.origin}/?ref=${a.ref_code}#/register`;
    view(`<div class="stats"><div class="stat"><div class="ico g">${icon('wallet', 24)}</div><div><div class="lbl">Available commission</div><div class="val">${money(a.balance, 2)}</div></div></div><div class="stat"><div class="ico">${icon('trending', 24)}</div><div><div class="lbl">Total earned</div><div class="val">${money(a.earned, 2)}</div></div></div><div class="stat"><div class="ico p">${icon('users', 24)}</div><div><div class="lbl">Referrals</div><div class="val">${a.referrals.length}</div></div></div></div>
      <div class="card stack"><h3>Your referral link</h3><p class="muted" style="margin:0">Earn <b>${a.percent}%</b> commission on every deposit made by users who sign up with your link.</p><div class="kbd"><input class="input" readonly value="${esc(link)}" id="reflink"><button class="icon-btn" id="cp" aria-label="Copy">${icon('copy', 18)}</button></div>
      <div class="row"><button class="btn good" id="payout" ${a.balance <= 0 ? 'disabled' : ''}>${icon('wallet', 18)} Move commission to balance</button><span class="hint">Minimum ${money(a.min_payout, 2)}</span></div></div>
      <div class="card"><h3>Referred users</h3>${a.referrals.length ? `<div class="table-wrap"><table class="t"><tr><th>Username</th><th>Joined</th></tr>${a.referrals.map((r) => `<tr><td>${esc(r.username)}</td><td>${fmtDate(r.created_at)}</td></tr>`).join('')}</table></div>` : emptyState('users', 'No referrals yet')}</div>`);
    $('#cp').onclick = () => copyText(link);
    $('#payout').onclick = async () => { try { const r = await api('POST', `${A}/affiliates/payout`); toast(`${money(r.amount, 2)} added to your balance`); await refreshMe(); ROUTES.affiliates(); } catch (e) { toast(e.message, 'err'); } };
  };

  ROUTES.updates = async () => {
    const r = await api('GET', `${A}/updates`);
    const ic = { news: 'bell', services: 'server', maintenance: 'alert' };
    view(`<div class="card"><h3>Updates</h3>${r.rows.length ? `<div class="stack">${r.rows.map((u) => `<div class="row" style="align-items:flex-start;flex-wrap:nowrap"><div class="stat" style="padding:10px;box-shadow:none"><div class="ico ${u.kind === 'maintenance' ? 'o' : u.kind === 'services' ? 'p' : ''}" style="width:38px;height:38px">${icon(ic[u.kind] || 'bell', 20)}</div></div><div style="min-width:0"><b>${esc(u.title)}</b> <span class="badge muted">${esc(u.kind)}</span><div class="desc">${esc(u.body)}</div><div class="hint">${fmtDate(u.created_at)}</div></div></div>`).join('')}</div>` : emptyState('bell', 'No updates yet')}</div>`);
  };

  ROUTES.api = async () => {
    const url = `${location.origin}/api/v2`;
    const row = (a, b, c) => `<tr><td class="mono"><b>${a}</b></td><td class="mono">${b}</td><td>${c}</td></tr>`;
    view(`<div class="card stack"><h3>API access</h3>
      <label class="f">API URL<div class="kbd"><input class="input" readonly value="${esc(url)}"><button class="icon-btn" data-cp="${esc(url)}" aria-label="Copy">${icon('copy', 18)}</button></div></label>
      <label class="f">API key<div class="kbd"><input class="input" readonly id="apikey" value="${esc(S.user.api_key)}"><button class="icon-btn" id="cpk" aria-label="Copy">${icon('copy', 18)}</button><button class="btn ghost sm" id="regen">${icon('refresh', 16)} Regenerate</button></div></label>
      <div class="alert warn">${icon('lock', 18)}<span>Keep your key private. Anyone with it can spend your balance. HTTP method: <b>POST</b>, response format: <b>JSON</b>.</span></div></div>
      <div class="card stack"><h3>Methods</h3><div class="table-wrap"><table class="t"><thead><tr><th>Action</th><th>Parameters</th><th>Response</th></tr></thead><tbody>
      ${row('services', 'key, action=services', 'List of services: service, name, type, category, rate, min, max, refill, cancel, dripfeed')}
      ${row('add', 'key, action=add, service, link, quantity (or comments), runs, interval', '{ "order": 23501 }')}
      ${row('status', 'key, action=status, order (or orders=1,2,3)', '{ "charge", "start_count", "status", "remains", "currency" }')}
      ${row('refill', 'key, action=refill, order (or orders)', '{ "refill": 1 }')}
      ${row('refill_status', 'key, action=refill_status, refill', '{ "status": "Completed" }')}
      ${row('cancel', 'key, action=cancel, orders=1,2,3', '[ { "order": 1, "cancel": 1 } ]')}
      ${row('balance', 'key, action=balance', '{ "balance": "12.34", "currency": "USD" }')}</tbody></table></div>
      <h4>Example</h4><div class="codebox">curl -X POST ${esc(url)} \\
  -d key=YOUR_API_KEY -d action=add \\
  -d service=1 -d link=https://example.com/post -d quantity=1000</div></div>`);
    $$('[data-cp]').forEach((b) => (b.onclick = () => copyText(b.dataset.cp)));
    $('#cpk').onclick = () => copyText($('#apikey').value);
    $('#regen').onclick = async () => { if (!(await confirmBox('Generate a new API key? The old key stops working immediately.', 'Regenerate'))) return; const r = await api('POST', `${A}/me/api-key`); S.user.api_key = r.api_key; $('#apikey').value = r.api_key; toast('New API key generated'); };
  };

  ROUTES.dripfeeds = async () => {
    const r = await api('GET', `${A}/dripfeeds`);
    view(`<div class="card"><h3>Dripfeeds</h3>${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>ID</th><th>Service</th><th>Link</th><th class="right">Total qty</th><th>Progress</th><th>Interval</th><th>Next run</th><th>Status</th><th></th></tr></thead><tbody>${r.rows.map((o) => `<tr><td>${o.id}</td><td class="name-cell">${esc(o.service)}</td><td class="link-cell" title="${esc(o.link)}">${esc(o.link)}</td><td class="right">${fmtNum(o.quantity)}</td><td><div class="progress"><i style="width:${Math.round((o.runs_done / o.runs) * 100)}%"></i></div><div class="hint">${o.runs_done} / ${o.runs} runs</div></td><td>${o.interval_min} min</td><td class="nowrap">${o.next_run && ['In progress', 'Pending'].includes(o.status) ? fmtDate(o.next_run) : '-'}</td><td>${badge(o.status)}</td><td>${['In progress', 'Pending'].includes(o.status) ? `<button class="btn ghost sm" data-stop="${o.id}">${icon('stop', 14)} Stop</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : emptyState('drip', 'No drip-feed orders. Enable drip-feed when placing an order on a supported service.')}</div>`);
    $$('[data-stop]').forEach((b) => (b.onclick = async () => { if (!(await confirmBox('Stop this drip-feed? Runs not yet started are refunded.', 'Stop'))) return; try { await api('POST', `${A}/orders/${b.dataset.stop}/cancel`); toast('Drip-feed stopped'); await refreshMe(); ROUTES.dripfeeds(); } catch (e) { toast(e.message, 'err'); } }));
  };

  ROUTES.coupon = async () => {
    const h = await api('GET', `${A}/coupon`);
    view(`<div class="card stack" style="max-width:520px"><h3>Redeem coupon</h3><p class="muted" style="margin:0">Enter a coupon code to add bonus balance to your account.</p><form id="cp-form" class="stack"><label class="f">Coupon code<input class="input" name="code" maxlength="40" autocomplete="off" required></label><button class="btn" type="submit">${icon('gift', 18)} Redeem</button></form></div>
      <div class="card"><h3>Redeemed coupons</h3>${h.rows.length ? `<div class="table-wrap"><table class="t"><tr><th>Code</th><th class="right">Amount</th><th>Date</th></tr>${h.rows.map((x) => `<tr><td class="mono">${esc(x.code)}</td><td class="right">${money(x.amount, 2)}</td><td>${fmtDate(x.created_at)}</td></tr>`).join('')}</table></div>` : emptyState('ticket', 'No coupons redeemed yet')}</div>`);
    $('#cp-form').onsubmit = async (e) => { e.preventDefault(); try { const r = await api('POST', `${A}/coupon`, Object.fromEntries(new FormData(e.target))); toast(`${money(r.amount, 2)} added to your balance`); await refreshMe(); ROUTES.coupon(); } catch (ex) { toast(ex.message, 'err'); } };
  };

  ROUTES.account = async () => {
    view(`<div class="card stack" style="max-width:520px"><h3>Account</h3><div class="field-row"><label class="f">Username<input class="input" readonly value="${esc(S.user.username)}"></label><label class="f">Email<input class="input" readonly value="${esc(S.user.email)}"></label></div>${S.user.discount ? `<div class="alert good">${icon('check', 18)}<span>You get a personal discount of ${S.user.discount}% on all services.</span></div>` : ''}</div>
      <div class="card stack" style="max-width:520px"><h3>Change password</h3><form id="pw" class="stack"><label class="f">Current password<input class="input" type="password" name="current" autocomplete="current-password" required></label><label class="f">New password<input class="input" type="password" name="next" autocomplete="new-password" minlength="6" required></label><button class="btn" type="submit">Update password</button></form></div>`);
    $('#pw').onsubmit = async (e) => { e.preventDefault(); try { await api('POST', `${A}/me/password`, Object.fromEntries(new FormData(e.target))); toast('Password updated'); e.target.reset(); } catch (ex) { toast(ex.message, 'err'); } };
  };

  boot();
})();

/* Admin panel */
(() => {
  const { icon, esc, $, $$, api, toast, modal, confirmBox, fmtDate, fmtNum, badge, debounce, pager, PLATFORM_LABEL } = UI;
  const AA = '/api/app/admin';
  const S = { user: null, cats: [], providers: [] };
  const usd = (n, d = 2) => `$${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: Math.max(d, 4) })}`;
  const view = (h) => { $('#view').innerHTML = h; };
  const loading = () => view('<div class="card stack"><div class="skeleton" style="width:40%"></div><div class="skeleton"></div><div class="skeleton" style="width:70%"></div></div>');
  const empty = (ic, t) => `<div class="empty">${icon(ic, 34)}<div>${esc(t)}</div></div>`;
  const opt = (v, label, sel) => `<option value="${esc(v)}" ${String(sel) === String(v) ? 'selected' : ''}>${esc(label)}</option>`;
  const fd = (form) => Object.fromEntries(new FormData(form));
  const PLATFORMS = Object.keys(PLATFORM_LABEL).filter((p) => p !== 'all');

  const NAV = [
    { id: 'dashboard', label: 'Dashboard', icon: 'grid' }, { id: 'orders', label: 'Orders', icon: 'cart' },
    { id: 'services', label: 'Services & Packages', icon: 'box' }, { id: 'categories', label: 'Categories', icon: 'folder' },
    { id: 'providers', label: 'Providers (API)', icon: 'database' }, { id: 'users', label: 'Users', icon: 'users' },
    { id: 'funds', label: 'Payments', icon: 'wallet' }, { id: 'tickets', label: 'Tickets', icon: 'message' },
    { id: 'refills', label: 'Refills', icon: 'refresh' }, { id: 'coupons', label: 'Coupons', icon: 'ticket' },
    { id: 'updates', label: 'Updates', icon: 'bell' }, { id: 'settings', label: 'Settings', icon: 'sliders' },
  ];
  const ROUTES = {};

  async function boot() {
    let cfg = {};
    try { cfg = await api('GET', '/api/app/config'); } catch { /* ignore */ }
    document.title = `Admin - ${cfg.site_name || 'Panel'}`;
    try { S.user = (await api('GET', '/api/app/me')).user; } catch { S.user = null; }
    if (!S.user) return loginView(cfg);
    if (S.user.role !== 'admin') {
      $('#app').innerHTML = `<div class="landing"><div class="hero"><div class="card auth-card stack"><h2>Access denied</h2><p class="muted">This account is not an administrator.</p><a class="btn" href="/">Back to panel</a></div></div></div>`;
      return;
    }
    shell(cfg);
    window.addEventListener('hashchange', route);
    route();
  }
  function loginView(cfg) {
    $('#app').innerHTML = `<div class="landing"><div class="hero"><div class="card auth-card stack" style="text-align:left"><div class="row"><div class="logo">${icon('shield', 22)}</div><h2>Admin sign in</h2></div>
      <form id="lf" class="stack"><label class="f">Username or email<input class="input" name="username" autocomplete="username" required></label><label class="f">Password<input class="input" type="password" name="password" autocomplete="current-password" required></label><div class="alert bad hidden" id="le"></div><button class="btn block" type="submit">Sign in</button></form>
      <div class="hint">First time? <a href="/#/register">Register</a> on the main site: the first account created becomes the admin.</div></div></div></div>`;
    $('#lf').onsubmit = async (e) => { e.preventDefault(); try { await api('POST', '/api/app/login', fd(e.target)); location.reload(); } catch (ex) { $('#le').textContent = ex.message; $('#le').classList.remove('hidden'); } };
  }
  function shell(cfg) {
    $('#app').innerHTML = `<div class="shell"><aside class="sidebar"><div class="brand"><div class="logo">${icon('shield', 22)}</div><div><b>${esc(cfg.site_name || 'Panel')}</b><small>Admin panel</small></div></div>
      <nav class="nav" id="nav">${NAV.map((n) => `<a href="#/${n.id}" data-id="${n.id}">${icon(n.icon, 20)}<span>${n.label}</span><span class="count hidden" id="cnt-${n.id}"></span></a>`).join('')}<div class="sep">Site</div><a href="/">${icon('home', 20)}<span>User panel</span></a></nav>
      <div style="margin-top:auto" class="nav"><a href="#" id="logout">${icon('logout', 20)}<span>Sign out</span></a></div></aside><div class="scrim" data-nav-close></div>
      <div class="main"><header class="topbar"><button class="icon-btn burger" id="burger" aria-label="Menu">${icon('menu', 20)}</button><h2 id="page-title"></h2><div class="spacer"></div><button class="icon-btn" id="theme" aria-label="Theme">${icon('moon', 20)}</button><div class="avatar">${esc(S.user.username[0])}</div></header><main class="content" id="view"></main></div></div>`;
    $('#burger').onclick = () => document.body.classList.toggle('nav-open');
    $$('[data-nav-close]').forEach((b) => (b.onclick = () => document.body.classList.remove('nav-open')));
    $('#theme').onclick = UI.toggleTheme;
    $('#logout').onclick = async (e) => { e.preventDefault(); await api('POST', '/api/app/logout').catch(() => {}); location.href = '/'; };
  }
  async function route() {
    document.body.classList.remove('nav-open');
    const page = location.hash.replace(/^#\/?/, '').split('/')[0] || 'dashboard';
    const r = ROUTES[page] || ROUTES.dashboard;
    $$('#nav a[data-id]').forEach((a) => a.classList.toggle('on', a.dataset.id === page));
    $('#page-title').textContent = (NAV.find((n) => n.id === page) || NAV[0]).label;
    window.scrollTo(0, 0);
    loading();
    try { await r(); } catch (e) { view(`<div class="card empty">${icon('alert', 28)}<div>${esc(e.message)}</div></div>`); }
  }
  async function loadRefs() {
    const [c, p] = await Promise.all([api('GET', `${AA}/categories`), api('GET', `${AA}/providers`)]);
    S.cats = c.rows; S.providers = p.rows;
  }
  const actionBtn = async (btn, fn) => { btn.disabled = true; try { await fn(); } catch (e) { toast(e.message, 'err'); } finally { btn.disabled = false; } };

  /* ---------- dashboard ---------- */
  ROUTES.dashboard = async () => {
    const s = await api('GET', `${AA}/stats`);
    for (const [id, n] of [['funds', s.pending_funds], ['tickets', s.open_tickets]]) { const el = $(`#cnt-${id}`); if (el) { el.textContent = n; el.classList.toggle('hidden', !n); } }
    const profit = s.revenue - s.cost;
    view(`<div class="stats">
      <div class="stat"><div class="ico">${icon('users', 24)}</div><div><div class="lbl">Users</div><div class="val">${fmtNum(s.users)}</div></div></div>
      <div class="stat"><div class="ico p">${icon('cart', 24)}</div><div><div class="lbl">Orders (today ${s.orders_today})</div><div class="val">${fmtNum(s.orders)}</div></div></div>
      <div class="stat"><div class="ico g">${icon('trending', 24)}</div><div><div class="lbl">Revenue</div><div class="val">${usd(s.revenue)}</div></div></div>
      <div class="stat"><div class="ico g">${icon('dollar', 24)}</div><div><div class="lbl">Est. profit</div><div class="val">${usd(profit)}</div></div></div>
      <div class="stat"><div class="ico o">${icon('history', 24)}</div><div><div class="lbl">Active orders</div><div class="val">${fmtNum(s.pending_orders)}</div></div></div>
      <div class="stat"><div class="ico o">${icon('wallet', 24)}</div><div><div class="lbl">Pending payments</div><div class="val">${s.pending_funds}</div></div></div>
      <div class="stat"><div class="ico o">${icon('message', 24)}</div><div><div class="lbl">Tickets to answer</div><div class="val">${s.open_tickets}</div></div></div>
      <div class="stat"><div class="ico">${icon('box', 24)}</div><div><div class="lbl">Active services</div><div class="val">${s.services}</div></div></div></div>
      <div class="card"><div class="card-head"><h3>Providers</h3><a class="btn ghost sm" href="#/providers">Manage</a></div>${s.providers.length ? `<div class="table-wrap"><table class="t"><tr><th>Name</th><th>Balance</th><th>Status</th></tr>${s.providers.map((p) => `<tr><td>${esc(p.name)}</td><td>${p.balance == null ? '-' : `${p.balance} ${esc(p.currency || '')}`}</td><td>${badge(p.status)}</td></tr>`).join('')}</table></div>` : `<div class="alert warn">${icon('alert', 18)}<span>No provider yet. Add your supplier's API URL and key under Providers (API), then import services.</span></div>`}</div>
      <div class="card"><h3>Recent orders</h3>${s.recent_orders.length ? `<div class="table-wrap"><table class="t"><tr><th>ID</th><th>User</th><th>Service</th><th class="right">Charge</th><th>Status</th><th>Date</th></tr>${s.recent_orders.map((o) => `<tr><td>${o.id}</td><td>${esc(o.username)}</td><td class="name-cell">${esc(o.service)}</td><td class="right">${usd(o.charge, 4)}</td><td>${badge(o.status)}</td><td class="nowrap">${fmtDate(o.created_at)}</td></tr>`).join('')}</table></div>` : empty('box', 'No orders yet')}</div>`);
  };

  /* ---------- providers ---------- */
  ROUTES.providers = async () => {
    const r = await api('GET', `${AA}/providers`); S.providers = r.rows;
    view(`<div class="card stack"><h3>Add provider (supplier API)</h3><div class="alert">${icon('info', 18)}<span>Enter the supplier's <b>API URL</b> (for example <span class="mono">https://supplier.com/api/v2</span>) and your <b>API key</b>. The panel will test the connection and read the balance.</span></div>
      <form id="pf" class="stack" novalidate><div class="field-row"><label class="f">Name<input class="input" name="name" required placeholder="My supplier"></label><label class="f">API URL<input class="input" name="api_url" required placeholder="https://supplier.com/api/v2"></label><label class="f">API key<input class="input" name="api_key" required autocomplete="off"></label><label class="f">Rate multiplier<input class="input" name="rate_multiplier" type="number" step="any" value="1"><span class="hint">Use if the supplier prices in another currency (1 = USD)</span></label></div><div><button class="btn" type="submit">${icon('plus', 18)} Connect provider</button></div></form></div>
      <div class="card"><h3>Providers</h3>${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>ID</th><th>Name</th><th>API URL</th><th>Balance</th><th>Services</th><th>Status</th><th></th></tr></thead><tbody>${r.rows.map((p) => `<tr><td>${p.id}</td><td><b>${esc(p.name)}</b></td><td class="link-cell mono" title="${esc(p.api_url)}">${esc(p.api_url)}</td><td class="nowrap">${p.balance == null ? '-' : `${p.balance} ${esc(p.currency || '')}`}</td><td>${p.services}</td><td>${badge(p.status)}</td>
        <td><div class="row" style="flex-wrap:nowrap"><button class="btn ghost sm" data-test="${p.id}">Test</button><button class="btn sm" data-import="${p.id}">${icon('plus', 14)} Import services</button><button class="btn ghost sm" data-sync="${p.id}">${icon('refresh', 14)} Sync prices</button><button class="icon-btn sm" data-edit="${p.id}" aria-label="Edit">${icon('edit', 15)}</button><button class="icon-btn sm" data-del="${p.id}" aria-label="Delete">${icon('trash', 15)}</button></div></td></tr>`).join('')}</tbody></table></div>` : empty('database', 'No providers connected')}</div>`);
    $('#pf').onsubmit = (e) => { e.preventDefault(); actionBtn($('button', e.target), async () => { const b = fd(e.target); b.rate_multiplier = Number(b.rate_multiplier) || 1; const r2 = await api('POST', `${AA}/providers`, b); toast(`Connected. Balance: ${r2.balance ?? 'unknown'} ${r2.currency || ''}`); ROUTES.providers(); }); };
    $('#view').onclick = async (e) => {
      const t = e.target.closest('button'); if (!t) return;
      const id = t.dataset.test || t.dataset.import || t.dataset.sync || t.dataset.edit || t.dataset.del; if (!id) return;
      if (t.dataset.test) actionBtn(t, async () => { const r2 = await api('POST', `${AA}/providers/${id}/test`); toast(`Connected. Balance: ${r2.balance} ${r2.currency || ''}`); ROUTES.providers(); });
      if (t.dataset.import) importDialog(+id);
      if (t.dataset.sync) actionBtn(t, async () => { const r2 = await api('POST', `${AA}/providers/${id}/sync`); toast(`${r2.changed} updated, ${r2.disabled} disabled`); });
      if (t.dataset.edit) editProvider(r.rows.find((p) => p.id === +id));
      if (t.dataset.del && await confirmBox('Delete this provider? Its services will be disabled (existing orders are kept).', 'Delete')) { await api('DELETE', `${AA}/providers/${id}`); toast('Provider deleted'); ROUTES.providers(); }
    };
  };
  function editProvider(p) {
    const m = modal({ title: 'Edit provider', body: `<form class="stack"><label class="f">Name<input class="input" name="name" value="${esc(p.name)}"></label><label class="f">API URL<input class="input" name="api_url" value="${esc(p.api_url)}"></label><label class="f">API key (leave as is to keep)<input class="input" name="api_key" value="${esc(p.api_key)}"></label><label class="f">Rate multiplier<input class="input" name="rate_multiplier" type="number" step="any" value="${p.rate_multiplier}"></label><label class="f">Status<select class="input" name="status">${opt('active', 'Active', p.status)}${opt('disabled', 'Disabled', p.status)}</select></label><button class="btn" type="submit">Save</button></form>` });
    $('form', m.el).onsubmit = (e) => { e.preventDefault(); actionBtn($('button', e.target), async () => { await api('PUT', `${AA}/providers/${p.id}`, fd(e.target)); m.close(); toast('Saved'); ROUTES.providers(); }); };
  }
  async function importDialog(pid) {
    const m = modal({ title: 'Import services', wide: true, body: '<div class="skeleton"></div>' });
    let rows;
    try { rows = (await api('GET', `${AA}/providers/${pid}/services`)).rows; } catch (e) { m.close(); return toast(e.message, 'err'); }
    const cats = [...new Set(rows.map((r) => r.category))];
    const defMarkup = (await api('GET', `${AA}/settings`)).default_markup;
    m.body.innerHTML = `<div class="stack"><div class="alert">${icon('info', 18)}<span>${rows.length} services found. Select categories to import (or leave empty to import everything). Selling price = provider rate x (1 + markup%).</span></div>
      <div class="field-row"><label class="f">Markup %<input class="input" id="mk" type="number" step="any" value="${esc(defMarkup)}"></label><label class="f">Filter categories<input class="input" id="cf" placeholder="Search categories"></label></div>
      <div class="row"><label class="check"><input type="checkbox" id="all"> Select all shown</label><span class="hint" id="sel-n"></span></div>
      <div style="max-height:46vh;overflow:auto;border:1px solid var(--border);border-radius:12px" id="cl"></div>
      <div class="row end"><button class="btn ghost" id="imp-all">Import everything</button><button class="btn" id="imp-sel">${icon('plus', 16)} Import selected</button></div></div>`;
    const picked = new Set();
    const cl = $('#cl', m.el);
    const draw = () => {
      const q = $('#cf', m.el).value.toLowerCase();
      cl.innerHTML = cats.filter((c) => c.toLowerCase().includes(q)).map((c) => {
        const n = rows.filter((r) => r.category === c); const imported = n.filter((r) => r.imported).length;
        return `<label class="pick" style="cursor:pointer"><input type="checkbox" data-c="${esc(c)}" ${picked.has(c) ? 'checked' : ''} style="width:18px;height:18px;accent-color:var(--accent)"><span class="nm">${esc(c)}</span><span class="badge muted">${n.length} services</span>${imported ? `<span class="badge good">${imported} imported</span>` : ''}</label>`;
      }).join('') || empty('search', 'No categories');
      $('#sel-n', m.el).textContent = `${picked.size} categories selected`;
    };
    draw();
    cl.onchange = (e) => { const c = e.target.dataset.c; if (c === undefined) return; e.target.checked ? picked.add(c) : picked.delete(c); draw(); };
    $('#cf', m.el).oninput = debounce(draw, 150);
    $('#all', m.el).onchange = (e) => { const q = $('#cf', m.el).value.toLowerCase(); cats.filter((c) => c.toLowerCase().includes(q)).forEach((c) => (e.target.checked ? picked.add(c) : picked.delete(c))); draw(); };
    const go = (all) => async (e) => {
      if (!all && !picked.size) return toast('Select at least one category', 'err');
      actionBtn(e.currentTarget, async () => {
        const r = await api('POST', `${AA}/providers/${pid}/import`, { markup: Number($('#mk', m.el).value), categories: all ? undefined : [...picked] });
        m.close(); toast(`Imported ${r.added} services (${r.skipped} already existed, ${r.unsupported} unsupported type skipped)`); ROUTES.providers();
      });
    };
    $('#imp-all', m.el).onclick = go(true); $('#imp-sel', m.el).onclick = go(false);
  }

  /* ---------- categories ---------- */
  ROUTES.categories = async () => {
    await loadRefs();
    view(`<div class="card"><div class="card-head"><h3>Categories</h3><button class="btn sm" id="add">${icon('plus', 16)} Add category</button></div>${S.cats.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>ID</th><th>Name</th><th>Platform tile</th><th>Sort</th><th>Services</th><th>Status</th><th></th></tr></thead><tbody>${S.cats.map((c) => `<tr><td>${c.id}</td><td class="name-cell">${esc(c.name)}</td><td>${esc(PLATFORM_LABEL[c.platform] || c.platform)}</td><td>${c.sort}</td><td>${c.services}</td><td>${badge(c.status)}</td><td class="nowrap"><button class="icon-btn sm" data-e="${c.id}" aria-label="Edit">${icon('edit', 15)}</button> <button class="icon-btn sm" data-d="${c.id}" aria-label="Delete">${icon('trash', 15)}</button></td></tr>`).join('')}</tbody></table></div>` : empty('folder', 'No categories yet')}</div>`);
    const dlg = (c) => {
      const m = modal({ title: c ? 'Edit category' : 'Add category', body: `<form class="stack"><label class="f">Name<input class="input" name="name" value="${esc(c?.name || '')}" required></label><div class="field-row"><label class="f">Platform tile<select class="input" name="platform">${PLATFORMS.map((p) => opt(p, PLATFORM_LABEL[p], c?.platform || 'others')).join('')}</select></label><label class="f">Sort order<input class="input" name="sort" type="number" value="${c?.sort || 0}"></label></div><label class="f">Status<select class="input" name="status">${opt('active', 'Active', c?.status || 'active')}${opt('disabled', 'Disabled', c?.status)}</select></label><button class="btn" type="submit">Save</button></form>` });
      $('form', m.el).onsubmit = (e) => { e.preventDefault(); actionBtn($('button', e.target), async () => { await api(c ? 'PUT' : 'POST', `${AA}/categories${c ? '/' + c.id : ''}`, fd(e.target)); m.close(); toast('Saved'); ROUTES.categories(); }); };
    };
    $('#add').onclick = () => dlg();
    $('#view').onclick = async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.e) dlg(S.cats.find((c) => c.id === +b.dataset.e));
      if (b.dataset.d && await confirmBox('Delete this category and all its services? Categories with orders are disabled instead.', 'Delete')) { const r = await api('DELETE', `${AA}/categories/${b.dataset.d}`); toast(r.disabled ? 'Has orders: disabled instead' : 'Deleted'); ROUTES.categories(); }
    };
  };

  /* ---------- services & packages ---------- */
  const svc = { q: '', category: '', provider: '', status: '', type: '', page: 1, sel: new Set() };
  ROUTES.services = async () => {
    await loadRefs();
    view(`<div class="card stack"><div class="card-head"><h3>Services &amp; packages</h3><div class="row"><button class="btn" id="add-svc">${icon('plus', 16)} Add service</button><button class="btn ghost" id="add-pkg">${icon('box', 16)} Add package</button></div></div>
      <div class="field-row"><div class="input-icon">${icon('search', 18)}<input class="input" id="q" placeholder="Name, ID or provider ID" value="${esc(svc.q)}"></div>
        <select class="input" id="fc"><option value="">All categories</option>${S.cats.map((c) => opt(c.id, c.name, svc.category)).join('')}</select>
        <select class="input" id="fp"><option value="">All sources</option><option value="manual" ${svc.provider === 'manual' ? 'selected' : ''}>Manual</option>${S.providers.map((p) => opt(p.id, p.name, svc.provider)).join('')}</select>
        <select class="input" id="ft"><option value="">All types</option>${['Default', 'Package', 'Custom Comments'].map((t) => opt(t, t, svc.type)).join('')}</select>
        <select class="input" id="fs"><option value="">Any status</option>${opt('active', 'Active', svc.status)}${opt('disabled', 'Disabled', svc.status)}</select></div>
      <div class="row hidden" id="bulk"><b id="bn"></b><select class="input" id="ba" style="width:auto"><option value="">Bulk action...</option><option value="enable">Enable</option><option value="disable">Disable</option><option value="markup">Set markup % (provider services)</option><option value="price_percent">Change price by %</option><option value="move">Move to category</option><option value="delete">Delete</option></select><span id="bv"></span><button class="btn sm" id="bgo">Apply</button></div>
      <div id="stbl"></div></div>`);
    const load = async () => {
      const qs = new URLSearchParams({ q: svc.q, category: svc.category, provider: svc.provider, status: svc.status, type: svc.type, page: svc.page });
      const r = await api('GET', `${AA}/services?${qs}`);
      $('#stbl').innerHTML = r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th><input type="checkbox" id="sa" aria-label="Select all"></th><th>ID</th><th>Name</th><th>Category</th><th class="right">Rate</th><th class="right">Cost</th><th class="right">Min</th><th class="right">Max</th><th>Source</th><th>Status</th><th></th></tr></thead><tbody>${r.rows.map((s) => `<tr><td><input type="checkbox" data-s="${s.id}" ${svc.sel.has(s.id) ? 'checked' : ''}></td><td>${s.id}</td><td class="name-cell">${esc(s.name)} ${s.type !== 'Default' ? `<span class="badge info">${esc(s.type)}</span>` : ''}</td><td class="name-cell hint">${esc(s.category)}</td><td class="right nowrap"><span class="price">${usd(s.rate, 4)}</span></td><td class="right nowrap muted">${s.provider_id ? usd(s.provider_rate, 4) : '-'}</td><td class="right">${fmtNum(s.min)}</td><td class="right">${fmtNum(s.max)}</td><td class="nowrap">${s.provider ? `${esc(s.provider)} #${esc(s.provider_service)}` : 'Manual'}</td><td>${badge(s.status)}</td><td class="nowrap"><button class="icon-btn sm" data-e='${esc(JSON.stringify(s))}' aria-label="Edit">${icon('edit', 15)}</button> <button class="icon-btn sm" data-d="${s.id}" aria-label="Delete">${icon('trash', 15)}</button></td></tr>`).join('')}</tbody></table></div><div class="hint" style="margin-top:8px">${fmtNum(r.total)} services. Rate = price per 1000 (or full price for packages). Cost = provider price per 1000.</div>${pager(r.page, r.pages)}` : empty('box', 'No services found. Import from a provider or add one manually.');
      const sa = $('#sa'); if (sa) sa.onchange = () => { $$('[data-s]').forEach((c) => { c.checked = sa.checked; sa.checked ? svc.sel.add(+c.dataset.s) : svc.sel.delete(+c.dataset.s); }); bar(); };
    };
    const bar = () => { $('#bulk').classList.toggle('hidden', !svc.sel.size); $('#bn').textContent = `${svc.sel.size} selected`; };
    const refresh = () => { svc.page = 1; load().catch((e) => toast(e.message, 'err')); };
    $('#q').oninput = debounce((e) => { svc.q = e.target.value; refresh(); });
    [['fc', 'category'], ['fp', 'provider'], ['ft', 'type'], ['fs', 'status']].forEach(([id, k]) => ($('#' + id).onchange = (e) => { svc[k] = e.target.value; refresh(); }));
    $('#ba').onchange = (e) => { const a = e.target.value; $('#bv').innerHTML = ['markup', 'price_percent'].includes(a) ? '<input class="input" id="bval" type="number" step="any" placeholder="%" style="width:110px">' : a === 'move' ? `<select class="input" id="bval" style="width:auto">${S.cats.map((c) => opt(c.id, c.name)).join('')}</select>` : ''; };
    $('#bgo').onclick = (e) => actionBtn(e.currentTarget, async () => {
      const act = $('#ba').value; if (!act) return toast('Choose an action', 'err');
      if (act === 'delete' && !(await confirmBox(`Delete ${svc.sel.size} services? Those with orders are disabled instead.`, 'Delete'))) return;
      const r = await api('POST', `${AA}/services/bulk`, { ids: [...svc.sel], action: act, value: $('#bval')?.value });
      toast(`${r.affected} services updated`); svc.sel.clear(); bar(); load();
    });
    $('#stbl').onclick = async (e) => {
      const c = e.target.closest('[data-s]'), b = e.target.closest('button'), p = e.target.closest('[data-page]');
      if (c) { c.checked ? svc.sel.add(+c.dataset.s) : svc.sel.delete(+c.dataset.s); bar(); }
      if (p) { svc.page = +p.dataset.page; load(); }
      if (b?.dataset.e) serviceDialog(JSON.parse(b.dataset.e), load);
      if (b?.dataset.d && await confirmBox('Delete this service? If it has orders it will only be disabled.', 'Delete')) { const r = await api('DELETE', `${AA}/services/${b.dataset.d}`); toast(r.disabled ? 'Has orders: disabled instead' : 'Deleted'); load(); }
    };
    $('#add-svc').onclick = () => serviceDialog(null, load, 'Default');
    $('#add-pkg').onclick = () => serviceDialog(null, load, 'Package');
    bar(); load().catch((e) => toast(e.message, 'err'));
  };
  function serviceDialog(s, done, forceType) {
    const type = s?.type || forceType || 'Default';
    const m = modal({ title: s ? `Edit service #${s.id}` : type === 'Package' ? 'Add package' : 'Add service', wide: true, body: `<form class="stack" novalidate>
      <div class="field-row"><label class="f">Type<select class="input" name="type" id="t">${['Default', 'Package', 'Custom Comments'].map((t) => opt(t, t === 'Package' ? 'Package (fixed quantity and price)' : t, type)).join('')}</select></label>
        <label class="f">Category<select class="input" name="category_id">${S.cats.map((c) => opt(c.id, c.name, s?.category_id)).join('')}</select></label></div>
      <label class="f">Name<input class="input" name="name" value="${esc(s?.name || '')}" required></label>
      <label class="f">Description<textarea class="input" name="description" style="min-height:80px">${esc(s?.description || '')}</textarea></label>
      <div class="field-row"><label class="f"><span id="rl">${type === 'Package' ? 'Package price (USD)' : 'Rate per 1000 (USD)'}</span><input class="input" name="rate" type="number" step="any" min="0" value="${s?.rate ?? ''}" required></label>
        <label class="f pk ${type === 'Package' ? '' : 'hidden'}">Package quantity<input class="input" name="package_qty" type="number" min="1" value="${s?.package_qty || ''}"></label>
        <label class="f nk ${type === 'Package' ? 'hidden' : ''}">Min<input class="input" name="min" type="number" min="1" value="${s?.min ?? 10}"></label>
        <label class="f nk ${type === 'Package' ? 'hidden' : ''}">Max<input class="input" name="max" type="number" min="1" value="${s?.max ?? 10000}"></label></div>
      <div class="card" style="box-shadow:none;background:var(--surface-2)"><b>Supplier (optional)</b><div class="hint" style="margin-bottom:10px">Leave on Manual to fulfil orders yourself and change the status from Orders.</div><div class="field-row"><label class="f">Provider<select class="input" name="provider_id"><option value="">Manual (no API)</option>${S.providers.map((p) => opt(p.id, p.name, s?.provider_id)).join('')}</select></label><label class="f">Provider service ID<input class="input" name="provider_service" value="${esc(s?.provider_service || '')}"></label><label class="f">Provider cost per 1000<input class="input" name="provider_rate" type="number" step="any" min="0" value="${s?.provider_rate ?? 0}"></label></div></div>
      <div class="row"><label class="check"><input type="checkbox" name="refill" ${s?.refill ? 'checked' : ''}> Refill</label><label class="check"><input type="checkbox" name="cancel" ${s?.cancel ? 'checked' : ''}> Cancel</label><label class="check"><input type="checkbox" name="dripfeed" ${s?.dripfeed ? 'checked' : ''}> Drip-feed</label></div>
      <div class="field-row"><label class="f">Average time<input class="input" name="avg_time" value="${esc(s?.avg_time || '')}" placeholder="e.g. 1 hour"></label><label class="f">Badge<input class="input" name="badge" maxlength="20" value="${esc(s?.badge || '')}" placeholder="NEW"></label><label class="f">Sort<input class="input" name="sort" type="number" value="${s?.sort || 0}"></label><label class="f">Status<select class="input" name="status">${opt('active', 'Active', s?.status || 'active')}${opt('disabled', 'Disabled', s?.status)}</select></label></div>
      <button class="btn" type="submit">${icon('check', 18)} Save</button></form>` });
    const form = $('form', m.el);
    $('#t', m.el).onchange = (e) => { const p = e.target.value === 'Package'; $$('.pk', m.el).forEach((x) => x.classList.toggle('hidden', !p)); $$('.nk', m.el).forEach((x) => x.classList.toggle('hidden', p)); $('#rl', m.el).textContent = p ? 'Package price (USD)' : 'Rate per 1000 (USD)'; };
    form.onsubmit = (e) => {
      e.preventDefault();
      const b = fd(form); for (const k of ['refill', 'cancel', 'dripfeed']) b[k] = form.elements[k].checked;
      actionBtn($('button[type=submit]', form), async () => { await api(s ? 'PUT' : 'POST', `${AA}/services${s ? '/' + s.id : ''}`, b); m.close(); toast('Saved'); done(); });
    };
  }

  /* ---------- orders ---------- */
  ROUTES.orders = async () => {
    const st = { status: 'All', q: '', page: 1 };
    const STAT = ['All', 'Pending', 'Processing', 'In progress', 'Completed', 'Partial', 'Canceled'];
    view(`<div class="card"><div class="card-head"><h3>Orders</h3><div class="input-icon" style="min-width:min(280px,100%)">${icon('search', 18)}<input class="input" id="oq" placeholder="ID, link, user or provider order"></div></div><div class="row" id="chips" style="margin-bottom:14px">${STAT.map((x) => `<button class="btn ghost sm ${x === 'All' ? 'active' : ''}" data-s="${x}">${x}</button>`).join('')}</div><div id="tbl"></div></div>`);
    let rows = [];
    const load = async () => {
      const r = await api('GET', `${AA}/orders?${new URLSearchParams({ status: st.status, q: st.q, page: st.page })}`); rows = r.rows;
      $('#tbl').innerHTML = r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>ID</th><th>User</th><th>Service</th><th>Link</th><th class="right">Qty</th><th class="right">Charge</th><th class="right">Cost</th><th>Provider</th><th>Status</th><th>Date</th><th></th></tr></thead><tbody>${r.rows.map((o) => `<tr><td><b>${o.id}</b></td><td>${esc(o.username)}</td><td class="name-cell">${esc(o.service)}${o.is_dripfeed ? ` <span class="badge info">drip ${o.runs_done}/${o.runs}</span>` : ''}</td><td class="link-cell" title="${esc(o.link)}">${esc(o.link)}</td><td class="right">${fmtNum(o.quantity)}</td><td class="right nowrap">${usd(o.charge, 4)}</td><td class="right nowrap muted">${usd(o.cost, 4)}</td><td class="nowrap">${o.provider ? `${esc(o.provider)}${o.provider_order ? ` #${esc(o.provider_order)}` : ' <span class="badge bad">not sent</span>'}` : 'Manual'}</td><td>${badge(o.status)}</td><td class="nowrap">${fmtDate(o.created_at)}</td><td><button class="icon-btn sm" data-e="${o.id}" aria-label="Edit">${icon('edit', 15)}</button></td></tr>`).join('')}</tbody></table></div>${pager(r.page, r.pages)}` : empty('cart', 'No orders found');
    };
    $('#chips').onclick = (e) => { const b = e.target.closest('[data-s]'); if (!b) return; st.status = b.dataset.s; st.page = 1; $$('#chips .btn').forEach((x) => x.classList.toggle('active', x === b)); load(); };
    $('#oq').oninput = debounce((e) => { st.q = e.target.value; st.page = 1; load(); });
    $('#tbl').onclick = (e) => {
      const p = e.target.closest('[data-page]'), b = e.target.closest('[data-e]');
      if (p) { st.page = +p.dataset.page; load(); }
      if (b) {
        const o = rows.find((x) => x.id === +b.dataset.e);
        const m = modal({ title: `Order #${o.id}`, body: `<form class="stack"><div class="info-box"><div><b>${esc(o.service)}</b></div><div class="mono" style="overflow-wrap:anywhere">${esc(o.link)}</div>${o.comments ? `<div class="desc">${esc(o.comments)}</div>` : ''}<div class="kv"><span>User ${esc(o.username)}</span><span>Qty ${fmtNum(o.quantity)}</span><span>Charge ${usd(o.charge, 4)}</span><span>Refunded ${usd(o.refunded, 4)}</span></div></div>
          <label class="f">Status<select class="input" name="status">${['Pending', 'Processing', 'In progress', 'Completed', 'Partial', 'Canceled'].map((x) => opt(x, x, o.status)).join('')}</select><span class="hint">Canceled refunds the full charge. Partial refunds charge x remains / quantity.</span></label>
          <div class="field-row"><label class="f">Start count<input class="input" name="start_count" type="number" value="${o.start_count ?? ''}"></label><label class="f">Remains<input class="input" name="remains" type="number" value="${o.remains ?? ''}"></label></div>
          <div class="row"><button class="btn" type="submit">Save</button>${o.provider_id && !o.provider_order ? '<button class="btn ghost" type="button" id="resend">Send to provider</button>' : ''}</div></form>` });
        $('form', m.el).onsubmit = (ev) => { ev.preventDefault(); actionBtn($('button[type=submit]', ev.target), async () => { await api('PUT', `${AA}/orders/${o.id}`, fd(ev.target)); m.close(); toast('Order updated'); load(); }); };
        const rs = $('#resend', m.el); if (rs) rs.onclick = () => actionBtn(rs, async () => { await api('POST', `${AA}/orders/${o.id}/resubmit`); m.close(); toast('Sent to provider'); load(); });
      }
    };
    load().catch((e) => toast(e.message, 'err'));
  };

  /* ---------- users ---------- */
  ROUTES.users = async () => {
    const st = { q: '', page: 1 }; let rows = [];
    view(`<div class="card"><div class="card-head"><h3>Users</h3><div class="input-icon" style="min-width:min(280px,100%)">${icon('search', 18)}<input class="input" id="uq" placeholder="Username, email or ID"></div></div><div id="tbl"></div></div>`);
    const load = async () => {
      const r = await api('GET', `${AA}/users?${new URLSearchParams(st)}`); rows = r.rows;
      $('#tbl').innerHTML = r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>ID</th><th>Username</th><th>Email</th><th class="right">Balance</th><th class="right">Spent</th><th>Orders</th><th>Discount</th><th>Role</th><th>Status</th><th>Joined</th><th></th></tr></thead><tbody>${r.rows.map((u) => `<tr><td>${u.id}</td><td><b>${esc(u.username)}</b></td><td>${esc(u.email)}</td><td class="right">${usd(u.balance)}</td><td class="right">${usd(u.spent)}</td><td>${u.orders}</td><td>${u.discount}%</td><td>${u.role === 'admin' ? '<span class="badge info">admin</span>' : 'user'}</td><td>${badge(u.status === 'banned' ? 'banned' : 'active')}</td><td class="nowrap">${fmtDate(u.created_at)}</td><td><button class="icon-btn sm" data-e="${u.id}" aria-label="Edit">${icon('edit', 15)}</button></td></tr>`).join('')}</tbody></table></div>${pager(r.page, r.pages)}` : empty('users', 'No users found');
    };
    $('#uq').oninput = debounce((e) => { st.q = e.target.value; st.page = 1; load(); });
    $('#tbl').onclick = (e) => {
      const p = e.target.closest('[data-page]'), b = e.target.closest('[data-e]');
      if (p) { st.page = +p.dataset.page; load(); }
      if (b) {
        const u = rows.find((x) => x.id === +b.dataset.e);
        const m = modal({ title: `Edit ${u.username}`, body: `<form class="stack"><div class="info-box"><div class="kv"><span>Balance ${usd(u.balance, 4)}</span><span>Spent ${usd(u.spent)}</span><span>${u.orders} orders</span></div></div>
          <label class="f">Add / deduct balance (USD, negative to deduct)<input class="input" name="balance_adjust" type="number" step="any" value="0"></label>
          <div class="field-row"><label class="f">Personal discount %<input class="input" name="discount" type="number" step="any" min="0" max="100" value="${u.discount}"></label><label class="f">Role<select class="input" name="role">${opt('user', 'User', u.role)}${opt('admin', 'Admin', u.role)}</select></label><label class="f">Status<select class="input" name="status">${opt('active', 'Active', u.status)}${opt('banned', 'Banned', u.status)}</select></label></div>
          <label class="f">New password (optional)<input class="input" name="password" type="text" autocomplete="off" placeholder="Leave empty to keep"></label><button class="btn" type="submit">Save</button></form>` });
        $('form', m.el).onsubmit = (ev) => { ev.preventDefault(); actionBtn($('button', ev.target), async () => { await api('PUT', `${AA}/users/${u.id}`, fd(ev.target)); m.close(); toast('User updated'); load(); }); };
      }
    };
    load().catch((e) => toast(e.message, 'err'));
  };

  /* ---------- payments ---------- */
  ROUTES.funds = async () => {
    let status = 'Pending';
    view(`<div class="card"><div class="card-head"><h3>Payments</h3><div class="row" id="chips">${['Pending', 'Approved', 'Rejected', 'All'].map((x) => `<button class="btn ghost sm ${x === status ? 'active' : ''}" data-s="${x}">${x}</button>`).join('')}</div></div><div id="tbl"></div></div>`);
    const load = async () => {
      const r = await api('GET', `${AA}/funds?status=${status}`);
      $('#tbl').innerHTML = r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>ID</th><th>User</th><th>Method</th><th class="right">Paid</th><th class="right">Credit</th><th>Txn ID</th><th>Sender</th><th>Date</th><th>Status</th><th></th></tr></thead><tbody>${r.rows.map((f) => `<tr><td>${f.id}</td><td><b>${esc(f.username)}</b></td><td>${esc(f.method)}</td><td class="right nowrap">${f.local_amount} ${esc(f.local_currency)}</td><td class="right">${usd(f.amount)}</td><td class="mono">${esc(f.txn_id)}</td><td>${esc(f.sender || '-')}</td><td class="nowrap">${fmtDate(f.created_at)}</td><td>${badge(f.status)}</td><td class="nowrap">${f.status === 'Pending' ? `<button class="btn good sm" data-a="${f.id}">Approve</button> <button class="btn danger sm" data-r="${f.id}">Reject</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : empty('wallet', 'No payments');
    };
    $('#chips').onclick = (e) => { const b = e.target.closest('[data-s]'); if (!b) return; status = b.dataset.s; $$('#chips .btn').forEach((x) => x.classList.toggle('active', x === b)); load(); };
    $('#tbl').onclick = async (e) => {
      const a = e.target.closest('[data-a]'), r = e.target.closest('[data-r]');
      try {
        if (a && await confirmBox('Approve this payment and credit the user?', 'Approve')) { await api('POST', `${AA}/funds/${a.dataset.a}/approve`, {}); toast('Approved and credited'); load(); }
        if (r && await confirmBox('Reject this payment?', 'Reject')) { await api('POST', `${AA}/funds/${r.dataset.r}/reject`, {}); toast('Rejected'); load(); }
      } catch (ex) { toast(ex.message, 'err'); }
    };
    load();
  };

  /* ---------- tickets ---------- */
  ROUTES.tickets = async () => {
    const r = await api('GET', `${AA}/tickets`);
    view(`<div class="card"><h3>Tickets</h3>${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>ID</th><th>User</th><th>Subject</th><th>Updated</th><th>Status</th></tr></thead><tbody>${r.rows.map((t) => `<tr style="cursor:pointer" data-t="${t.id}"><td>#${t.id}</td><td>${esc(t.username)}</td><td><b>${esc(t.subject)}</b> ${t.admin_unread ? '<span class="badge warn">Needs reply</span>' : ''}</td><td class="nowrap">${fmtDate(t.updated_at)}</td><td>${badge(t.status)}</td></tr>`).join('')}</tbody></table></div>` : empty('message', 'No tickets')}</div>`);
    $$('[data-t]').forEach((tr) => (tr.onclick = () => ticketDialog(+tr.dataset.t)));
  };
  async function ticketDialog(id) {
    const r = await api('GET', `${AA}/tickets/${id}`);
    const m = modal({ title: `#${id} ${r.ticket.subject}`, wide: true, onClose: () => ROUTES.tickets(), body: `<div class="stack"><div class="hint">From ${esc(r.ticket.username)} - ${badge(r.ticket.status)}</div>${r.messages.map((x) => `<div class="msg ${x.author === 'admin' ? 'me' : ''}"><b>${x.author === 'admin' ? 'Support' : esc(r.ticket.username)}</b><div>${esc(x.body)}</div><small>${fmtDate(x.created_at)}</small></div>`).join('')}
      <form class="stack"><textarea class="input" name="message" placeholder="Write a reply..."></textarea><div class="row"><button class="btn" type="submit">${icon('send', 16)} Reply</button><button class="btn ghost" type="button" id="cl">Reply and close</button></div></form></div>` });
    const send = (close) => async () => { const msg = $('textarea', m.el).value; if (!msg.trim() && !close) return toast('Write a message', 'err'); try { await api('POST', `${AA}/tickets/${id}/reply`, { message: msg, close }); m.close(); ticketDialog(id); } catch (e) { toast(e.message, 'err'); } };
    $('form', m.el).onsubmit = (e) => { e.preventDefault(); send(false)(); };
    $('#cl', m.el).onclick = send(true);
  }

  /* ---------- refills ---------- */
  ROUTES.refills = async () => {
    const r = await api('GET', `${AA}/refills`);
    view(`<div class="card"><h3>Refill requests</h3>${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>ID</th><th>Order</th><th>User</th><th>Service</th><th>Date</th><th>Status</th></tr></thead><tbody>${r.rows.map((x) => `<tr><td>${x.id}</td><td>#${x.order_id}</td><td>${esc(x.username)}</td><td class="name-cell">${esc(x.service)}</td><td class="nowrap">${fmtDate(x.created_at)}</td><td><select class="input" data-r="${x.id}" style="min-height:36px;padding:4px 8px;width:auto">${['Pending', 'In progress', 'Completed', 'Rejected'].map((s) => opt(s, s, x.status)).join('')}</select></td></tr>`).join('')}</tbody></table></div>` : empty('refresh', 'No refill requests')}</div>`);
    $$('[data-r]').forEach((s) => (s.onchange = async () => { try { await api('PUT', `${AA}/refills/${s.dataset.r}`, { status: s.value }); toast('Updated'); } catch (e) { toast(e.message, 'err'); } }));
  };

  /* ---------- coupons ---------- */
  ROUTES.coupons = async () => {
    const r = await api('GET', `${AA}/coupons`);
    const gen = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');
    view(`<div class="card stack"><h3>Create coupon</h3><form id="cf" class="stack"><div class="field-row"><label class="f">Code<input class="input" name="code" value="${gen()}" required></label><label class="f">Amount (USD)<input class="input" name="amount" type="number" step="any" min="0" required></label><label class="f">Max uses<input class="input" name="max_uses" type="number" min="1" value="1"></label><label class="f">Expires (optional)<input class="input" name="expires_at" type="date"></label></div><div><button class="btn" type="submit">${icon('plus', 16)} Create</button></div></form></div>
      <div class="card"><h3>Coupons</h3>${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Code</th><th class="right">Amount</th><th>Used</th><th>Expires</th><th>Status</th><th></th></tr></thead><tbody>${r.rows.map((c) => `<tr><td class="mono"><b>${esc(c.code)}</b></td><td class="right">${usd(c.amount)}</td><td>${c.used} / ${c.max_uses}</td><td>${c.expires_at ? fmtDate(c.expires_at) : 'Never'}</td><td>${badge(c.status)}</td><td class="nowrap"><button class="btn ghost sm" data-t="${c.id}" data-st="${c.status}">${c.status === 'active' ? 'Disable' : 'Enable'}</button> <button class="icon-btn sm" data-d="${c.id}" aria-label="Delete">${icon('trash', 15)}</button></td></tr>`).join('')}</tbody></table></div>` : empty('ticket', 'No coupons')}</div>`);
    $('#cf').onsubmit = (e) => { e.preventDefault(); actionBtn($('button', e.target), async () => { const b = fd(e.target); if (!b.expires_at) delete b.expires_at; await api('POST', `${AA}/coupons`, b); toast('Coupon created'); ROUTES.coupons(); }); };
    $('#view').onclick = async (e) => {
      const t = e.target.closest('[data-t]'), d = e.target.closest('[data-d]');
      try {
        if (t) { await api('PUT', `${AA}/coupons/${t.dataset.t}`, { status: t.dataset.st === 'active' ? 'disabled' : 'active' }); ROUTES.coupons(); }
        if (d && await confirmBox('Delete this coupon?', 'Delete')) { await api('DELETE', `${AA}/coupons/${d.dataset.d}`); ROUTES.coupons(); }
      } catch (ex) { toast(ex.message, 'err'); }
    };
  };

  /* ---------- updates ---------- */
  ROUTES.updates = async () => {
    const r = await api('GET', `${AA}/updates`);
    view(`<div class="card stack"><h3>Post an update</h3><form id="uf" class="stack"><div class="field-row"><label class="f">Title<input class="input" name="title" required maxlength="150"></label><label class="f">Type<select class="input" name="kind">${opt('news', 'News')}${opt('services', 'Services')}${opt('maintenance', 'Maintenance')}</select></label></div><label class="f">Details<textarea class="input" name="body"></textarea></label><div><button class="btn" type="submit">${icon('bell', 16)} Publish</button></div></form></div>
      <div class="card"><h3>Published</h3>${r.rows.length ? `<div class="stack">${r.rows.map((u) => `<div class="row between" style="align-items:flex-start;flex-wrap:nowrap"><div style="min-width:0"><b>${esc(u.title)}</b> <span class="badge muted">${esc(u.kind)}</span><div class="desc">${esc(u.body)}</div><div class="hint">${fmtDate(u.created_at)}</div></div><button class="icon-btn sm" data-d="${u.id}" aria-label="Delete">${icon('trash', 15)}</button></div>`).join('')}</div>` : empty('bell', 'Nothing published')}</div>`);
    $('#uf').onsubmit = (e) => { e.preventDefault(); actionBtn($('button', e.target), async () => { await api('POST', `${AA}/updates`, fd(e.target)); toast('Published'); ROUTES.updates(); }); };
    $$('[data-d]').forEach((b) => (b.onclick = async () => { await api('DELETE', `${AA}/updates/${b.dataset.d}`); ROUTES.updates(); }));
  };

  /* ---------- settings ---------- */
  ROUTES.settings = async () => {
    const s = await api('GET', `${AA}/settings`);
    const methods = JSON.parse(s.payment_methods || '[]'); const currencies = Object.entries(JSON.parse(s.currencies || '{}'));
    const mRow = (m) => `<div class="card pm" style="box-shadow:none;background:var(--surface-2)"><div class="field-row"><label class="f">ID<input class="input" data-k="id" value="${esc(m.id)}"></label><label class="f">Name<input class="input" data-k="name" value="${esc(m.name)}"></label><label class="f">Currency<input class="input" data-k="currency" value="${esc(m.currency)}"></label><label class="f">Rate (1 USD = ?)<input class="input" data-k="rate" type="number" step="any" value="${m.rate}"></label><label class="f">Min (USD)<input class="input" data-k="min" type="number" step="any" value="${m.min}"></label></div><label class="f" style="margin-top:10px">Instructions shown to user<textarea class="input" data-k="instructions" style="min-height:64px">${esc(m.instructions)}</textarea></label><div class="row between" style="margin-top:10px"><label class="check"><input type="checkbox" data-k="enabled" ${m.enabled ? 'checked' : ''}> Enabled</label><button type="button" class="btn ghost sm" data-rm>${icon('trash', 14)} Remove</button></div></div>`;
    const cRow = ([c, v]) => `<div class="field-row cr" style="align-items:end"><label class="f">Code<input class="input" data-k="code" value="${esc(c)}" ${c === 'USD' ? 'readonly' : ''}></label><label class="f">Rate (1 USD = ?)<input class="input" data-k="rate" type="number" step="any" value="${v.rate}" ${c === 'USD' ? 'readonly' : ''}></label><label class="f">Symbol<input class="input" data-k="symbol" value="${esc(v.symbol)}"></label>${c === 'USD' ? '<span></span>' : `<button type="button" class="btn ghost sm" data-rm>${icon('trash', 14)}</button>`}</div>`;
    view(`<form id="sf" class="stack" novalidate>
      <div class="card stack"><h3>General</h3><div class="field-row"><label class="f">Site name<input class="input" name="site_name" value="${esc(s.site_name)}"></label><label class="f">Tagline<input class="input" name="tagline" value="${esc(s.tagline)}"></label><label class="f">WhatsApp number (with country code)<input class="input" name="whatsapp" value="${esc(s.whatsapp)}" placeholder="8801XXXXXXXXX"></label><label class="f">Support email<input class="input" name="support_email" value="${esc(s.support_email)}"></label></div>
        <label class="f">Landing headline<input class="input" name="home_title" value="${esc(s.home_title)}"></label><label class="f">Landing text<textarea class="input" name="home_text" style="min-height:70px">${esc(s.home_text)}</textarea></label>
        <div class="row"><label class="check"><input type="checkbox" name="registration" ${s.registration === '1' ? 'checked' : ''}> Allow new registrations</label><label class="check"><input type="checkbox" name="maintenance" ${s.maintenance === '1' ? 'checked' : ''}> Maintenance mode (pause orders)</label></div></div>
      <div class="card stack"><h3>Pricing and affiliate</h3><div class="field-row"><label class="f">Default markup % on import<input class="input" name="default_markup" type="number" step="any" value="${esc(s.default_markup)}"></label><label class="f">Minimum deposit (USD)<input class="input" name="min_deposit" type="number" step="any" value="${esc(s.min_deposit)}"></label><label class="f">Affiliate commission %<input class="input" name="affiliate_percent" type="number" step="any" value="${esc(s.affiliate_percent)}"></label><label class="f">Affiliate min payout (USD)<input class="input" name="affiliate_min_payout" type="number" step="any" value="${esc(s.affiliate_min_payout)}"></label><label class="f">Refill cooldown (hours)<input class="input" name="refill_cooldown_hours" type="number" value="${esc(s.refill_cooldown_hours)}"></label></div></div>
      <div class="card stack"><div class="card-head"><h3>Display currencies</h3><button type="button" class="btn ghost sm" id="add-cur">${icon('plus', 14)} Add</button></div><div id="curs" class="stack">${currencies.map(cRow).join('')}</div></div>
      <div class="card stack"><div class="card-head"><h3>Payment methods (manual)</h3><button type="button" class="btn ghost sm" id="add-pm">${icon('plus', 14)} Add method</button></div><div class="alert">${icon('info', 18)}<span>Users send money, submit the transaction ID, and you approve it under Payments. Rate converts local currency to USD balance.</span></div><div id="pms" class="stack">${methods.map(mRow).join('')}</div></div>
      <div><button class="btn" type="submit">${icon('check', 18)} Save settings</button></div></form>`);
    $('#add-pm').onclick = () => $('#pms').insertAdjacentHTML('beforeend', mRow({ id: `method${Date.now() % 10000}`, name: 'New method', currency: 'USD', rate: 1, min: 1, instructions: '', enabled: true }));
    $('#add-cur').onclick = () => $('#curs').insertAdjacentHTML('beforeend', cRow(['EUR', { rate: 1, symbol: '' }]));
    $('#sf').onclick = (e) => { const r = e.target.closest('[data-rm]'); if (r) r.closest('.pm, .cr').remove(); };
    $('#sf').onsubmit = (e) => {
      e.preventDefault();
      const f = e.target, b = fd(f);
      for (const k of ['registration', 'maintenance']) b[k] = f.elements[k].checked;
      b.payment_methods = $$('.pm').map((el) => { const o = {}; $$('[data-k]', el).forEach((i) => (o[i.dataset.k] = i.type === 'checkbox' ? i.checked : i.type === 'number' ? Number(i.value) : i.value.trim())); return o; });
      const cur = {}; $$('.cr').forEach((el) => { const g = (k) => $(`[data-k=${k}]`, el).value.trim(); if (g('code')) cur[g('code').toUpperCase()] = { rate: Number(g('rate')) || 1, symbol: g('symbol') || g('code') }; });
      b.currencies = cur;
      actionBtn($('button[type=submit]', f), async () => { await api('PUT', `${AA}/settings`, b); toast('Settings saved'); });
    };
  };

  boot();
})();

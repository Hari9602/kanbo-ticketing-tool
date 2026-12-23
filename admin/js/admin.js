// Kanbo admin console (admin + superadmin). XSS-safe DOM building. Sends csrf_a.
'use strict';

const root = document.getElementById('root');
let me = null;
let activeTab = 'users';

const cap = (r) => (r === 'superadmin' ? 'Superadmin' : r === 'admin' ? 'Admin' : 'User');

// --- helpers ---
function el(tag, attrs = {}, kids = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k === 'value') n.value = v;
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2).toLowerCase(), v);
    else n.setAttribute(k, v);
  }
  for (const c of [].concat(kids)) if (c != null && c !== false) n.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  return n;
}
function csrf() {
  const m = document.cookie.match(/(?:^|;\s*)csrf_a=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : '';
}
async function api(path, opts = {}) {
  const method = opts.method || 'GET';
  const headers = { 'Content-Type': 'application/json' };
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) headers['X-CSRF-Token'] = csrf();
  const res = await fetch('/api' + path, { method, headers, credentials: 'same-origin', body: opts.body ? JSON.stringify(opts.body) : undefined });
  if (res.status === 204) return null;
  let data = null; try { data = await res.json(); } catch { /* */ }
  if (!res.ok) { const e = new Error((data && data.error) || res.statusText); e.status = res.status; throw e; }
  return data;
}
function toast(msg, type = '') {
  const node = el('div', { class: `toast ${type}`, text: msg });
  document.getElementById('toast-root').appendChild(node);
  setTimeout(() => node.remove(), 2800);
}
function fmt(iso) { return iso ? new Date(iso).toLocaleString() : '—'; }

function modal({ title, body, actions = [] }) {
  const foot = actions.length ? el('div', { class: 'modal-foot' }, actions.map((a) =>
    el('button', { class: `btn ${a.variant || 'btn-ghost'}`, text: a.label, onClick: () => a.onClick(close) }))) : null;
  const m = el('div', { class: 'modal' }, [
    el('div', { class: 'modal-head' }, [title, el('button', { class: 'x', text: '×', onClick: () => close() })]),
    el('div', { class: 'modal-body' }, [body]), foot,
  ]);
  const scrim = el('div', { class: 'modal-scrim', onClick: (e) => { if (e.target === scrim) close(); } }, [m]);
  document.body.appendChild(scrim);
  function close() { scrim.remove(); }
  const fi = m.querySelector('input, select'); if (fi) setTimeout(() => fi.focus(), 30);
  return { close };
}

// --- boot ---
async function boot() {
  try { const r = await api('/auth/me'); me = r.user; renderApp(); }
  catch { renderLogin(); }
}

function renderLogin(errMsg) {
  const email = el('input', { class: 'input', type: 'email', placeholder: 'you@company.com' });
  const pass = el('input', { class: 'input', type: 'password', placeholder: '••••••••' });
  const btn = el('button', { class: 'btn btn-primary', type: 'submit', text: 'Sign in' });
  btn.style.width = '100%'; btn.style.justifyContent = 'center';
  const errBox = errMsg ? el('div', { class: 'err', text: errMsg }) : null;
  const form = el('form', {}, [
    errBox,
    el('div', { class: 'field' }, [el('label', { text: 'Email' }), email]),
    el('div', { class: 'field' }, [el('label', { text: 'Password' }), pass]),
    btn,
  ]);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    btn.disabled = true; btn.textContent = 'Signing in…';
    try { const r = await api('/auth/login', { method: 'POST', body: { email: email.value.trim(), password: pass.value } }); me = r.user; renderApp(); }
    catch (err) { renderLogin(err.message); }
  });
  root.replaceChildren(el('div', { class: 'login-wrap' }, [
    el('div', { class: 'login-card' }, [
      el('div', { class: 'login-badge' }, [el('span', { class: 'mark', text: 'K' }), 'Kanbo', el('span', { class: 'tag', text: 'Admin' })]),
      el('h1', { text: 'Admin console' }),
      el('p', { class: 'sub', text: 'Restricted to administrators.' }),
      form,
    ]),
  ]));
  setTimeout(() => email.focus(), 30);
}

async function doLogout(msg) {
  stopIdle();
  try { await api('/auth/logout', { method: 'POST' }); } catch { /* */ }
  me = null;
  renderLogin(typeof msg === 'string' ? msg : undefined);
}
function logout() { doLogout(); }
async function logoutAll() {
  stopIdle();
  try { await api('/auth/logout-all', { method: 'POST' }); } catch { /* */ }
  me = null;
  renderLogin('Signed out of all devices.');
}

// --- Idle session timeout: warn, then auto sign-out after 5 min of no activity ---
const IDLE_MS = 5 * 60 * 1000;
const WARN_MS = 30 * 1000;      // show the warning 30s before signing out
const BEAT_MS = 60 * 1000;
let warnTimer = null, logoutTimer = null, countdownIv = null, lastBeat = 0, idleActive = false;
const warningShown = () => !!logoutTimer;
function clearIdleTimers() {
  if (warnTimer) clearTimeout(warnTimer);
  if (logoutTimer) clearTimeout(logoutTimer);
  if (countdownIv) clearInterval(countdownIv);
  warnTimer = logoutTimer = countdownIv = null;
}
function resetIdle() { clearIdleTimers(); hideWarning(); warnTimer = setTimeout(showWarning, IDLE_MS - WARN_MS); }
function startIdle() { idleActive = true; lastBeat = Date.now(); resetIdle(); }
function stopIdle() { idleActive = false; clearIdleTimers(); hideWarning(); }
function onActivity() {
  if (!me || !idleActive || warningShown()) return; // during the warning, require an explicit choice
  resetIdle();
  const now = Date.now();
  if (now - lastBeat > BEAT_MS) { lastBeat = now; api('/auth/me').catch(() => onIdle()); } // renew sliding cookie
}
function onIdle() { stopIdle(); doLogout('Signed out after 5 minutes of inactivity.'); }
function hideWarning() { const w = document.getElementById('idle-warning'); if (w) w.remove(); }
function showWarning() {
  hideWarning();
  let remaining = Math.floor(WARN_MS / 1000);
  const text = el('span', {});
  const render = (n) => { text.textContent = `You'll be signed out in ${n}s due to inactivity.`; };
  render(remaining);
  const btn = el('button', { class: 'btn btn-primary btn-sm', text: 'Stay signed in', onClick: stayActive });
  const bar = el('div', { id: 'idle-warning' }, [text, btn]);
  Object.assign(bar.style, { position: 'fixed', bottom: '20px', left: '50%', transform: 'translateX(-50%)', zIndex: '90', background: '#171c2b', border: '1px solid #2a3145', color: '#e7eaf2', padding: '10px 14px', borderRadius: '10px', boxShadow: '0 12px 30px rgba(0,0,0,.5)', display: 'flex', gap: '12px', alignItems: 'center', fontSize: '13px' });
  document.body.appendChild(bar);
  countdownIv = setInterval(() => { remaining -= 1; if (remaining <= 0) clearInterval(countdownIv); else render(remaining); }, 1000);
  logoutTimer = setTimeout(onIdle, WARN_MS);
}
function stayActive() { resetIdle(); lastBeat = Date.now(); api('/auth/me').catch(() => onIdle()); }
['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart'].forEach((ev) => document.addEventListener(ev, onActivity, { passive: true }));

function renderApp() {
  const tabs = ['users', 'projects', 'audit'];
  const labels = { users: 'Users', projects: 'Projects', audit: 'Audit log' };
  const roleTag = cap(me.role);
  root.replaceChildren(
    el('div', { class: 'topbar' }, [
      el('div', { class: 'brand' }, [el('span', { class: 'mark', text: 'K' }), 'Kanbo', el('span', { class: 'tag', text: roleTag })]),
      el('div', { class: 'who' }, [el('span', { text: `${me.name} · ${me.email}` }), el('button', { class: 'btn btn-ghost btn-sm', text: 'Sign out all', onClick: logoutAll }), el('button', { class: 'btn btn-ghost btn-sm', text: 'Sign out', onClick: logout })]),
    ]),
    el('div', { class: 'tabs' }, tabs.map((t) =>
      el('button', { class: `tab${t === activeTab ? ' active' : ''}`, text: labels[t], onClick: () => { activeTab = t; renderApp(); } })
    )),
    el('div', { class: 'content', id: 'content' }, [el('div', { class: 'empty', text: 'Loading…' })]),
  );
  if (activeTab === 'users') loadUsers();
  else if (activeTab === 'projects') loadProjects();
  else loadAudit();
  startIdle();
}
function setContent(node) { const c = document.getElementById('content'); if (c) c.replaceChildren(node); }

// --- Create user ---
function createUserModal() {
  const email = el('input', { class: 'input', type: 'email', placeholder: 'person@company.com' });
  const name = el('input', { class: 'input', placeholder: 'Full name' });
  const pass = el('input', { class: 'input', type: 'password', placeholder: 'Min 10, letters + numbers' });
  const roles = me.role === 'superadmin' ? ['user', 'admin', 'superadmin'] : ['user', 'admin'];
  const roleSel = el('select', { class: 'sel' }, roles.map((r) => el('option', { value: r, text: cap(r), ...(r === 'user' ? { selected: 'selected' } : {}) })));
  const body = el('div', {}, [
    el('div', { class: 'field' }, [el('label', { text: 'Email' }), email]),
    el('div', { class: 'field' }, [el('label', { text: 'Name' }), name]),
    el('div', { class: 'row' }, [
      el('div', { class: 'field' }, [el('label', { text: 'Role' }), roleSel]),
      el('div', { class: 'field' }, [el('label', { text: 'Password' }), pass]),
    ]),
  ]);
  modal({
    title: 'Create user', body,
    actions: [
      { label: 'Cancel', variant: 'btn-ghost', onClick: (c) => c() },
      { label: 'Create', variant: 'btn-primary', onClick: async (c) => {
        try { await api('/users', { method: 'POST', body: { email: email.value.trim(), name: name.value.trim(), password: pass.value, role: roleSel.value } }); toast('User created', 'success'); c(); loadUsers(); }
        catch (err) { toast(err.message, 'error'); }
      } },
    ],
  });
}

async function deleteUserConfirm(u) {
  if (u.id === me.id) { toast('You cannot delete your own account.', 'error'); return; }
  if (!confirm(`Delete ${u.name} (${u.email})?\n\nTheir projects are reassigned to you and their comments are removed. This cannot be undone.`)) return;
  try { await api(`/users/${u.id}`, { method: 'DELETE' }); toast('User deleted', 'success'); loadUsers(); }
  catch (err) { toast(err.message, 'error'); }
}

function resetPasswordModal(u) {
  const pass = el('input', { class: 'input', type: 'password', placeholder: 'New password — min 10, letters + numbers' });
  modal({
    title: `Reset password`,
    body: el('div', {}, [el('div', { class: 'field' }, [el('label', { text: `${u.name} · ${u.email}` }), pass])]),
    actions: [
      { label: 'Cancel', variant: 'btn-ghost', onClick: (c) => c() },
      { label: 'Reset password', variant: 'btn-danger', onClick: async (c) => {
        try { await api(`/users/${u.id}/password`, { method: 'PATCH', body: { password: pass.value } }); toast('Password reset', 'success'); c(); }
        catch (err) { toast(err.message, 'error'); }
      } },
    ],
  });
}

// --- Users ---
async function loadUsers() {
  let users; try { users = await api('/users'); } catch (e) { return toast(e.message, 'error'); }
  const canSuper = me.role === 'superadmin';
  const rows = users.map((u) => {
    const isSelf = u.id === me.id;
    const protectedSuper = u.role === 'superadmin' && !canSuper; // admins can't touch superadmins
    const opts = ['user', 'admin'];
    if (canSuper || u.role === 'superadmin') opts.push('superadmin');
    const roleSel = el('select', { class: 'sel' }, opts.map((r) => el('option', { value: r, text: cap(r), ...(r === u.role ? { selected: 'selected' } : {}) })));
    roleSel.disabled = isSelf || protectedSuper;
    roleSel.addEventListener('change', async () => {
      try { await api(`/users/${u.id}/role`, { method: 'PATCH', body: { role: roleSel.value } }); toast('Role updated', 'success'); loadUsers(); }
      catch (err) { toast(err.message, 'error'); loadUsers(); }
    });
    const toggle = el('button', { class: `btn btn-sm ${u.status === 'active' ? 'btn-danger' : 'btn-ghost'}`, text: u.status === 'active' ? 'Disable' : 'Enable' });
    toggle.disabled = isSelf || protectedSuper;
    toggle.addEventListener('click', async () => {
      try { await api(`/users/${u.id}/status`, { method: 'PATCH', body: { status: u.status === 'active' ? 'disabled' : 'active' } }); toast('Status updated', 'success'); loadUsers(); }
      catch (err) { toast(err.message, 'error'); }
    });
    const resetBtn = canSuper ? el('button', { class: 'btn btn-sm btn-ghost', text: 'Reset password', onClick: () => resetPasswordModal(u) }) : null;
    const deleteBtn = canSuper ? el('button', { class: 'btn btn-sm btn-danger', text: 'Delete', onClick: () => deleteUserConfirm(u) }) : null;
    if (deleteBtn && isSelf) deleteBtn.disabled = true;
    return el('tr', {}, [
      el('td', {}, [el('div', { class: 'u-name' }, [u.name, isSelf ? el('span', { class: 'self', text: 'you' }) : null]), el('div', { class: 'u-email', text: u.email })]),
      el('td', {}, [roleSel]),
      el('td', {}, [el('span', { class: `pill ${u.status}`, text: u.status })]),
      el('td', { class: 'muted mono', text: fmt(u.last_login_at) }),
      el('td', {}, [el('div', { class: 'actions' }, [toggle, resetBtn, deleteBtn])]),
    ]);
  });
  const createBtn = el('button', { class: 'btn btn-primary btn-sm', text: '+ Create user', onClick: createUserModal });
  setContent(el('div', { class: 'card' }, [
    el('div', { class: 'card-title' }, ['Users', el('div', { class: 'actions' }, [el('span', { class: 'count', text: `${users.length} total` }), createBtn])]),
    el('table', {}, [
      el('thead', {}, [el('tr', {}, [el('th', { text: 'User' }), el('th', { text: 'Role' }), el('th', { text: 'Status' }), el('th', { text: 'Last login' }), el('th', { text: 'Actions' })])]),
      el('tbody', {}, rows),
    ]),
  ]));
}

// --- Projects ---
async function loadProjects() {
  let projects; try { projects = await api('/projects'); } catch (e) { return toast(e.message, 'error'); }
  const rows = projects.map((p) => {
    const del = el('button', { class: 'btn btn-sm btn-danger', text: 'Delete' });
    del.addEventListener('click', async () => {
      if (!confirm(`Delete project "${p.name}" and all its issues? This cannot be undone.`)) return;
      try { await api(`/projects/${p.id}`, { method: 'DELETE' }); toast('Project deleted', 'success'); loadProjects(); }
      catch (err) { toast(err.message, 'error'); }
    });
    return el('tr', {}, [
      el('td', {}, [el('span', { class: 'pill user', text: p.key })]),
      el('td', { class: 'u-name', text: p.name }),
      el('td', { class: 'muted', text: p.owner_email || '—' }),
      el('td', { class: 'mono', text: String(p.member_count) }),
      el('td', { class: 'mono', text: String(p.issue_count) }),
      el('td', { class: 'muted mono', text: fmt(p.created_at) }),
      el('td', {}, [del]),
    ]);
  });
  setContent(el('div', { class: 'card' }, [
    el('div', { class: 'card-title' }, ['Projects', el('span', { class: 'count', text: `${projects.length} total` })]),
    projects.length
      ? el('table', {}, [
          el('thead', {}, [el('tr', {}, ['Key', 'Name', 'Owner', 'Members', 'Issues', 'Created', ''].map((h) => el('th', { text: h })))]),
          el('tbody', {}, rows),
        ])
      : el('div', { class: 'empty', text: 'No projects yet.' }),
  ]));
}

// --- Audit ---
async function loadAudit() {
  let log; try { log = await api('/audit'); } catch (e) { return toast(e.message, 'error'); }
  const rows = log.map((a) => el('tr', {}, [
    el('td', { class: 'muted mono', text: fmt(a.created_at) }),
    el('td', { text: a.actor_email || '—' }),
    el('td', {}, [el('span', { class: 'pill user mono', text: a.action })]),
    el('td', { class: 'muted', text: a.target_type ? `${a.target_type}${a.detail ? ' · ' + a.detail : ''}` : (a.detail || '—') }),
    el('td', { class: 'muted mono', text: a.ip || '—' }),
    el('td', { class: 'muted', text: a.plane || '—' }),
  ]));
  setContent(el('div', { class: 'card' }, [
    el('div', { class: 'card-title' }, ['Audit log', el('span', { class: 'count', text: `latest ${log.length}` })]),
    log.length
      ? el('table', {}, [
          el('thead', {}, [el('tr', {}, ['Time', 'Actor', 'Action', 'Target', 'IP', 'Plane'].map((h) => el('th', { text: h })))]),
          el('tbody', {}, rows),
        ])
      : el('div', { class: 'empty', text: 'No audit entries yet.' }),
  ]));
}

boot();

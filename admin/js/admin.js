// Kanbo admin console (served on the admin port only). XSS-safe DOM building
// (textContent, never innerHTML with data). Sends the csrf_a double-submit token.
'use strict';

const root = document.getElementById('root');
let me = null;
let activeTab = 'users';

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

// --- boot ---
async function boot() {
  try { const r = await api('/auth/me'); me = r.user; renderApp(); }
  catch { renderLogin(); }
}

function renderLogin(errMsg) {
  const email = el('input', { class: 'input', type: 'email', placeholder: 'admin@kanbo.local' });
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
      el('p', { class: 'sub', text: 'Restricted to superadministrators.' }),
      form,
      el('div', { class: 'login-hint' }, ['Demo — ', el('b', { text: 'admin@kanbo.local' }), ' / ', el('b', { text: 'adminpass123' })]),
    ]),
  ]));
  setTimeout(() => email.focus(), 30);
}

async function logout() { try { await api('/auth/logout', { method: 'POST' }); } catch { /* */ } me = null; renderLogin(); }

function renderApp() {
  const tabs = ['users', 'projects', 'audit'];
  const labels = { users: 'Users', projects: 'Projects', audit: 'Audit log' };
  root.replaceChildren(
    el('div', { class: 'topbar' }, [
      el('div', { class: 'brand' }, [el('span', { class: 'mark', text: 'K' }), 'Kanbo', el('span', { class: 'tag', text: 'Admin' })]),
      el('div', { class: 'who' }, [el('span', { text: `${me.name} · ${me.email}` }), el('button', { class: 'btn btn-ghost btn-sm', text: 'Sign out', onClick: logout })]),
    ]),
    el('div', { class: 'tabs' }, tabs.map((t) =>
      el('button', { class: `tab${t === activeTab ? ' active' : ''}`, text: labels[t], onClick: () => { activeTab = t; renderApp(); } })
    )),
    el('div', { class: 'content', id: 'content' }, [el('div', { class: 'empty', text: 'Loading…' })]),
  );
  if (activeTab === 'users') loadUsers();
  else if (activeTab === 'projects') loadProjects();
  else loadAudit();
}

function setContent(node) { const c = document.getElementById('content'); if (c) c.replaceChildren(node); }

// --- Users ---
async function loadUsers() {
  let users; try { users = await api('/users'); } catch (e) { return toast(e.message, 'error'); }
  const rows = users.map((u) => {
    const isSelf = u.id === me.id;
    const roleSel = el('select', { class: 'sel' }, ['user', 'superadmin'].map((r) =>
      el('option', { value: r, text: r === 'superadmin' ? 'Superadmin' : 'User', ...(r === u.role ? { selected: 'selected' } : {}) })));
    roleSel.disabled = isSelf;
    roleSel.addEventListener('change', async () => {
      try { await api(`/users/${u.id}/role`, { method: 'PATCH', body: { role: roleSel.value } }); toast('Role updated', 'success'); loadUsers(); }
      catch (err) { toast(err.message, 'error'); loadUsers(); }
    });
    const toggle = el('button', { class: `btn btn-sm ${u.status === 'active' ? 'btn-danger' : 'btn-ghost'}`, text: u.status === 'active' ? 'Disable' : 'Enable' });
    toggle.disabled = isSelf;
    toggle.addEventListener('click', async () => {
      try { await api(`/users/${u.id}/status`, { method: 'PATCH', body: { status: u.status === 'active' ? 'disabled' : 'active' } }); toast('Status updated', 'success'); loadUsers(); }
      catch (err) { toast(err.message, 'error'); }
    });
    return el('tr', {}, [
      el('td', {}, [el('div', { class: 'u-name' }, [u.name, isSelf ? el('span', { class: 'self', text: 'you' }) : null]), el('div', { class: 'u-email', text: u.email })]),
      el('td', {}, [roleSel]),
      el('td', {}, [el('span', { class: `pill ${u.status}`, text: u.status })]),
      el('td', { class: 'muted mono', text: fmt(u.last_login_at) }),
      el('td', {}, [toggle]),
    ]);
  });
  setContent(el('div', { class: 'card' }, [
    el('div', { class: 'card-title' }, ['Users', el('span', { class: 'count', text: `${users.length} total` })]),
    el('table', {}, [
      el('thead', {}, [el('tr', {}, [el('th', { text: 'User' }), el('th', { text: 'Role' }), el('th', { text: 'Status' }), el('th', { text: 'Last login' }), el('th', { text: '' })])]),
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

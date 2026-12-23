// App bootstrap: auth gate, shell wiring, project nav, keyboard shortcuts.
import { api } from '/js/api.js';
import { state } from '/js/state.js';
import { el, avatar, toast, openModal, closeTopModal } from '/js/ui.js';
import { renderAuth } from '/js/auth.js';
import * as board from '/js/board.js';
import * as sec from '/js/security-views.js';

const $ = (id) => document.getElementById(id);

const WORKSPACE_VIEWS = [
  { id: 'vapt-dash', label: 'VAPT Dashboard', icon: '◈' },
  { id: 'vapt-track', label: 'VAPT Tracker', icon: '▤' },
  { id: 'comp-dash', label: 'Compliance Dashboard', icon: '◈' },
  { id: 'comp-track', label: 'Compliance Tracker', icon: '▤' },
  { id: 'gen-dash', label: 'General Dashboard', icon: '◈' },
  { id: 'gen-track', label: 'General Tracker', icon: '▤' },
];
let wsView = null;

async function boot() {
  try {
    const me = await api('/auth/me');
    state.user = me.user;
    await showApp();
  } catch {
    showAuth();
  } finally {
    document.body.classList.remove('booting');
  }
}

function showAuth() {
  state.user = null;
  $('app').classList.add('hidden');
  $('auth').classList.remove('hidden');
  renderAuth(onAuthed);
}

async function onAuthed(user) {
  state.user = user;
  $('auth').classList.add('hidden');
  await showApp();
}

async function showApp() {
  $('app').classList.remove('hidden');
  renderUserBox();
  wireOnce();
  renderWorkspaceNav();
  startIdle();
  await loadProjects();
}

function renderUserBox() {
  const box = $('user-box');
  box.replaceChildren(
    avatar(state.user, 'lg'),
    el('div', { class: 'u-meta' }, [
      el('div', { class: 'u-name', text: state.user.name }),
      el('div', { class: 'u-email', text: state.user.email }),
    ]),
    el('button', { class: 'u-logout', title: 'Sign out of all devices', text: '⎋', onClick: logoutAll }),
    el('button', { class: 'u-logout', title: 'Sign out', text: '⏻', onClick: logout }),
  );
}

async function loadProjects() {
  state.projects = await api('/projects');
  renderProjectList();
  if (state.projects.length) {
    selectProject(state.currentProjectId && state.projects.some((p) => p.id === state.currentProjectId)
      ? state.currentProjectId : state.projects[0].id);
  } else {
    renderNoProjects();
  }
}

function renderProjectList() {
  const list = $('project-list');
  if (!state.projects.length) {
    list.replaceChildren(el('div', { class: 'side-empty', text: 'No projects yet' }));
    return;
  }
  list.replaceChildren(...state.projects.map((p) =>
    el('div', {
      class: `project-item${!wsView && p.id === state.currentProjectId ? ' active' : ''}`,
      onClick: () => selectProject(p.id),
    }, [
      el('span', { class: 'pkey', text: p.key }),
      el('span', { style: 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap', text: p.name }),
      el('span', { class: 'pcount', text: String(p.issue_count ?? 0) }),
    ])
  ));
}

function selectProject(id) {
  wsView = null;
  state.currentProjectId = id;
  renderWorkspaceNav();
  renderProjectList();
  const project = state.projects.find((p) => p.id === id);
  if (project) board.openProject(project);
}

function renderWorkspaceNav() {
  const nav = $('workspace-nav');
  if (!nav) return;
  nav.replaceChildren(...WORKSPACE_VIEWS.map((v) =>
    el('div', {
      class: `project-item${wsView === v.id ? ' active' : ''}`,
      onClick: () => openWorkspace(v.id),
    }, [
      el('span', { class: 'pkey', text: v.icon }),
      el('span', { style: 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap', text: v.label }),
    ])
  ));
}

function openWorkspace(id) {
  wsView = id;
  renderWorkspaceNav();
  renderProjectList();
  sec.render(id);
}

function renderNoProjects() {
  $('crumbs').replaceChildren(el('span', { class: 'c-title', text: 'Welcome to Kanbo' }));
  $('view').replaceChildren(el('div', { class: 'empty-state' }, [
    el('div', { class: 'empty-inner' }, [
      el('div', { class: 'ei-icon', text: '▦' }),
      el('h3', { text: 'Create your first project' }),
      el('p', { text: 'Projects hold your board, issues, and team. Spin one up to get started.' }),
      el('button', { class: 'btn btn-primary', text: '+ New project', onClick: newProjectModal }),
    ]),
  ]));
}

function newProjectModal() {
  const name = el('input', { class: 'input', placeholder: 'e.g. Website Redesign' });
  const key = el('input', { class: 'input', placeholder: 'KEY', maxlength: '6', style: 'text-transform:uppercase' });
  const desc = el('textarea', { class: 'textarea', rows: '2', placeholder: 'What is this project about? (optional)' });
  name.addEventListener('input', () => { if (!key.dataset.touched) key.value = name.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6); });
  key.addEventListener('input', () => { key.dataset.touched = '1'; });

  const { close } = openModal({
    title: 'New project',
    body: el('div', {}, [
      el('div', { class: 'row' }, [
        el('div', { class: 'field' }, [el('label', { text: 'Name' }), name]),
        el('div', { class: 'field' }, [el('label', { text: 'Key' }), key]),
      ]),
      el('div', { class: 'field' }, [el('label', { text: 'Description' }), desc]),
    ]),
    actions: [
      { label: 'Cancel', variant: 'btn-ghost', onClick: (c) => c() },
      {
        label: 'Create project', variant: 'btn-primary', onClick: async () => {
          if (!name.value.trim()) { name.focus(); return; }
          try {
            const project = await api('/projects', { method: 'POST', body: { name: name.value, key: key.value, description: desc.value } });
            close();
            state.projects.push(project);
            selectProject(project.id);
            toast('Project created', 'success');
          } catch (err) { toast(err.message, 'error'); }
        },
      },
    ],
  });
}

async function logout(msg) {
  stopIdle();
  try { await api('/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
  state.currentProjectId = null;
  state.projects = [];
  wsView = null;
  showAuth();
  if (typeof msg === 'string' && msg) toast(msg, 'error');
}

async function logoutAll() {
  stopIdle();
  try { await api('/auth/logout-all', { method: 'POST' }); } catch { /* ignore */ }
  state.currentProjectId = null;
  state.projects = [];
  wsView = null;
  showAuth();
  toast('Signed out of all devices.', 'success');
}

// --- Idle session timeout: warn, then auto sign-out after 15 min of no activity ---
const IDLE_MS = 15 * 60 * 1000;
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
  if (!state.user || !idleActive || warningShown()) return; // during the warning, require an explicit choice
  resetIdle();
  const now = Date.now();
  if (now - lastBeat > BEAT_MS) { lastBeat = now; api('/auth/me').catch(() => onIdle()); } // renew sliding cookie
}
function onIdle() { stopIdle(); logout('Signed out after 15 minutes of inactivity.'); }
function hideWarning() { const w = document.getElementById('idle-warning'); if (w) w.remove(); }
function showWarning() {
  hideWarning();
  let remaining = Math.floor(WARN_MS / 1000);
  const text = el('span', {});
  const render = (n) => { text.textContent = `You'll be signed out in ${n}s due to inactivity.`; };
  render(remaining);
  const btn = el('button', { class: 'btn btn-primary', text: 'Stay signed in', onClick: stayActive });
  btn.style.height = '30px'; btn.style.padding = '0 12px';
  const bar = el('div', { id: 'idle-warning' }, [text, btn]);
  Object.assign(bar.style, { position: 'fixed', bottom: '20px', left: '50%', transform: 'translateX(-50%)', zIndex: '90', background: 'var(--gray-900)', color: '#fff', padding: '10px 14px', borderRadius: '10px', boxShadow: 'var(--shadow-lg)', display: 'flex', gap: '12px', alignItems: 'center', fontSize: '13px' });
  document.body.appendChild(bar);
  countdownIv = setInterval(() => { remaining -= 1; if (remaining <= 0) clearInterval(countdownIv); else render(remaining); }, 1000);
  logoutTimer = setTimeout(onIdle, WARN_MS);
}
function stayActive() { resetIdle(); lastBeat = Date.now(); api('/auth/me').catch(() => onIdle()); }
['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart'].forEach((ev) => document.addEventListener(ev, onActivity, { passive: true }));

let wired = false;
function wireOnce() {
  if (wired) return;
  wired = true;

  $('add-project').addEventListener('click', newProjectModal);
  $('new-issue').addEventListener('click', () => board.newIssueModal());

  const search = $('search');
  search.addEventListener('input', () => { state.search = search.value; if (state.currentProjectId) board.renderBoard(); });

  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (e.key === 'Escape') {
      if (closeTopModal()) return;
      if ($('panel').classList.contains('open')) { $('panel').classList.remove('open'); $('panel-scrim').classList.add('hidden'); state.openIssueId = null; }
      return;
    }
    if (typing) return;
    if (e.key === '/') { e.preventDefault(); search.focus(); }
    else if (e.key === 'c' && state.currentProjectId) { e.preventDefault(); board.newIssueModal(); }
  });
}

boot();

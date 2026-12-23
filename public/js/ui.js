// UI helpers: DOM builder, metadata, avatars, toasts, modals. No innerHTML with data.

export const STATUS_META = {
  todo:        { label: 'To Do',       color: '#9aa1ad' },
  in_progress: { label: 'In Progress', color: '#3b82f6' },
  in_review:   { label: 'In Review',   color: '#f0a019' },
  done:        { label: 'Done',        color: '#2f9e58' },
};
export const TYPE_META = {
  task:  { label: 'Task',  color: '#3b82f6' },
  bug:   { label: 'Bug',   color: '#e5484d' },
  story: { label: 'Story', color: '#2f9e58' },
  epic:  { label: 'Epic',  color: '#8b5cf6' },
};
export const PRIORITY_META = {
  urgent: { label: 'Urgent', color: '#e5484d', glyph: '⇡' },
  high:   { label: 'High',   color: '#f0a019', glyph: '↑' },
  medium: { label: 'Medium', color: '#3b82f6', glyph: '=' },
  low:    { label: 'Low',    color: '#9aa1ad', glyph: '↓' },
};

// Create an element. attrs: class/text; events via on<Event>.
export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'value') node.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'draggable') node[k] = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else node.setAttribute(k, v);
  }
  for (const c of [].concat(children)) {
    if (c === null || c === undefined || c === false) continue;
    node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  return node;
}

export function initials(name, email) {
  const src = (name || email || '?').trim();
  if (name) {
    const parts = name.trim().split(/\s+/);
    return (parts[0][0] + (parts[1] ? parts[1][0] : '')).toUpperCase();
  }
  return src.slice(0, 2).toUpperCase();
}

export function avatarColor(seed) {
  let h = 0;
  for (const ch of String(seed || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360} 46% 46%)`;
}

export function avatar(user, size = '') {
  if (!user || (!user.name && !user.email)) {
    return el('span', { class: `avatar none ${size}`, title: 'Unassigned', text: '–' });
  }
  const name = user.name || user.email;
  return el('span', {
    class: `avatar ${size}`,
    title: name,
    text: initials(user.name, user.email),
    style: `background:${avatarColor(name)}`,
  });
}

export function fmtTime(iso) {
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ', ' +
    d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

// --- Toasts ---
export function toast(message, type = 'default') {
  const root = document.getElementById('toast-root');
  const node = el('div', { class: `toast ${type}` }, [el('span', { class: 't-dot' }), message]);
  root.appendChild(node);
  setTimeout(() => {
    node.style.transition = 'opacity .2s, transform .2s';
    node.style.opacity = '0';
    node.style.transform = 'translateY(6px)';
    setTimeout(() => node.remove(), 220);
  }, 2600);
}

// --- Modal ---
let modalStack = [];
export function openModal({ title, body, actions = [] }) {
  const root = document.getElementById('modal-root');
  const foot = actions.length
    ? el('div', { class: 'modal-foot' }, actions.map((a) =>
        el('button', {
          class: `btn ${a.variant || 'btn-secondary'}`,
          text: a.label,
          onClick: () => a.onClick && a.onClick(close),
        })
      ))
    : null;
  const modal = el('div', { class: 'modal' }, [
    el('div', { class: 'modal-head' }, [
      el('h2', { text: title }),
      el('button', { class: 'icon-btn', text: '×', onClick: () => close() }),
    ]),
    el('div', { class: 'modal-body' }, [body]),
    foot,
  ]);
  const scrim = el('div', { class: 'modal-scrim', onClick: (e) => { if (e.target === scrim) close(); } }, [modal]);
  root.appendChild(scrim);
  function close() {
    scrim.remove();
    modalStack = modalStack.filter((c) => c !== close);
  }
  modalStack.push(close);
  const firstInput = modal.querySelector('input, textarea');
  if (firstInput) setTimeout(() => firstInput.focus(), 30);
  return { close, modal };
}

export function closeTopModal() {
  const close = modalStack[modalStack.length - 1];
  if (close) { close(); return true; }
  return false;
}

export function confirmModal({ title, message, confirmLabel = 'Confirm', variant = 'btn-danger' }) {
  return new Promise((resolve) => {
    openModal({
      title,
      body: el('p', { text: message, style: 'margin:0;color:var(--ink-2)' }),
      actions: [
        { label: 'Cancel', variant: 'btn-ghost', onClick: (close) => { close(); resolve(false); } },
        { label: confirmLabel, variant, onClick: (close) => { close(); resolve(true); } },
      ],
    });
  });
}

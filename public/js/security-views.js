// VAPT & Compliance dashboards + trackers (user plane). Hand-rolled SVG charts,
// client-side CSV/Excel export. No chart/export dependencies.
import { api } from '/js/api.js';
import { el, toast, openModal, confirmModal } from '/js/ui.js';

const STATUS = [
  { id: 'to_do', label: 'To Do', color: '#9aa1ad' },
  { id: 'in_progress', label: 'In Progress', color: '#3b82f6' },
  { id: 'done', label: 'Done', color: '#2f9e58' },
];
const STATUS_LABEL = Object.fromEntries(STATUS.map((s) => [s.id, s.label]));
const SEVERITY = [
  { id: 'critical', label: 'Critical', color: '#e5484d' },
  { id: 'high', label: 'High', color: '#f0a019' },
  { id: 'medium', label: 'Medium', color: '#3b82f6' },
  { id: 'low', label: 'Low', color: '#2f9e58' },
  { id: 'info', label: 'Info', color: '#9aa1ad' },
];
const PALETTE = ['#5b57e8', '#3b82f6', '#2f9e58', '#f0a019', '#e5484d', '#8b5cf6', '#0ea5e9', '#14b8a6'];

const MOD = {
  vapt: { label: 'VAPT', path: '/vapt', create: (pid) => `/projects/${pid}/vapt`, item: '/vapt', group: 'severity' },
  compliance: { label: 'Compliance', path: '/compliance', create: (pid) => `/projects/${pid}/compliance`, item: '/compliance', group: 'framework' },
};
const VIEWS = {
  'vapt-dash': { mod: 'vapt', kind: 'dashboard', title: 'VAPT Dashboard' },
  'vapt-track': { mod: 'vapt', kind: 'tracker', title: 'VAPT Tracker' },
  'comp-dash': { mod: 'compliance', kind: 'dashboard', title: 'Compliance Dashboard' },
  'comp-track': { mod: 'compliance', kind: 'tracker', title: 'Compliance Tracker' },
};

export async function render(viewId) {
  const cfg = VIEWS[viewId];
  if (!cfg) return;
  setCrumbs(cfg.title, cfg.kind === 'dashboard' ? 'Overview' : 'Tracker');
  const view = document.getElementById('view');
  view.replaceChildren(el('div', { class: 'empty-state' }, [el('div', { class: 'empty-inner' }, [el('p', { text: 'Loading…' })])]));
  try {
    const items = await api(MOD[cfg.mod].path);
    if (cfg.kind === 'dashboard') renderDashboard(cfg.mod, items, view);
    else {
      const projects = await api('/projects');
      renderTracker(cfg.mod, items, projects, view);
    }
  } catch (err) {
    view.replaceChildren(el('div', { class: 'empty-state' }, [el('div', { class: 'empty-inner' }, [el('h3', { text: 'Could not load' }), el('p', { text: err.message })])]));
  }
}

function setCrumbs(title, sub) {
  document.getElementById('crumbs').replaceChildren(
    el('span', { class: 'c-title', text: title }),
    el('span', { class: 'c-sub', text: sub }),
  );
}

// ---------- SVG donut ----------
function svgEl(tag, attrs) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}
function donut(segments, size = 180, thickness = 24) {
  const total = segments.reduce((s, x) => s + x.value, 0) || 1;
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  const svg = svgEl('svg', { viewBox: `0 0 ${size} ${size}`, width: size, height: size });
  svg.appendChild(svgEl('circle', { cx: size / 2, cy: size / 2, r, fill: 'none', stroke: 'var(--surface-sunken)', 'stroke-width': thickness }));
  let offset = 0;
  for (const seg of segments) {
    if (seg.value <= 0) continue;
    const len = (c * seg.value) / total;
    svg.appendChild(svgEl('circle', {
      cx: size / 2, cy: size / 2, r, fill: 'none', stroke: seg.color, 'stroke-width': thickness,
      'stroke-dasharray': `${len} ${c - len}`, 'stroke-dashoffset': `${-offset}`,
      transform: `rotate(-90 ${size / 2} ${size / 2})`,
    }));
    offset += len;
  }
  return svg;
}

// ---------- Dashboard ----------
function renderDashboard(mod, items, view) {
  const total = items.length;
  const byStatus = STATUS.map((s) => ({ ...s, value: items.filter((i) => i.status === s.id).length }));
  const done = byStatus.find((s) => s.id === 'done').value;
  const coverage = total ? Math.round((done / total) * 100) : 0;

  const donutCard = el('div', { class: 'panel-card' }, [
    el('h3', { text: 'Status breakdown' }),
    el('div', { class: 'donut-wrap' }, [
      donut(byStatus),
      el('div', { class: 'donut-center' }, [el('div', {}, [el('div', { class: 'big', text: String(total) }), el('div', { class: 'lbl', text: MOD[mod].label + ' items' })])]),
    ]),
    el('div', { class: 'legend' }, byStatus.map((s) =>
      el('div', { class: 'li' }, [el('span', { class: 'dot', style: `background:${s.color}` }), s.label, el('span', { class: 'v', text: `${s.value} · ${total ? Math.round((s.value / total) * 100) : 0}%` })]))),
  ]);

  const tiles = el('div', { class: 'tiles' }, [
    tile('Total', total, 'var(--accent)'),
    tile('To Do', byStatus[0].value, STATUS[0].color),
    tile('In Progress', byStatus[1].value, STATUS[1].color),
    tile('Done', byStatus[2].value, STATUS[2].color),
  ]);

  const coverageCard = el('div', { class: 'panel-card' }, [
    el('h3', { text: 'Remediation coverage' }),
    el('div', { style: 'display:flex;align-items:baseline;gap:8px;margin-bottom:10px' }, [
      el('span', { style: 'font-size:30px;font-weight:700', text: coverage + '%' }),
      el('span', { class: 'muted', style: 'font-size:13px', text: `${done} of ${total} done` }),
    ]),
    el('div', { class: 'coverage' }, [el('div', { class: 'track' }, [el('div', { class: 'fill', style: `width:${coverage}%` })])]),
  ]);

  let groups;
  if (mod === 'vapt') {
    groups = SEVERITY.map((s) => ({ label: s.label, color: s.color, value: items.filter((i) => i.severity === s.id).length }));
  } else {
    const names = [...new Set(items.map((i) => i.framework || 'General'))].sort();
    groups = names.map((n, idx) => ({ label: n, color: PALETTE[idx % PALETTE.length], value: items.filter((i) => (i.framework || 'General') === n).length }));
  }
  const maxG = Math.max(1, ...groups.map((g) => g.value));
  const groupCard = el('div', { class: 'panel-card' }, [
    el('h3', { text: mod === 'vapt' ? 'By severity' : 'By framework' }),
    groups.length && total
      ? el('div', { class: 'bars' }, groups.map((g) =>
          el('div', { class: 'bar-row' }, [
            el('span', { style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap', text: g.label }),
            el('div', { class: 'bar-track' }, [el('div', { class: 'bar-fill', style: `width:${Math.round((g.value / maxG) * 100)}%;background:${g.color}` })]),
            el('span', { style: 'text-align:right;font-variant-numeric:tabular-nums', text: String(g.value) }),
          ])))
      : el('p', { class: 'muted', style: 'font-size:13px;margin:0', text: 'No data yet.' }),
  ]);

  view.replaceChildren(el('div', { class: 'dash' }, [
    tiles,
    el('div', { class: 'dash-grid' }, [donutCard, el('div', { style: 'display:flex;flex-direction:column;gap:16px' }, [coverageCard, groupCard])]),
  ]));
}

function tile(label, n, color) {
  return el('div', { class: 'tile' }, [
    el('div', { class: 't', text: label }),
    el('div', { class: 'n', text: String(n) }),
    el('div', { class: 'bar', style: `background:${color}` }),
  ]);
}

// ---------- Tracker ----------
function renderTracker(mod, items, projects, view) {
  const m = MOD[mod];
  const header = el('div', { class: 'track-head' }, [
    el('div', {}, [el('h3', { style: 'margin:0;font-size:16px', text: `${m.label} Tracker` }), el('span', { class: 'muted', style: 'font-size:13px', text: `${items.length} item${items.length === 1 ? '' : 's'}` })]),
    el('div', { class: 'ta' }, [
      el('button', { class: 'btn btn-secondary', text: 'Export CSV', onClick: () => exportData(mod, items, 'csv') }),
      el('button', { class: 'btn btn-secondary', text: 'Export Excel', onClick: () => exportData(mod, items, 'xls') }),
      el('button', { class: 'btn btn-primary', text: `+ Add ${mod === 'vapt' ? 'finding' : 'control'}`, onClick: () => addModal(mod, projects, view) }),
    ]),
  ]);

  const head = mod === 'vapt'
    ? ['Title', 'Project', 'Severity', 'Status', 'Updated', '']
    : ['Control', 'Framework', 'Title', 'Project', 'Status', 'Updated', ''];

  const body = items.length ? items.map((it) => trackerRow(mod, it, view)) : null;
  const table = items.length
    ? el('table', { class: 'ttable' }, [
        el('thead', {}, [el('tr', {}, head.map((h) => el('th', { text: h })))]),
        el('tbody', {}, body),
      ])
    : el('div', { class: 'empty-inner', style: 'margin:60px auto' }, [
        el('h3', { text: `No ${m.label} items yet` }),
        el('p', { text: `Add your first ${mod === 'vapt' ? 'finding' : 'control'} to start tracking.` }),
      ]);

  view.replaceChildren(el('div', { class: 'track-wrap' }, [header, table]));
}

function statusSelect(it, mod) {
  const sel = el('select', { class: 'mini-sel' }, STATUS.map((s) => el('option', { value: s.id, text: s.label, ...(s.id === it.status ? { selected: 'selected' } : {}) })));
  sel.addEventListener('change', async () => {
    try { await api(`${MOD[mod].item}/${it.id}`, { method: 'PATCH', body: { status: sel.value } }); toast('Status updated', 'success'); render(viewIdFor(mod, 'tracker')); }
    catch (err) { toast(err.message, 'error'); }
  });
  return sel;
}
function delBtn(it, mod) {
  return el('button', { class: 'btn btn-ghost', style: 'height:28px;padding:0 8px;color:var(--red)', text: 'Delete', onClick: async () => {
    const ok = await confirmModal({ title: 'Delete item?', message: 'This cannot be undone.', confirmLabel: 'Delete' });
    if (!ok) return;
    try { await api(`${MOD[mod].item}/${it.id}`, { method: 'DELETE' }); toast('Deleted', 'success'); render(viewIdFor(mod, 'tracker')); }
    catch (err) { toast(err.message, 'error'); }
  } });
}
function sevPill(sev) {
  const meta = SEVERITY.find((s) => s.id === sev) || SEVERITY[2];
  return el('span', { class: 'sev-pill' }, [el('span', { class: 'dot', style: `background:${meta.color}` }), meta.label]);
}
function trackerRow(mod, it) {
  if (mod === 'vapt') {
    return el('tr', {}, [
      el('td', { style: 'font-weight:500', text: it.title }),
      el('td', { class: 'muted', text: it.project_key || it.project_name || '—' }),
      el('td', {}, [sevPill(it.severity)]),
      el('td', {}, [statusSelect(it, mod)]),
      el('td', { class: 'muted', text: new Date(it.updated_at).toLocaleDateString() }),
      el('td', {}, [delBtn(it, mod)]),
    ]);
  }
  return el('tr', {}, [
    el('td', { class: 'mono', style: 'font-weight:600', text: it.control || '—' }),
    el('td', { class: 'muted', text: it.framework || 'General' }),
    el('td', { style: 'font-weight:500', text: it.title }),
    el('td', { class: 'muted', text: it.project_key || it.project_name || '—' }),
    el('td', {}, [statusSelect(it, mod)]),
    el('td', { class: 'muted', text: new Date(it.updated_at).toLocaleDateString() }),
    el('td', {}, [delBtn(it, mod)]),
  ]);
}

function viewIdFor(mod, kind) {
  if (mod === 'vapt') return kind === 'tracker' ? 'vapt-track' : 'vapt-dash';
  return kind === 'tracker' ? 'comp-track' : 'comp-dash';
}

// ---------- Add modal ----------
function addModal(mod, projects) {
  if (!projects.length) { toast('Create a project first to add items.', 'error'); return; }
  const projSel = el('select', { class: 'select' }, projects.map((p) => el('option', { value: p.id, text: `${p.key} · ${p.name}` })));
  const title = el('input', { class: 'input', placeholder: mod === 'vapt' ? 'Finding title' : 'Control title' });
  const statusSel = el('select', { class: 'select' }, STATUS.map((s) => el('option', { value: s.id, text: s.label })));
  let extra, body;
  if (mod === 'vapt') {
    const sev = el('select', { class: 'select' }, SEVERITY.map((s) => el('option', { value: s.id, text: s.label, ...(s.id === 'medium' ? { selected: 'selected' } : {}) })));
    extra = { sev };
    body = el('div', {}, [
      el('div', { class: 'field' }, [el('label', { text: 'Project' }), projSel]),
      el('div', { class: 'field' }, [el('label', { text: 'Title' }), title]),
      el('div', { class: 'row' }, [el('div', { class: 'field' }, [el('label', { text: 'Severity' }), sev]), el('div', { class: 'field' }, [el('label', { text: 'Status' }), statusSel])]),
    ]);
  } else {
    const fw = el('input', { class: 'input', placeholder: 'e.g. ISO 27001', value: 'ISO 27001' });
    const ctrl = el('input', { class: 'input', placeholder: 'e.g. A.8.1' });
    extra = { fw, ctrl };
    body = el('div', {}, [
      el('div', { class: 'field' }, [el('label', { text: 'Project' }), projSel]),
      el('div', { class: 'row' }, [el('div', { class: 'field' }, [el('label', { text: 'Framework' }), fw]), el('div', { class: 'field' }, [el('label', { text: 'Control' }), ctrl])]),
      el('div', { class: 'field' }, [el('label', { text: 'Title' }), title]),
      el('div', { class: 'field' }, [el('label', { text: 'Status' }), statusSel]),
    ]);
  }
  openModal({
    title: mod === 'vapt' ? 'New VAPT finding' : 'New compliance control',
    body,
    actions: [
      { label: 'Cancel', variant: 'btn-ghost', onClick: (c) => c() },
      { label: 'Add', variant: 'btn-primary', onClick: async (c) => {
        if (!title.value.trim()) { title.focus(); return; }
        const payload = mod === 'vapt'
          ? { title: title.value, severity: extra.sev.value, status: statusSel.value }
          : { title: title.value, framework: extra.fw.value, control: extra.ctrl.value, status: statusSel.value };
        try { await api(MOD[mod].create(projSel.value), { method: 'POST', body: payload }); c(); toast('Added', 'success'); render(viewIdFor(mod, 'tracker')); }
        catch (err) { toast(err.message, 'error'); }
      } },
    ],
  });
}

// ---------- Export ----------
function exportData(mod, items, format) {
  const headers = mod === 'vapt'
    ? ['Title', 'Project', 'Severity', 'Status', 'Created', 'Updated']
    : ['Control', 'Framework', 'Title', 'Project', 'Status', 'Created', 'Updated'];
  const rows = items.map((it) => mod === 'vapt'
    ? [it.title, it.project_key || '', it.severity, STATUS_LABEL[it.status], it.created_at, it.updated_at]
    : [it.control || '', it.framework || 'General', it.title, it.project_key || '', STATUS_LABEL[it.status], it.created_at, it.updated_at]);
  const stamp = new Date().toISOString().slice(0, 10);
  const base = `kanbo-${mod}-${stamp}`;
  if (format === 'csv') {
    const csv = [headers, ...rows].map((r) => r.map((c) => `"${String(c == null ? '' : c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    download(`${base}.csv`, '\uFEFF' + csv, 'text/csv;charset=utf-8');
  } else {
    const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const html = `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8"></head><body><table border="1"><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table></body></html>`;
    download(`${base}.xls`, html, 'application/vnd.ms-excel');
  }
  toast('Export started', 'success');
}
function download(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

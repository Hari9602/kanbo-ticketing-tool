// VAPT & Compliance views. Driven by board ISSUES classified via their mandatory
// category (vapt / compliance). Aggregates across ALL projects the user belongs to:
// overall status pie + per-project Pending / In Progress / Done. Hand-rolled SVG
// charts and client-side CSV/Excel export — no dependencies.
import { api } from '/js/api.js';
import { el, toast, openModal, confirmModal } from '/js/ui.js';

// Board statuses bucketed into the 3 states the dashboards report.
const BOARD_STATUS = [
  { id: 'todo', label: 'To Do' },
  { id: 'in_progress', label: 'In Progress' },
  { id: 'in_review', label: 'In Review' },
  { id: 'done', label: 'Done' },
];
const STATUS_LABEL = Object.fromEntries(BOARD_STATUS.map((s) => [s.id, s.label]));
const BUCKETS = [
  { id: 'pending', label: 'Pending', color: '#9aa1ad', statuses: ['todo'] },
  { id: 'wip', label: 'In Progress', color: '#3b82f6', statuses: ['in_progress', 'in_review'] },
  { id: 'done', label: 'Done', color: '#2f9e58', statuses: ['done'] },
];
const bucketOf = (status) => (BUCKETS.find((b) => b.statuses.includes(status)) || BUCKETS[0]).id;

const VIEWS = {
  'vapt-dash': { cat: 'vapt', kind: 'dashboard', label: 'VAPT', title: 'VAPT Dashboard' },
  'vapt-track': { cat: 'vapt', kind: 'tracker', label: 'VAPT', title: 'VAPT Tracker' },
  'comp-dash': { cat: 'compliance', kind: 'dashboard', label: 'Compliance', title: 'Compliance Dashboard' },
  'comp-track': { cat: 'compliance', kind: 'tracker', label: 'Compliance', title: 'Compliance Tracker' },
  'gen-dash': { cat: 'general', kind: 'dashboard', label: 'General', title: 'General Dashboard' },
  'gen-track': { cat: 'general', kind: 'tracker', label: 'General', title: 'General Tracker' },
};
const TRACK_VIEW = { vapt: 'vapt-track', compliance: 'comp-track', general: 'gen-track' };

export async function render(viewId) {
  const cfg = VIEWS[viewId];
  if (!cfg) return;
  setCrumbs(cfg.title, cfg.kind === 'dashboard' ? 'All projects' : 'Tracker');
  const view = document.getElementById('view');
  view.replaceChildren(el('div', { class: 'empty-state' }, [el('div', { class: 'empty-inner' }, [el('p', { text: 'Loading…' })])]));
  try {
    const all = await api('/my-issues');
    const items = all.filter((i) => i.category === cfg.cat);
    if (cfg.kind === 'dashboard') renderDashboard(cfg, items, view);
    else {
      const projects = await api('/projects');
      renderTracker(cfg, items, projects, view);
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

function counts(items) {
  const c = { pending: 0, wip: 0, done: 0 };
  for (const it of items) c[bucketOf(it.status)] += 1;
  return c;
}

// ---------- Dashboard ----------
function renderDashboard(cfg, items, view) {
  const total = items.length;
  const c = counts(items);
  const byBucket = BUCKETS.map((b) => ({ ...b, value: c[b.id] }));
  const coverage = total ? Math.round((c.done / total) * 100) : 0;

  const donutCard = el('div', { class: 'panel-card' }, [
    el('h3', { text: 'Status breakdown' }),
    el('div', { class: 'donut-wrap' }, [
      donut(byBucket),
      el('div', { class: 'donut-center' }, [el('div', {}, [el('div', { class: 'big', text: String(total) }), el('div', { class: 'lbl', text: `${cfg.label} items` })])]),
    ]),
    el('div', { class: 'legend' }, byBucket.map((b) =>
      el('div', { class: 'li' }, [el('span', { class: 'dot', style: `background:${b.color}` }), b.label, el('span', { class: 'v', text: `${b.value} · ${total ? Math.round((b.value / total) * 100) : 0}%` })]))),
  ]);

  const tiles = el('div', { class: 'tiles' }, [
    tile('Total', total, 'var(--accent)'),
    tile('Pending', c.pending, BUCKETS[0].color),
    tile('In Progress', c.wip, BUCKETS[1].color),
    tile('Done', c.done, BUCKETS[2].color),
  ]);

  const coverageCard = el('div', { class: 'panel-card' }, [
    el('h3', { text: 'Completion coverage' }),
    el('div', { style: 'display:flex;align-items:baseline;gap:8px;margin-bottom:10px' }, [
      el('span', { style: 'font-size:30px;font-weight:700', text: coverage + '%' }),
      el('span', { class: 'muted', style: 'font-size:13px', text: `${c.done} of ${total} done` }),
    ]),
    el('div', { class: 'coverage' }, [el('div', { class: 'track' }, [el('div', { class: 'fill', style: `width:${coverage}%` })])]),
  ]);

  // Per-project breakdown (which project has how many pending / WIP / done).
  const groups = {};
  for (const it of items) {
    const key = it.project_id;
    if (!groups[key]) groups[key] = { key: it.project_key, name: it.project_name, pending: 0, wip: 0, done: 0, total: 0 };
    groups[key][bucketOf(it.status)] += 1;
    groups[key].total += 1;
  }
  const rows = Object.values(groups).sort((a, b) => b.total - a.total);
  const projectCard = el('div', { class: 'panel-card' }, [
    el('h3', { text: 'By project' }),
    rows.length
      ? el('div', { class: 'proj-breakdown' }, rows.map((g) => projectRow(g)))
      : el('p', { class: 'muted', style: 'font-size:13px;margin:0', text: `No ${cfg.label} items yet. Create a board issue and set its category to ${cfg.label}.` }),
  ]);

  view.replaceChildren(el('div', { class: 'dash' }, [
    tiles,
    el('div', { class: 'dash-grid' }, [donutCard, el('div', { style: 'display:flex;flex-direction:column;gap:16px' }, [coverageCard, projectCard])]),
  ]));
}

function projectRow(g) {
  const seg = (v, color) => v > 0 ? el('span', { style: `flex:${v};background:${color}` }) : null;
  return el('div', { class: 'proj-row' }, [
    el('div', { class: 'proj-top' }, [
      el('span', { class: 'proj-key', text: g.key }),
      el('span', { class: 'proj-name', text: g.name }),
      el('span', { class: 'proj-total', text: `${g.done}/${g.total} done` }),
    ]),
    el('div', { class: 'proj-bar' }, [seg(g.pending, BUCKETS[0].color), seg(g.wip, BUCKETS[1].color), seg(g.done, BUCKETS[2].color)]),
    el('div', { class: 'proj-legend' }, [
      el('span', {}, [el('b', { text: String(g.pending) }), ' Pending']),
      el('span', {}, [el('b', { text: String(g.wip) }), ' In Progress']),
      el('span', {}, [el('b', { text: String(g.done) }), ' Done']),
    ]),
  ]);
}

function tile(label, n, color) {
  return el('div', { class: 'tile' }, [
    el('div', { class: 't', text: label }),
    el('div', { class: 'n', text: String(n) }),
    el('div', { class: 'bar', style: `background:${color}` }),
  ]);
}

// ---------- Tracker ----------
function renderTracker(cfg, items, projects, view) {
  const header = el('div', { class: 'track-head' }, [
    el('div', {}, [el('h3', { style: 'margin:0;font-size:16px', text: `${cfg.label} Tracker` }), el('span', { class: 'muted', style: 'font-size:13px', text: `${items.length} item${items.length === 1 ? '' : 's'} across ${new Set(items.map((i) => i.project_id)).size || 0} project(s)` })]),
    el('div', { class: 'ta' }, [
      el('button', { class: 'btn btn-secondary', text: 'Export CSV', onClick: () => exportData(cfg, items, 'csv') }),
      el('button', { class: 'btn btn-secondary', text: 'Export Excel', onClick: () => exportData(cfg, items, 'xls') }),
      el('button', { class: 'btn btn-primary', text: '+ Add item', onClick: () => addModal(cfg, projects) }),
    ]),
  ]);

  const head = ['Title', 'Project', 'Status', 'Updated'];
  const table = items.length
    ? el('table', { class: 'ttable' }, [
        el('thead', {}, [el('tr', {}, head.map((h) => el('th', { text: h })))]),
        el('tbody', {}, items.map((it) => trackerRow(cfg, it))),
      ])
    : el('div', { class: 'empty-inner', style: 'margin:60px auto' }, [
        el('h3', { text: `No ${cfg.label} items yet` }),
        el('p', { text: `Add an item here, or create a board issue and set its category to ${cfg.label}.` }),
      ]);

  view.replaceChildren(el('div', { class: 'track-wrap' }, [header, table]));
}

function statusSelect(it, cfg) {
  const sel = el('select', { class: 'mini-sel' }, BOARD_STATUS.map((s) => el('option', { value: s.id, text: s.label, ...(s.id === it.status ? { selected: 'selected' } : {}) })));
  sel.addEventListener('change', async () => {
    try { await api(`/issues/${it.id}`, { method: 'PATCH', body: { status: sel.value } }); toast('Status updated', 'success'); render(TRACK_VIEW[cfg.cat]); }
    catch (err) { toast(err.message, 'error'); }
  });
  return sel;
}
function trackerRow(cfg, it) {
  return el('tr', {}, [
    el('td', { style: 'font-weight:500', text: it.title }),
    el('td', { class: 'muted', text: it.project_key ? `${it.project_key} · ${it.project_name}` : '—' }),
    el('td', {}, [statusSelect(it, cfg)]),
    el('td', { class: 'muted', text: new Date(it.updated_at).toLocaleDateString() }),
  ]);
}

// ---------- Add item (creates a classified board issue) ----------
function addModal(cfg, projects) {
  if (!projects.length) { toast('Create a project first to add items.', 'error'); return; }
  const projSel = el('select', { class: 'select' }, projects.map((p) => el('option', { value: p.id, text: `${p.key} · ${p.name}` })));
  const title = el('input', { class: 'input', placeholder: `${cfg.label} item title` });
  const statusSel = el('select', { class: 'select' }, BOARD_STATUS.map((s) => el('option', { value: s.id, text: s.label })));
  const body = el('div', {}, [
    el('div', { class: 'field' }, [el('label', { text: 'Project' }), projSel]),
    el('div', { class: 'field' }, [el('label', { text: 'Title' }), title]),
    el('div', { class: 'field' }, [el('label', { text: 'Status' }), statusSel]),
    el('p', { class: 'muted', style: 'font-size:12px;margin:4px 0 0', text: `This creates a board issue categorized as ${cfg.label}.` }),
  ]);
  openModal({
    title: `New ${cfg.label} item`,
    body,
    actions: [
      { label: 'Cancel', variant: 'btn-ghost', onClick: (c) => c() },
      { label: 'Add', variant: 'btn-primary', onClick: async (c) => {
        if (!title.value.trim()) { title.focus(); return; }
        try { await api(`/projects/${projSel.value}/issues`, { method: 'POST', body: { title: title.value, status: statusSel.value, category: cfg.cat } }); c(); toast('Added', 'success'); render(TRACK_VIEW[cfg.cat]); }
        catch (err) { toast(err.message, 'error'); }
      } },
    ],
  });
}

// ---------- Export ----------
function exportData(cfg, items, format) {
  const headers = ['Title', 'Project', 'Status', 'Category', 'Created', 'Updated'];
  const rows = items.map((it) => [it.title, it.project_key || '', STATUS_LABEL[it.status] || it.status, cfg.label, it.created_at, it.updated_at]);
  const base = `kanbo-${cfg.cat}-${new Date().toISOString().slice(0, 10)}`;
  if (format === 'csv') {
    const csv = [headers, ...rows].map((r) => r.map((x) => `"${String(x == null ? '' : x).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    download(`${base}.csv`, '\uFEFF' + csv, 'text/csv;charset=utf-8');
  } else {
    const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const html = `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8"></head><body><table border="1"><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((x) => `<td>${esc(x)}</td>`).join('')}</tr>`).join('')}</table></body></html>`;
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

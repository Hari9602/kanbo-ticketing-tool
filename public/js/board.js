// Board view + issue slide-over panel + create/member modals.
import { api } from '/js/api.js';
import { state } from '/js/state.js';
import {
  el, avatar, toast, openModal, confirmModal, fmtTime,
  STATUS_META, TYPE_META, PRIORITY_META,
} from '/js/ui.js';

const COLUMNS = ['todo', 'in_progress', 'in_review', 'done'];

// --- Load + render ---
export async function openProject(project) {
  state.currentProjectId = project.id;
  renderCrumbs(project);
  renderSkeleton();
  const [issues, members] = await Promise.all([
    api(`/projects/${project.id}/issues`),
    api(`/projects/${project.id}/members`),
  ]);
  state.issues = issues;
  state.members = members;
  renderBoard();
}

async function refresh() {
  const id = state.currentProjectId;
  const [issues, members] = await Promise.all([
    api(`/projects/${id}/issues`),
    api(`/projects/${id}/members`),
  ]);
  state.issues = issues;
  state.members = members;
  renderBoard();
}

function currentProject() {
  return state.projects.find((p) => p.id === state.currentProjectId);
}

function renderCrumbs(project) {
  const c = document.getElementById('crumbs');
  c.replaceChildren(
    el('span', { class: 'c-key', text: project.key }),
    el('span', { class: 'c-title', text: project.name }),
    el('span', { class: 'c-sub', text: 'Board' }),
    el('button', { class: 'btn btn-ghost', style: 'height:28px;padding:0 10px;font-size:12px', text: 'Members', onClick: () => membersModal() }),
  );
}

function renderSkeleton() {
  const view = document.getElementById('view');
  const board = el('div', { class: 'board' });
  for (const s of COLUMNS) {
    const body = el('div', { class: 'column-body' },
      Array.from({ length: 2 }, () => el('div', { class: 'skeleton', style: 'height:72px' })));
    board.appendChild(el('div', { class: 'column' }, [
      el('div', { class: 'column-head' }, [
        el('span', { class: 'ch-dot', style: `background:${STATUS_META[s].color}` }),
        el('span', { class: 'ch-title', text: STATUS_META[s].label }),
      ]),
      body,
    ]));
  }
  view.replaceChildren(board);
}

function matchesSearch(issue) {
  const q = state.search.trim().toLowerCase();
  if (!q) return true;
  return `${issue.key} ${issue.title} ${issue.assignee_name || ''}`.toLowerCase().includes(q);
}

export function renderBoard() {
  const view = document.getElementById('view');
  const board = el('div', { class: 'board' });
  const issues = state.issues.filter(matchesSearch);

  for (const status of COLUMNS) {
    const meta = STATUS_META[status];
    const inCol = issues.filter((i) => i.status === status);
    const body = el('div', { class: 'column-body' },
      inCol.length ? inCol.map(cardEl) : [el('div', { class: 'col-empty', text: 'No issues' })]);

    const column = el('div', { class: 'column', 'data-status': status }, [
      el('div', { class: 'column-head' }, [
        el('span', { class: 'ch-dot', style: `background:${meta.color}` }),
        el('span', { class: 'ch-title', text: meta.label }),
        el('span', { class: 'ch-count', text: String(inCol.length) }),
        el('button', { class: 'ch-add', text: '+', title: `New issue in ${meta.label}`, onClick: () => newIssueModal(status) }),
      ]),
      body,
    ]);

    column.addEventListener('dragover', (e) => { e.preventDefault(); column.classList.add('drag-over'); });
    column.addEventListener('dragleave', (e) => { if (!column.contains(e.relatedTarget)) column.classList.remove('drag-over'); });
    column.addEventListener('drop', async (e) => {
      e.preventDefault();
      column.classList.remove('drag-over');
      const id = e.dataTransfer.getData('text/plain');
      const issue = state.issues.find((i) => i.id === id);
      if (!issue || issue.status === status) return;
      issue.status = status; // optimistic
      renderBoard();
      try {
        await api(`/issues/${id}`, { method: 'PATCH', body: { status, order: Date.now() } });
      } catch (err) {
        toast(err.message, 'error');
        refresh();
      }
    });
    board.appendChild(column);
  }
  view.replaceChildren(board);
}

function cardEl(issue) {
  const tm = TYPE_META[issue.type] || TYPE_META.task;
  const pm = PRIORITY_META[issue.priority] || PRIORITY_META.medium;
  const card = el('div', { class: 'card', draggable: true, onClick: () => openIssue(issue.id) }, [
    el('p', { class: 'card-title', text: issue.title }),
    el('div', { class: 'card-foot' }, [
      el('span', { class: 'badge', title: tm.label }, [el('span', { class: 'dot', style: `background:${tm.color}` })]),
      el('span', { class: 'c-key', text: issue.key }),
      el('span', { title: pm.label, style: `color:${pm.color};font-weight:700;font-size:12px`, text: pm.glyph }),
      el('span', { class: 'spacer' }),
      avatar(issue.assignee_id ? { name: issue.assignee_name, email: issue.assignee_email } : null, 'sm'),
    ]),
  ]);
  card.addEventListener('dragstart', (e) => {
    e.dataTransfer.setData('text/plain', issue.id);
    e.dataTransfer.effectAllowed = 'move';
    card.classList.add('dragging');
  });
  card.addEventListener('dragend', () => card.classList.remove('dragging'));
  return card;
}

// --- Issue slide-over ---
function closePanel() {
  document.getElementById('panel').classList.remove('open');
  document.getElementById('panel-scrim').classList.add('hidden');
  state.openIssueId = null;
}

export async function openIssue(id) {
  state.openIssueId = id;
  const panel = document.getElementById('panel');
  const scrim = document.getElementById('panel-scrim');
  scrim.classList.remove('hidden');
  panel.classList.add('open');
  panel.replaceChildren(el('div', { class: 'panel-body' }, [el('div', { class: 'skeleton', style: 'height:28px;width:60%;margin-bottom:16px' }), el('div', { class: 'skeleton', style: 'height:120px' })]));
  scrim.onclick = closePanel;

  const [issue, comments] = await Promise.all([api(`/issues/${id}`), api(`/issues/${id}/comments`)]);
  if (state.openIssueId !== id) return;
  renderPanel(issue, comments);
}

async function patchIssue(id, body) {
  try {
    await api(`/issues/${id}`, { method: 'PATCH', body });
    await refresh();
    toast('Saved', 'success');
  } catch (err) {
    toast(err.message, 'error');
  }
}

function renderPanel(issue, comments) {
  const panel = document.getElementById('panel');

  const titleEl = el('textarea', { class: 'p-title', rows: '1', value: issue.title });
  autoGrow(titleEl);
  titleEl.addEventListener('input', () => autoGrow(titleEl));
  titleEl.addEventListener('blur', () => {
    const v = titleEl.value.trim();
    if (v && v !== issue.title) patchIssue(issue.id, { title: v });
  });

  const statusSel = selectFrom(COLUMNS.map((s) => [s, STATUS_META[s].label]), issue.status);
  statusSel.addEventListener('change', () => patchIssue(issue.id, { status: statusSel.value }));

  const typeSel = selectFrom(Object.keys(TYPE_META).map((t) => [t, TYPE_META[t].label]), issue.type);
  typeSel.addEventListener('change', () => patchIssue(issue.id, { type: typeSel.value }));

  const prioSel = selectFrom(Object.keys(PRIORITY_META).map((p) => [p, PRIORITY_META[p].label]), issue.priority);
  prioSel.addEventListener('change', () => patchIssue(issue.id, { priority: prioSel.value }));

  const assigneeSel = selectFrom(
    [['', 'Unassigned'], ...state.members.map((m) => [m.id, m.name])],
    issue.assignee_id || ''
  );
  assigneeSel.addEventListener('change', () => patchIssue(issue.id, { assigneeId: assigneeSel.value || null }));

  const categorySel = selectFrom([['vapt', 'VAPT'], ['compliance', 'Compliance'], ['general', 'General']], issue.category || 'general');
  categorySel.addEventListener('change', () => patchIssue(issue.id, { category: categorySel.value }));

  const descEl = el('textarea', { class: 'textarea p-desc', value: issue.description, placeholder: 'Add a description…' });
  descEl.addEventListener('blur', () => {
    if (descEl.value !== issue.description) patchIssue(issue.id, { description: descEl.value });
  });

  const body = el('div', { class: 'panel-body' }, [
    titleEl,
    el('div', { class: 'p-grid' }, [
      el('span', { class: 'p-lbl', text: 'Category' }), categorySel,
      el('span', { class: 'p-lbl', text: 'Status' }), statusSel,
      el('span', { class: 'p-lbl', text: 'Assignee' }), assigneeSel,
      el('span', { class: 'p-lbl', text: 'Type' }), typeSel,
      el('span', { class: 'p-lbl', text: 'Priority' }), prioSel,
    ]),
    el('div', { class: 'p-section-title', text: 'Description' }),
    descEl,
    el('div', { class: 'p-section-title', text: `Comments · ${comments.length}` }),
    commentsBlock(issue, comments),
    el('div', { style: 'margin-top:20px;color:var(--ink-3);font-size:12px' }, [
      `Reported by ${issue.reporter_name || 'unknown'} · ${fmtTime(issue.created_at)}`,
    ]),
  ]);

  panel.replaceChildren(
    el('div', { class: 'panel-head' }, [
      el('span', { class: 'p-key', text: issue.key }),
      el('span', { class: 'spacer' }),
      el('button', { class: 'icon-btn danger', title: 'Delete issue', text: '🗑', onClick: () => deleteIssue(issue) }),
      el('button', { class: 'icon-btn', title: 'Close', text: '×', onClick: closePanel }),
    ]),
    body,
  );
}

function commentsBlock(issue, comments) {
  const list = el('div', { class: 'comments' },
    comments.length
      ? comments.map((c) => el('div', { class: 'comment' }, [
          avatar({ name: c.author_name, email: c.author_email }, 'sm'),
          el('div', { class: 'c-body-wrap' }, [
            el('div', { class: 'c-meta' }, [
              el('span', { class: 'c-author', text: c.author_name }),
              el('span', { class: 'c-time', text: fmtTime(c.created_at) }),
            ]),
            el('div', { class: 'c-text', text: c.body }),
          ]),
        ]))
      : [el('div', { class: 'comment-empty', text: 'No comments yet.' })]
  );

  const input = el('textarea', { class: 'textarea', rows: '1', placeholder: 'Write a comment…' });
  autoGrow(input);
  input.addEventListener('input', () => autoGrow(input));
  const send = el('button', { class: 'btn btn-primary', text: 'Send' });
  const submit = async () => {
    const text = input.value.trim();
    if (!text) return;
    send.disabled = true;
    try {
      await api(`/issues/${issue.id}/comments`, { method: 'POST', body: { body: text } });
      const fresh = await api(`/issues/${issue.id}/comments`);
      input.value = '';
      list.replaceWith(commentsBlock(issue, fresh));
    } catch (err) {
      toast(err.message, 'error');
      send.disabled = false;
    }
  };
  send.addEventListener('click', submit);
  input.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') submit(); });

  return el('div', {}, [list, el('div', { class: 'comment-form' }, [el('div', { class: 'cf-body' }, [input]), send])]);
}

async function deleteIssue(issue) {
  const ok = await confirmModal({
    title: `Delete ${issue.key}?`,
    message: 'This permanently removes the issue and its comments. This cannot be undone.',
    confirmLabel: 'Delete issue',
  });
  if (!ok) return;
  try {
    await api(`/issues/${issue.id}`, { method: 'DELETE' });
    closePanel();
    await refresh();
    toast('Issue deleted', 'success');
  } catch (err) {
    toast(err.message, 'error');
  }
}

// --- Create issue ---
export function newIssueModal(presetStatus = 'todo') {
  const project = currentProject();
  if (!project) return;

  const title = el('input', { class: 'input', placeholder: 'Issue title' });
  const type = selectFrom(Object.keys(TYPE_META).map((t) => [t, TYPE_META[t].label]), 'task');
  const priority = selectFrom(Object.keys(PRIORITY_META).map((p) => [p, PRIORITY_META[p].label]), 'medium');
  const status = selectFrom(COLUMNS.map((s) => [s, STATUS_META[s].label]), presetStatus);
  const assignee = selectFrom([['', 'Unassigned'], ...state.members.map((m) => [m.id, m.name])], '');
  const desc = el('textarea', { class: 'textarea', rows: '3', placeholder: 'Description (optional)' });
  const category = el('select', { class: 'select' }, [
    el('option', { value: '', text: 'Select category…', selected: 'selected', disabled: 'disabled' }),
    el('option', { value: 'vapt', text: 'VAPT' }),
    el('option', { value: 'compliance', text: 'Compliance' }),
    el('option', { value: 'general', text: 'General' }),
  ]);

  const body = el('div', {}, [
    el('div', { class: 'field' }, [el('label', { text: 'Title' }), title]),
    el('div', { class: 'field' }, [el('label', { text: 'Category *' }), category]),
    el('div', { class: 'row' }, [
      el('div', { class: 'field' }, [el('label', { text: 'Type' }), type]),
      el('div', { class: 'field' }, [el('label', { text: 'Priority' }), priority]),
    ]),
    el('div', { class: 'row' }, [
      el('div', { class: 'field' }, [el('label', { text: 'Status' }), status]),
      el('div', { class: 'field' }, [el('label', { text: 'Assignee' }), assignee]),
    ]),
    el('div', { class: 'field' }, [el('label', { text: 'Description' }), desc]),
  ]);

  const { close } = openModal({
    title: `New issue in ${project.key}`,
    body,
    actions: [
      { label: 'Cancel', variant: 'btn-ghost', onClick: (c) => c() },
      {
        label: 'Create issue', variant: 'btn-primary', onClick: async () => {
          if (!title.value.trim()) { title.focus(); return; }
          if (!category.value) { toast('Please choose a category (VAPT, Compliance, or General).', 'error'); category.focus(); return; }
          try {
            await api(`/projects/${project.id}/issues`, {
              method: 'POST',
              body: {
                title: title.value, type: type.value, priority: priority.value, category: category.value,
                status: status.value, assigneeId: assignee.value || null, description: desc.value,
              },
            });
            close();
            await refresh();
            toast('Issue created', 'success');
          } catch (err) { toast(err.message, 'error'); }
        },
      },
    ],
  });
}

// --- Members ---
export async function membersModal() {
  const project = currentProject();
  const members = await api(`/projects/${project.id}/members`);
  const listWrap = el('div', { class: 'member-list' }, members.map(memberRow));
  const emailInput = el('input', { class: 'input', type: 'email', placeholder: 'teammate@company.com' });
  const addBtn = el('button', { class: 'btn btn-primary', text: 'Add' });

  addBtn.addEventListener('click', async () => {
    const email = emailInput.value.trim();
    if (!email) return;
    addBtn.disabled = true;
    try {
      const updated = await api(`/projects/${project.id}/members`, { method: 'POST', body: { email } });
      listWrap.replaceChildren(...updated.map(memberRow));
      emailInput.value = '';
      toast('Member added', 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      addBtn.disabled = false;
    }
  });

  openModal({
    title: `${project.name} · Members`,
    body: el('div', {}, [
      listWrap,
      el('label', { class: 'label', text: 'Invite by email' }),
      el('div', { class: 'row', style: 'margin-top:6px' }, [emailInput, addBtn]),
      el('p', { style: 'margin:12px 0 0;color:var(--ink-3);font-size:12px', text: 'They must have a Kanbo account first.' }),
    ]),
  });
}

function memberRow(m) {
  return el('div', { class: 'member-row' }, [
    avatar({ name: m.name, email: m.email }),
    el('div', { class: 'm-meta' }, [
      el('div', { class: 'm-name', text: m.name }),
      el('div', { class: 'm-email', text: m.email }),
    ]),
    el('span', { class: 'm-role', text: m.role }),
  ]);
}

// --- small helpers ---
function selectFrom(pairs, value) {
  return el('select', { class: 'select', value }, pairs.map(([v, label]) => {
    const opt = el('option', { value: v, text: label });
    if (v === value) opt.selected = true;
    return opt;
  }));
}
function autoGrow(ta) {
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight, 240) + 'px';
}

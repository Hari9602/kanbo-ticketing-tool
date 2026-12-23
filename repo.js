// Kanbo data access. All SQL lives here; routes stay thin. Every query that
// touches a project or issue is paired with an explicit authorization check in
// the route layer (no IDOR / BOLA — OWASP A01 / API1).
const crypto = require('crypto');
const db = require('./db');

const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();

const STATUSES = ['todo', 'in_progress', 'in_review', 'done'];
const TYPES = ['task', 'bug', 'story', 'epic'];
const PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const ROLES = ['user', 'admin', 'superadmin'];
const TRACK_STATUSES = ['to_do', 'in_progress', 'done'];
const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'];
const CATEGORIES = ['general', 'vapt', 'compliance'];

const LOCK_THRESHOLD = 5;
const LOCK_MINUTES = 15;

// --- Users ---
const _insUser = db.prepare(
  `INSERT INTO users (id, email, name, password_hash, role, status, created_at)
   VALUES (?, ?, ?, ?, ?, 'active', ?)`
);
const _userByEmail = db.prepare(`SELECT * FROM users WHERE email = ?`);
const _userById = db.prepare(
  `SELECT id, email, name, role, status, failed_attempts, locked_until, last_login_at, created_at
   FROM users WHERE id = ?`
);

function createUser({ email, name, passwordHash, role = 'user' }) {
  const id = uid();
  const r = ROLES.includes(role) ? role : 'user';
  _insUser.run(id, email.toLowerCase().trim(), name.trim(), passwordHash, r, now());
  return getUserById(id);
}
function getUserByEmail(email) {
  return _userByEmail.get(String(email).toLowerCase().trim());
}
function getUserById(id) {
  return _userById.get(id);
}
function publicUser(u) {
  return u ? { id: u.id, email: u.email, name: u.name, role: u.role } : null;
}

function isLocked(user) {
  return !!(user.locked_until && new Date(user.locked_until).getTime() > Date.now());
}
function recordLoginSuccess(id) {
  db.prepare(`UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = ? WHERE id = ?`)
    .run(now(), id);
}
function recordLoginFailure(id) {
  const u = db.prepare(`SELECT failed_attempts FROM users WHERE id = ?`).get(id);
  const attempts = (u ? u.failed_attempts : 0) + 1;
  if (attempts >= LOCK_THRESHOLD) {
    const until = new Date(Date.now() + LOCK_MINUTES * 60000).toISOString();
    db.prepare(`UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?`).run(attempts, until, id);
    return { locked: true, until };
  }
  db.prepare(`UPDATE users SET failed_attempts = ? WHERE id = ?`).run(attempts, id);
  return { locked: false };
}

// Admin
const _allUsers = db.prepare(
  `SELECT id, email, name, role, status, last_login_at, created_at FROM users ORDER BY created_at ASC`
);
function listUsers() {
  return _allUsers.all();
}
function setUserRole(id, role) {
  if (!ROLES.includes(role)) return null;
  db.prepare(`UPDATE users SET role = ? WHERE id = ?`).run(role, id);
  return getUserById(id);
}
function setUserStatus(id, status) {
  if (!['active', 'disabled'].includes(status)) return null;
  db.prepare(`UPDATE users SET status = ? WHERE id = ?`).run(status, id);
  return getUserById(id);
}
function setUserPassword(id, passwordHash) {
  db.prepare(`UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = NULL WHERE id = ?`).run(passwordHash, id);
  return getUserById(id);
}
function countActiveSuperadmins() {
  return db.prepare(`SELECT COUNT(*) AS n FROM users WHERE role = 'superadmin' AND status = 'active'`).get().n;
}

// --- Projects & membership ---
const _insProject = db.prepare(
  `INSERT INTO projects (id, key, name, description, owner_id, seq, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)`
);
const _insMember = db.prepare(
  `INSERT OR IGNORE INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)`
);
const _projectsForUser = db.prepare(`
  SELECT p.*, (SELECT COUNT(*) FROM issues i WHERE i.project_id = p.id) AS issue_count
  FROM projects p JOIN project_members m ON m.project_id = p.id
  WHERE m.user_id = ? ORDER BY p.created_at ASC
`);
const _getProject = db.prepare(`SELECT * FROM projects WHERE id = ?`);
const _isMember = db.prepare(`SELECT 1 FROM project_members WHERE project_id = ? AND user_id = ?`);
const _membersOf = db.prepare(`
  SELECT u.id, u.email, u.name, m.role
  FROM project_members m JOIN users u ON u.id = m.user_id
  WHERE m.project_id = ? ORDER BY m.role = 'owner' DESC, u.name ASC
`);

function createProject({ name, key, description, ownerId }) {
  const id = uid();
  name = (name || 'Untitled Project').trim();
  key = (key || name).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'PRJ';
  _insProject.run(id, key, name, description || '', ownerId, now());
  _insMember.run(id, ownerId, 'owner');
  return getProject(id);
}
function listProjectsForUser(userId) {
  return _projectsForUser.all(userId);
}
function getProject(id) {
  return _getProject.get(id);
}
function isMember(projectId, userId) {
  return !!_isMember.get(projectId, userId);
}
function listMembers(projectId) {
  return _membersOf.all(projectId);
}
function addMember(projectId, userId, role = 'member') {
  _insMember.run(projectId, userId, role);
}
// Admin
function listAllProjects() {
  return db.prepare(`
    SELECT p.*, u.email AS owner_email,
      (SELECT COUNT(*) FROM issues i WHERE i.project_id = p.id) AS issue_count,
      (SELECT COUNT(*) FROM project_members m WHERE m.project_id = p.id) AS member_count
    FROM projects p LEFT JOIN users u ON u.id = p.owner_id
    ORDER BY p.created_at ASC
  `).all();
}
function deleteProject(id) {
  return db.prepare(`DELETE FROM projects WHERE id = ?`).run(id).changes > 0;
}

// --- Issues ---
const _insIssue = db.prepare(`
  INSERT INTO issues
    (id, project_id, key, number, title, description, type, priority, status, category,
     assignee_id, reporter_id, order_index, created_at, updated_at)
  VALUES
    (@id, @project_id, @key, @number, @title, @description, @type, @priority, @status, @category,
     @assignee_id, @reporter_id, @order_index, @created_at, @updated_at)
`);
const _issuesOf = db.prepare(`
  SELECT i.*, a.name AS assignee_name, a.email AS assignee_email, r.name AS reporter_name
  FROM issues i LEFT JOIN users a ON a.id = i.assignee_id LEFT JOIN users r ON r.id = i.reporter_id
  WHERE i.project_id = ? ORDER BY i.order_index ASC, i.number ASC
`);
const _getIssue = db.prepare(`
  SELECT i.*, a.name AS assignee_name, a.email AS assignee_email, r.name AS reporter_name
  FROM issues i LEFT JOIN users a ON a.id = i.assignee_id LEFT JOIN users r ON r.id = i.reporter_id
  WHERE i.id = ?
`);
const _bumpSeq = db.prepare(`UPDATE projects SET seq = seq + 1 WHERE id = ?`);
const _getSeq = db.prepare(`SELECT seq FROM projects WHERE id = ?`);

function createIssue(projectId, data, reporterId) {
  db.exec('BEGIN');
  try {
    _bumpSeq.run(projectId);
    const number = _getSeq.get(projectId).seq;
    const project = getProject(projectId);
    const id = uid();
    const ts = now();
    _insIssue.run({
      id, project_id: projectId, key: `${project.key}-${number}`, number,
      title: (data.title || 'Untitled issue').trim(),
      description: data.description || '',
      type: TYPES.includes(data.type) ? data.type : 'task',
      priority: PRIORITIES.includes(data.priority) ? data.priority : 'medium',
      status: STATUSES.includes(data.status) ? data.status : 'todo',
      category: CATEGORIES.includes(data.category) ? data.category : 'general',
      assignee_id: data.assigneeId || null,
      reporter_id: reporterId,
      order_index: Date.now(), created_at: ts, updated_at: ts,
    });
    db.exec('COMMIT');
    return getIssue(id);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
function listIssues(projectId) {
  return _issuesOf.all(projectId);
}
function getIssue(id) {
  return _getIssue.get(id);
}
// Field whitelist — prevents mass assignment (OWASP API3). Only these change.
function updateIssue(id, data) {
  const issue = db.prepare(`SELECT * FROM issues WHERE id = ?`).get(id);
  if (!issue) return null;
  const next = {
    title: data.title !== undefined ? String(data.title).trim() : issue.title,
    description: data.description !== undefined ? String(data.description) : issue.description,
    type: TYPES.includes(data.type) ? data.type : issue.type,
    priority: PRIORITIES.includes(data.priority) ? data.priority : issue.priority,
    status: STATUSES.includes(data.status) ? data.status : issue.status,
    category: CATEGORIES.includes(data.category) ? data.category : issue.category,
    assignee_id: data.assigneeId !== undefined ? (data.assigneeId || null) : issue.assignee_id,
    order_index: data.order !== undefined && Number.isFinite(data.order) ? data.order : issue.order_index,
    updated_at: now(), id,
  };
  db.prepare(`
    UPDATE issues SET title=@title, description=@description, type=@type, priority=@priority,
      status=@status, category=@category, assignee_id=@assignee_id, order_index=@order_index, updated_at=@updated_at
    WHERE id=@id
  `).run(next);
  return getIssue(id);
}
function deleteIssue(id) {
  return db.prepare(`DELETE FROM issues WHERE id = ?`).run(id).changes > 0;
}

// --- Comments ---
const _commentsOf = db.prepare(`
  SELECT c.*, u.name AS author_name, u.email AS author_email
  FROM comments c JOIN users u ON u.id = c.author_id
  WHERE c.issue_id = ? ORDER BY c.created_at ASC
`);
function listComments(issueId) {
  return _commentsOf.all(issueId);
}
function addComment(issueId, authorId, body) {
  const id = uid();
  db.prepare(`INSERT INTO comments (id, issue_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)`)
    .run(id, issueId, authorId, String(body).trim(), now());
  return _commentsOf.all(issueId).find((c) => c.id === id);
}

// --- Cross-project issue overview (drives VAPT/Compliance dashboards) ---
function listIssuesForUser(userId) {
  return db.prepare(`
    SELECT i.id, i.project_id, i.key, i.title, i.type, i.priority, i.status, i.category,
           i.assignee_id, i.created_at, i.updated_at,
           p.name AS project_name, p.key AS project_key,
           a.name AS assignee_name
    FROM issues i
    JOIN project_members m ON m.project_id = i.project_id AND m.user_id = ?
    JOIN projects p ON p.id = i.project_id
    LEFT JOIN users a ON a.id = i.assignee_id
    ORDER BY i.updated_at DESC
  `).all(userId);
}

// --- VAPT findings (project-scoped; authz via membership in the route layer) ---
const _insVapt = db.prepare(`INSERT INTO vapt_findings (id, project_id, title, description, severity, status, reporter_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)`);
function listVaptForUser(userId) {
  return db.prepare(`
    SELECT v.*, p.name AS project_name, p.key AS project_key
    FROM vapt_findings v JOIN project_members m ON m.project_id = v.project_id AND m.user_id = ?
    JOIN projects p ON p.id = v.project_id
    ORDER BY v.created_at DESC
  `).all(userId);
}
function getVapt(id) { return db.prepare(`SELECT * FROM vapt_findings WHERE id = ?`).get(id); }
function createVapt(projectId, data, reporterId) {
  const id = uid(); const ts = now();
  _insVapt.run(id, projectId, String(data.title || 'Untitled').trim(), String(data.description || ''),
    SEVERITIES.includes(data.severity) ? data.severity : 'medium',
    TRACK_STATUSES.includes(data.status) ? data.status : 'to_do', reporterId, ts, ts);
  return getVapt(id);
}
function updateVapt(id, data) {
  const v = getVapt(id); if (!v) return null;
  const next = {
    title: data.title !== undefined ? String(data.title).trim() : v.title,
    description: data.description !== undefined ? String(data.description) : v.description,
    severity: SEVERITIES.includes(data.severity) ? data.severity : v.severity,
    status: TRACK_STATUSES.includes(data.status) ? data.status : v.status,
    updated_at: now(), id,
  };
  db.prepare(`UPDATE vapt_findings SET title=@title, description=@description, severity=@severity, status=@status, updated_at=@updated_at WHERE id=@id`).run(next);
  return getVapt(id);
}
function deleteVapt(id) { return db.prepare(`DELETE FROM vapt_findings WHERE id=?`).run(id).changes > 0; }

// --- Compliance items ---
const _insComp = db.prepare(`INSERT INTO compliance_items (id, project_id, framework, control, title, status, reporter_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)`);
function listComplianceForUser(userId) {
  return db.prepare(`
    SELECT c.*, p.name AS project_name, p.key AS project_key
    FROM compliance_items c JOIN project_members m ON m.project_id = c.project_id AND m.user_id = ?
    JOIN projects p ON p.id = c.project_id
    ORDER BY c.created_at DESC
  `).all(userId);
}
function getCompliance(id) { return db.prepare(`SELECT * FROM compliance_items WHERE id = ?`).get(id); }
function createCompliance(projectId, data, reporterId) {
  const id = uid(); const ts = now();
  _insComp.run(id, projectId, String(data.framework || 'General').trim(), String(data.control || '').trim(),
    String(data.title || 'Untitled').trim(), TRACK_STATUSES.includes(data.status) ? data.status : 'to_do', reporterId, ts, ts);
  return getCompliance(id);
}
function updateCompliance(id, data) {
  const c = getCompliance(id); if (!c) return null;
  const next = {
    framework: data.framework !== undefined ? String(data.framework).trim() : c.framework,
    control: data.control !== undefined ? String(data.control).trim() : c.control,
    title: data.title !== undefined ? String(data.title).trim() : c.title,
    status: TRACK_STATUSES.includes(data.status) ? data.status : c.status,
    updated_at: now(), id,
  };
  db.prepare(`UPDATE compliance_items SET framework=@framework, control=@control, title=@title, status=@status, updated_at=@updated_at WHERE id=@id`).run(next);
  return getCompliance(id);
}
function deleteCompliance(id) { return db.prepare(`DELETE FROM compliance_items WHERE id=?`).run(id).changes > 0; }

// --- Audit log (OWASP A09) ---
function writeAudit({ actorId = null, actorEmail = null, action, targetType = null, targetId = null, ip = null, plane = null, detail = null }) {
  db.prepare(`
    INSERT INTO audit_log (id, created_at, actor_id, actor_email, action, target_type, target_id, ip, plane, detail)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(uid(), now(), actorId, actorEmail, action, targetType, targetId, ip, plane, detail);
}
function listAudit({ limit = 200, offset = 0 } = {}) {
  const lim = Math.min(Math.max(Number(limit) || 200, 1), 500);
  const off = Math.max(Number(offset) || 0, 0);
  return db.prepare(`SELECT * FROM audit_log ORDER BY created_at DESC LIMIT ? OFFSET ?`).all(lim, off);
}

module.exports = {
  STATUSES, TYPES, PRIORITIES, ROLES, TRACK_STATUSES, SEVERITIES, CATEGORIES, LOCK_MINUTES,
  createUser, getUserByEmail, getUserById, publicUser, isLocked,
  recordLoginSuccess, recordLoginFailure,
  listUsers, setUserRole, setUserStatus, setUserPassword, countActiveSuperadmins,
  createProject, listProjectsForUser, getProject, isMember, listMembers, addMember,
  listAllProjects, deleteProject,
  createIssue, listIssues, getIssue, updateIssue, deleteIssue, listIssuesForUser,
  listComments, addComment,
  listVaptForUser, getVapt, createVapt, updateVapt, deleteVapt,
  listComplianceForUser, getCompliance, createCompliance, updateCompliance, deleteCompliance,
  writeAudit, listAudit,
};

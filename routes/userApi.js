// User plane API: auth + projects/issues/comments. Every resource route checks
// project membership server-side (no IDOR). Runs on the USER port only.
const express = require('express');
const crypto = require('crypto');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CAP = { email: 200, name: 100, title: 300, desc: 20000, comment: 5000 };
const s = (v, max) => String(v == null ? '' : v).slice(0, max);

module.exports = function userApi({ repo, auth, security }) {
  const r = express.Router();
  const ip = security.clientIp;
  const requireUser = auth.requireAuth('user', repo);
  // Dummy hash so "unknown email" logins take the same time as real ones (anti-enumeration).
  const DUMMY_HASH = auth.hashPassword('kanbo-timing-' + crypto.randomUUID());
  const authLimiter = security.createRateLimiter({
    windowMs: 15 * 60 * 1000, max: 20, keyFn: (req) => 'u:' + ip(req),
    message: 'Too many attempts. Please wait and try again.',
  });
  const audit = (req, e) => repo.writeAudit({ ip: ip(req), plane: 'user', ...e });

  // --- Auth ---
  r.post('/auth/register', authLimiter, (req, res) => {
    const email = s(req.body && req.body.email, CAP.email).trim().toLowerCase();
    const name = s(req.body && req.body.name, CAP.name).trim();
    const password = (req.body && req.body.password) || '';
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'A valid email is required.' });
    if (!name) return res.status(400).json({ error: 'Name is required.' });
    const pwErr = auth.validatePassword(password);
    if (pwErr) return res.status(400).json({ error: pwErr });
    if (repo.getUserByEmail(email)) return res.status(409).json({ error: 'An account with that email already exists.' });

    const user = repo.createUser({ email, name, passwordHash: auth.hashPassword(password), role: 'user' });
    audit(req, { actorId: user.id, actorEmail: user.email, action: 'user.register', targetType: 'user', targetId: user.id });
    auth.setAuthCookie(res, 'user', auth.signToken(user, 'user'));
    res.status(201).json({ user: repo.publicUser(user) });
  });

  r.post('/auth/login', authLimiter, (req, res) => {
    const email = s(req.body && req.body.email, CAP.email).trim().toLowerCase();
    const password = (req.body && req.body.password) || '';
    const user = email ? repo.getUserByEmail(email) : null;
    if (!user) { auth.verifyPassword(password, DUMMY_HASH); return res.status(401).json({ error: 'Incorrect email or password.' }); }
    if (user.status !== 'active') return res.status(403).json({ error: 'This account has been disabled.' });
    if (repo.isLocked(user)) { audit(req, { actorId: user.id, actorEmail: user.email, action: 'user.login.locked' }); return res.status(429).json({ error: 'Account temporarily locked after too many attempts. Try again later.' }); }
    if (!auth.verifyPassword(password, user.password_hash)) {
      const r2 = repo.recordLoginFailure(user.id);
      audit(req, { actorId: user.id, actorEmail: user.email, action: r2.locked ? 'user.login.lockout' : 'user.login.failed' });
      return res.status(401).json({ error: 'Incorrect email or password.' });
    }
    repo.recordLoginSuccess(user.id);
    audit(req, { actorId: user.id, actorEmail: user.email, action: 'user.login' });
    auth.setAuthCookie(res, 'user', auth.signToken(user, 'user'));
    res.json({ user: repo.publicUser(user) });
  });

  r.post('/auth/logout', (req, res) => { auth.clearAuthCookie(res, 'user'); res.status(204).end(); });
  r.get('/auth/me', requireUser, (req, res) => res.json({ user: req.user }));
  r.get('/meta', requireUser, (req, res) => res.json({ statuses: repo.STATUSES, types: repo.TYPES, priorities: repo.PRIORITIES }));

  // --- Authorization helpers (deny by default) ---
  const projectOr404 = (req, res) => {
    const p = repo.getProject(req.params.id);
    if (!p || !repo.isMember(p.id, req.user.id)) { res.status(404).json({ error: 'Project not found.' }); return null; }
    return p;
  };
  const issueOr404 = (req, res) => {
    const i = repo.getIssue(req.params.id);
    if (!i || !repo.isMember(i.project_id, req.user.id)) { res.status(404).json({ error: 'Issue not found.' }); return null; }
    return i;
  };

  // --- Projects ---
  r.get('/projects', requireUser, (req, res) => res.json(repo.listProjectsForUser(req.user.id)));

  r.post('/projects', requireUser, (req, res) => {
    const name = s(req.body && req.body.name, CAP.name).trim();
    if (!name) return res.status(400).json({ error: 'Project name is required.' });
    const project = repo.createProject({ name, key: s(req.body && req.body.key, 12), description: s(req.body && req.body.description, CAP.desc), ownerId: req.user.id });
    audit(req, { actorId: req.user.id, actorEmail: req.user.email, action: 'project.create', targetType: 'project', targetId: project.id });
    res.status(201).json(project);
  });

  r.get('/projects/:id', requireUser, (req, res) => { const p = projectOr404(req, res); if (p) res.json(p); });
  r.get('/projects/:id/members', requireUser, (req, res) => { const p = projectOr404(req, res); if (p) res.json(repo.listMembers(p.id)); });

  r.post('/projects/:id/members', requireUser, (req, res) => {
    const p = projectOr404(req, res); if (!p) return;
    const email = s(req.body && req.body.email, CAP.email).trim().toLowerCase();
    const u = email ? repo.getUserByEmail(email) : null;
    if (!u) return res.status(404).json({ error: 'No user with that email. They need to sign up first.' });
    repo.addMember(p.id, u.id, 'member');
    audit(req, { actorId: req.user.id, actorEmail: req.user.email, action: 'project.member.add', targetType: 'project', targetId: p.id, detail: u.email });
    res.status(201).json(repo.listMembers(p.id));
  });

  r.get('/projects/:id/issues', requireUser, (req, res) => { const p = projectOr404(req, res); if (p) res.json(repo.listIssues(p.id)); });

  r.post('/projects/:id/issues', requireUser, (req, res) => {
    const p = projectOr404(req, res); if (!p) return;
    const title = s(req.body && req.body.title, CAP.title).trim();
    if (!title) return res.status(400).json({ error: 'Issue title is required.' });
    const assigneeId = (req.body && req.body.assigneeId) || null;
    if (assigneeId && !repo.isMember(p.id, assigneeId)) return res.status(400).json({ error: 'Assignee must be a project member.' });
    const issue = repo.createIssue(p.id, {
      title, description: s(req.body && req.body.description, CAP.desc),
      type: req.body && req.body.type, priority: req.body && req.body.priority,
      status: req.body && req.body.status, assigneeId,
    }, req.user.id);
    audit(req, { actorId: req.user.id, actorEmail: req.user.email, action: 'issue.create', targetType: 'issue', targetId: issue.id });
    res.status(201).json(issue);
  });

  // --- Issues ---
  r.get('/issues/:id', requireUser, (req, res) => { const i = issueOr404(req, res); if (i) res.json(i); });

  r.patch('/issues/:id', requireUser, (req, res) => {
    const i = issueOr404(req, res); if (!i) return;
    const b = req.body || {};
    if (b.assigneeId && !repo.isMember(i.project_id, b.assigneeId)) return res.status(400).json({ error: 'Assignee must be a project member.' });
    const patch = {
      title: b.title !== undefined ? s(b.title, CAP.title) : undefined,
      description: b.description !== undefined ? s(b.description, CAP.desc) : undefined,
      type: b.type, priority: b.priority, status: b.status,
      assigneeId: b.assigneeId, order: b.order,
    };
    const updated = repo.updateIssue(i.id, patch);
    audit(req, { actorId: req.user.id, actorEmail: req.user.email, action: 'issue.update', targetType: 'issue', targetId: i.id });
    res.json(updated);
  });

  r.delete('/issues/:id', requireUser, (req, res) => {
    const i = issueOr404(req, res); if (!i) return;
    repo.deleteIssue(i.id);
    audit(req, { actorId: req.user.id, actorEmail: req.user.email, action: 'issue.delete', targetType: 'issue', targetId: i.id });
    res.status(204).end();
  });

  // --- Comments ---
  r.get('/issues/:id/comments', requireUser, (req, res) => { const i = issueOr404(req, res); if (i) res.json(repo.listComments(i.id)); });

  r.post('/issues/:id/comments', requireUser, (req, res) => {
    const i = issueOr404(req, res); if (!i) return;
    const body = s(req.body && req.body.body, CAP.comment).trim();
    if (!body) return res.status(400).json({ error: 'Comment cannot be empty.' });
    res.status(201).json(repo.addComment(i.id, req.user.id, body));
  });

  return r;
};

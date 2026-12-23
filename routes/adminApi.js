// Admin plane API: superadmin-only. Runs on the ADMIN port only (separate from
// the user app). A normal user's session cookie is a different name + secret +
// audience, so it is invalid here; every route also re-checks role === superadmin.
const express = require('express');
const crypto = require('crypto');

const CAP = { email: 200 };
const s = (v, max) => String(v == null ? '' : v).slice(0, max);

module.exports = function adminApi({ repo, auth, security }) {
  const r = express.Router();
  const ip = security.clientIp;
  const requireAdmin = auth.requireAuth('admin', repo, { superadmin: true });
  const DUMMY_HASH = auth.hashPassword('kanbo-timing-' + crypto.randomUUID());
  const authLimiter = security.createRateLimiter({
    windowMs: 15 * 60 * 1000, max: 15, keyFn: (req) => 'a:' + ip(req),
    message: 'Too many attempts. Please wait and try again.',
  });
  const audit = (req, e) => repo.writeAudit({ ip: ip(req), plane: 'admin', ...e });

  // --- Admin auth (no self-signup; superadmins are provisioned or promoted) ---
  r.post('/auth/login', authLimiter, (req, res) => {
    const email = s(req.body && req.body.email, CAP.email).trim().toLowerCase();
    const password = (req.body && req.body.password) || '';
    const user = email ? repo.getUserByEmail(email) : null;
    if (!user) { auth.verifyPassword(password, DUMMY_HASH); return res.status(401).json({ error: 'Incorrect email or password.' }); }
    if (user.status !== 'active') return res.status(403).json({ error: 'This account has been disabled.' });
    if (repo.isLocked(user)) return res.status(429).json({ error: 'Account temporarily locked. Try again later.' });
    if (!auth.verifyPassword(password, user.password_hash)) {
      const r2 = repo.recordLoginFailure(user.id);
      audit(req, { actorId: user.id, actorEmail: user.email, action: r2.locked ? 'admin.login.lockout' : 'admin.login.failed' });
      return res.status(401).json({ error: 'Incorrect email or password.' });
    }
    if (user.role !== 'superadmin') {
      audit(req, { actorId: user.id, actorEmail: user.email, action: 'admin.login.denied' });
      return res.status(403).json({ error: 'This console is restricted to administrators.' });
    }
    repo.recordLoginSuccess(user.id);
    audit(req, { actorId: user.id, actorEmail: user.email, action: 'admin.login' });
    auth.setAuthCookie(res, 'admin', auth.signToken(user, 'admin'));
    res.json({ user: repo.publicUser(user) });
  });

  r.post('/auth/logout', (req, res) => { auth.clearAuthCookie(res, 'admin'); res.status(204).end(); });
  r.get('/auth/me', requireAdmin, (req, res) => res.json({ user: req.user }));

  // --- Users ---
  r.get('/users', requireAdmin, (req, res) => res.json(repo.listUsers()));

  r.patch('/users/:id/role', requireAdmin, (req, res) => {
    const target = repo.getUserById(req.params.id);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    const role = s(req.body && req.body.role, 20);
    if (!repo.ROLES.includes(role)) return res.status(400).json({ error: 'Invalid role.' });
    if (target.id === req.user.id) return res.status(400).json({ error: 'You cannot change your own role.' });
    if (target.role === 'superadmin' && role !== 'superadmin' && repo.countActiveSuperadmins() <= 1) {
      return res.status(400).json({ error: 'Cannot demote the last active superadmin.' });
    }
    const updated = repo.setUserRole(target.id, role);
    audit(req, { actorId: req.user.id, actorEmail: req.user.email, action: 'admin.user.role', targetType: 'user', targetId: target.id, detail: role });
    res.json(repo.publicUser(updated));
  });

  r.patch('/users/:id/status', requireAdmin, (req, res) => {
    const target = repo.getUserById(req.params.id);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    const status = s(req.body && req.body.status, 20);
    if (!['active', 'disabled'].includes(status)) return res.status(400).json({ error: 'Invalid status.' });
    if (target.id === req.user.id) return res.status(400).json({ error: 'You cannot change your own status.' });
    if (target.role === 'superadmin' && status === 'disabled' && repo.countActiveSuperadmins() <= 1) {
      return res.status(400).json({ error: 'Cannot disable the last active superadmin.' });
    }
    const updated = repo.setUserStatus(target.id, status);
    audit(req, { actorId: req.user.id, actorEmail: req.user.email, action: 'admin.user.status', targetType: 'user', targetId: target.id, detail: status });
    res.json({ id: updated.id, email: updated.email, name: updated.name, role: updated.role, status: updated.status });
  });

  // --- Projects (oversight) ---
  r.get('/projects', requireAdmin, (req, res) => res.json(repo.listAllProjects()));

  r.delete('/projects/:id', requireAdmin, (req, res) => {
    const p = repo.getProject(req.params.id);
    if (!p) return res.status(404).json({ error: 'Project not found.' });
    repo.deleteProject(p.id);
    audit(req, { actorId: req.user.id, actorEmail: req.user.email, action: 'admin.project.delete', targetType: 'project', targetId: p.id, detail: p.name });
    res.status(204).end();
  });

  // --- Audit log ---
  r.get('/audit', requireAdmin, (req, res) => res.json(repo.listAudit({ limit: req.query.limit, offset: req.query.offset })));

  return r;
};

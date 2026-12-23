// Admin plane API. Open to 'admin' and 'superadmin' (never 'user'). Runs on the
// ADMIN port only; a user-plane cookie is a different name/secret/audience so it
// is invalid here. Admins have the same access as superadmins EXCEPT:
//   - only a superadmin can reset passwords
//   - only a superadmin can grant/modify/disable the superadmin role
const express = require('express');
const crypto = require('crypto');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CAP = { email: 200, name: 100 };
const s = (v, max) => String(v == null ? '' : v).slice(0, max);
const ADMIN_ROLES = ['admin', 'superadmin'];

module.exports = function adminApi({ repo, auth, security }) {
  const r = express.Router();
  const ip = security.clientIp;
  const requireAdmin = auth.requireAuth('admin', repo, { roles: ADMIN_ROLES });
  const DUMMY_HASH = auth.hashPassword('kanbo-timing-' + crypto.randomUUID());
  const authLimiter = security.createRateLimiter({
    windowMs: 15 * 60 * 1000, max: 15, keyFn: (req) => 'a:' + ip(req),
    message: 'Too many attempts. Please wait and try again.',
  });
  const audit = (req, e) => repo.writeAudit({ ip: ip(req), plane: 'admin', ...e });

  // --- Admin auth (admin or superadmin; no self-signup) ---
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
    if (!ADMIN_ROLES.includes(user.role)) {
      audit(req, { actorId: user.id, actorEmail: user.email, action: 'admin.login.denied' });
      return res.status(403).json({ error: 'This console is restricted to administrators.' });
    }
    repo.recordLoginSuccess(user.id);
    audit(req, { actorId: user.id, actorEmail: user.email, action: 'admin.login' });
    const sid = repo.createSession(user.id, 'admin');
    auth.setAuthCookie(res, 'admin', auth.signToken(user, 'admin', sid));
    res.json({ user: repo.publicUser(user) });
  });

  r.post('/auth/logout', (req, res) => {
    const sess = auth.currentSession(req, 'admin');
    if (sess) repo.deleteSession(sess.sid); // end just this device's session
    auth.clearAuthCookie(res, 'admin');
    res.status(204).end();
  });
  r.post('/auth/logout-all', requireAdmin, (req, res) => {
    repo.deleteAllSessions(req.user.id); // end every session for this user
    auth.clearAuthCookie(res, 'admin');
    res.status(204).end();
  });
  r.get('/auth/me', requireAdmin, (req, res) => res.json({ user: req.user }));

  // --- Users ---
  r.get('/users', requireAdmin, (req, res) => res.json(repo.listUsers()));

  // Create a user (admins can create user/admin; only superadmins can create superadmin).
  r.post('/users', requireAdmin, (req, res) => {
    const email = s(req.body && req.body.email, CAP.email).trim().toLowerCase();
    const name = s(req.body && req.body.name, CAP.name).trim();
    const password = (req.body && req.body.password) || '';
    const role = s(req.body && req.body.role, 20) || 'user';
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'A valid email is required.' });
    if (!name) return res.status(400).json({ error: 'Name is required.' });
    if (!repo.ROLES.includes(role)) return res.status(400).json({ error: 'Invalid role.' });
    const pwErr = auth.validatePassword(password);
    if (pwErr) return res.status(400).json({ error: pwErr });
    if (role === 'superadmin' && req.user.role !== 'superadmin') return res.status(403).json({ error: 'Only a superadmin can create a superadmin.' });
    if (repo.getUserByEmail(email)) return res.status(409).json({ error: 'An account with that email already exists.' });

    const user = repo.createUser({ email, name, passwordHash: auth.hashPassword(password), role });
    audit(req, { actorId: req.user.id, actorEmail: req.user.email, action: 'admin.user.create', targetType: 'user', targetId: user.id, detail: role });
    res.status(201).json(repo.publicUser(user));
  });

  r.patch('/users/:id/role', requireAdmin, (req, res) => {
    const target = repo.getUserById(req.params.id);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    const role = s(req.body && req.body.role, 20);
    if (!repo.ROLES.includes(role)) return res.status(400).json({ error: 'Invalid role.' });
    if (target.id === req.user.id) return res.status(400).json({ error: 'You cannot change your own role.' });
    // Only a superadmin may grant the superadmin role or modify a superadmin.
    if ((role === 'superadmin' || target.role === 'superadmin') && req.user.role !== 'superadmin') {
      return res.status(403).json({ error: 'Only a superadmin can manage superadmin roles.' });
    }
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
    if (target.role === 'superadmin' && req.user.role !== 'superadmin') {
      return res.status(403).json({ error: 'Only a superadmin can change a superadmin.' });
    }
    if (target.role === 'superadmin' && status === 'disabled' && repo.countActiveSuperadmins() <= 1) {
      return res.status(400).json({ error: 'Cannot disable the last active superadmin.' });
    }
    const updated = repo.setUserStatus(target.id, status);
    audit(req, { actorId: req.user.id, actorEmail: req.user.email, action: 'admin.user.status', targetType: 'user', targetId: target.id, detail: status });
    res.json({ id: updated.id, email: updated.email, name: updated.name, role: updated.role, status: updated.status });
  });

  // Password reset — SUPERADMIN ONLY (admins are explicitly excluded).
  r.patch('/users/:id/password', requireAdmin, (req, res) => {
    if (req.user.role !== 'superadmin') return res.status(403).json({ error: 'Only a superadmin can reset passwords.' });
    const target = repo.getUserById(req.params.id);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    const password = (req.body && req.body.password) || '';
    const pwErr = auth.validatePassword(password);
    if (pwErr) return res.status(400).json({ error: pwErr });
    repo.setUserPassword(target.id, auth.hashPassword(password));
    repo.deleteAllSessions(target.id); // force the user to re-login everywhere
    audit(req, { actorId: req.user.id, actorEmail: req.user.email, action: 'admin.user.password_reset', targetType: 'user', targetId: target.id });
    res.json({ ok: true });
  });

  // Delete a user — SUPERADMIN ONLY (admins are explicitly excluded).
  r.delete('/users/:id', requireAdmin, (req, res) => {
    if (req.user.role !== 'superadmin') return res.status(403).json({ error: 'Only a superadmin can delete users.' });
    const target = repo.getUserById(req.params.id);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    if (target.id === req.user.id) return res.status(400).json({ error: 'You cannot delete your own account.' });
    if (target.role === 'superadmin' && repo.countActiveSuperadmins() <= 1) {
      return res.status(400).json({ error: 'Cannot delete the last active superadmin.' });
    }
    repo.deleteUser(target.id, req.user.id); // reassigns their projects to you
    audit(req, { actorId: req.user.id, actorEmail: req.user.email, action: 'admin.user.delete', targetType: 'user', targetId: target.id, detail: target.email });
    res.status(204).end();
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

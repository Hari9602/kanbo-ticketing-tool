// Kanbo auth: password hashing (bcrypt), password policy, and plane-scoped
// JWT sessions. User plane and admin plane use SEPARATE secrets + audiences,
// so a token minted for one plane is cryptographically invalid on the other.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const DATA_DIR = path.join(__dirname, 'data');
const SECURE_COOKIES = process.env.KANBO_SECURE === '1';

// idleMs = sliding inactivity timeout per plane. The session ends after this long
// with no activity (the cookie/JWT is renewed on every authenticated request).
// Users: 15 minutes. Admins / superadmins: 5 minutes.
const PLANES = {
  user:  { cookie: 'kanbo_uid', aud: 'kanbo:user',  envKey: 'KANBO_USER_SECRET',  file: 'user.secret',  idleMs: 15 * 60 * 1000 },
  admin: { cookie: 'kanbo_aid', aud: 'kanbo:admin', envKey: 'KANBO_ADMIN_SECRET', file: 'admin.secret', idleMs: 5 * 60 * 1000 },
};

function loadSecret(plane) {
  const cfg = PLANES[plane];
  if (process.env[cfg.envKey]) return process.env[cfg.envKey];
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const file = path.join(DATA_DIR, cfg.file);
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const secret = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}
const SECRETS = { user: loadSecret('user'), admin: loadSecret('admin') };

// --- Passwords ---
const COMMON = new Set(['password', 'password1', '12345678', 'qwertyuiop', 'letmein123', 'kanbo12345', 'administrator']);
function validatePassword(pw) {
  if (typeof pw !== 'string' || pw.length < 10) return 'Password must be at least 10 characters.';
  if (pw.length > 200) return 'Password is too long.';
  if (!/[a-zA-Z]/.test(pw) || !/[0-9]/.test(pw)) return 'Password must contain letters and numbers.';
  if (COMMON.has(pw.toLowerCase())) return 'That password is too common.';
  return null;
}
function hashPassword(pw) {
  return bcrypt.hashSync(pw, 12);
}
function verifyPassword(pw, hash) {
  try { return bcrypt.compareSync(pw, hash); } catch { return false; }
}

// --- Tokens / cookies ---
function signToken(user, plane, sid) {
  const cfg = PLANES[plane];
  return jwt.sign(
    { sub: user.id, email: user.email, name: user.name, role: user.role, se: user.session_epoch || 0, sid: sid || null },
    SECRETS[plane],
    { expiresIn: Math.floor(cfg.idleMs / 1000), audience: cfg.aud, issuer: 'kanbo' }
  );
}
function setAuthCookie(res, plane, token) {
  res.cookie(PLANES[plane].cookie, token, {
    httpOnly: true, sameSite: 'lax', secure: SECURE_COOKIES, path: '/', maxAge: PLANES[plane].idleMs,
  });
}
function clearAuthCookie(res, plane) {
  res.clearCookie(PLANES[plane].cookie, { path: '/' });
}

// Verify a plane's cookie; returns payload or null.
function verify(req, plane) {
  const cfg = PLANES[plane];
  const token = req.cookies && req.cookies[cfg.cookie];
  if (!token) return null;
  try {
    return jwt.verify(token, SECRETS[plane], { audience: cfg.aud, issuer: 'kanbo' });
  } catch {
    return null;
  }
}

// Best-effort: the authenticated user id from a plane cookie, or null. Used by
// logout to revoke the session even though the route itself isn't auth-guarded.
function currentUserId(req, plane) {
  const payload = verify(req, plane);
  return payload ? payload.sub : null;
}

// Best-effort: { userId, sid } from a plane cookie, or null. Used by logout.
function currentSession(req, plane) {
  const payload = verify(req, plane);
  return payload ? { userId: payload.sub, sid: payload.sid } : null;
}

// Middleware factory. `repo` is injected to re-check the live user on each request
// (status/role changes take effect immediately — no stale token trust).
// `roles`: optional allow-list of roles permitted on this plane/route.
function requireAuth(plane, repo, { roles = null } = {}) {
  return function (req, res, next) {
    const payload = verify(req, plane);
    if (!payload) return res.status(401).json({ error: 'Authentication required.' });
    const user = repo.getUserById(payload.sub);
    if (!user || user.status !== 'active') return res.status(401).json({ error: 'Account unavailable.' });
    // Server-side revocation: a logout/idle-out bumps session_epoch, invalidating
    // every token issued before it — so a captured/old cookie stops working.
    if ((payload.se || 0) !== (user.session_epoch || 0)) return res.status(401).json({ error: 'Session is no longer valid.' });
    // Per-device session: the sid must still exist (logout/sign-out-all deletes it).
    if (!repo.sessionValid(payload.sid, user.id)) return res.status(401).json({ error: 'Session is no longer valid.' });
    if (roles && !roles.includes(user.role)) return res.status(403).json({ error: 'Forbidden.' });
    req.user = { id: user.id, email: user.email, name: user.name, role: user.role };
    repo.touchSession(payload.sid);
    // Sliding idle window: renew the session cookie (same session id) on each request.
    setAuthCookie(res, plane, signToken(user, plane, payload.sid));
    next();
  };
}

module.exports = {
  PLANES,
  validatePassword,
  hashPassword,
  verifyPassword,
  signToken,
  setAuthCookie,
  clearAuthCookie,
  requireAuth,
  currentUserId,
  currentSession,
};

// Kanbo security middleware: headers, rate limiting, CSRF, error handling.
// Dependency-free on purpose — fewer components, smaller attack surface.
const crypto = require('crypto');

// --- Client IP (do NOT trust X-Forwarded-For unless explicitly behind a proxy) ---
const TRUST_PROXY = process.env.KANBO_TRUST_PROXY === '1';
function clientIp(req) {
  if (TRUST_PROXY) {
    const xff = (req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (xff) return xff;
  }
  return (req.socket && req.socket.remoteAddress) || req.ip || 'unknown';
}

// --- Security headers (OWASP A05; clickjacking, MIME sniffing, referrer leak) ---
// CSP: scripts only from same origin (blocks injected inline/remote JS -> XSS).
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const SECURE_COOKIES = process.env.KANBO_SECURE === '1';

function securityHeaders(req, res, next) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), interest-cohort=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (SECURE_COOKIES) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
}

// --- In-memory fixed-window rate limiter (A04/API4; MITRE T1110 brute force) ---
function createRateLimiter({ windowMs, max, keyFn, message = 'Too many requests. Please slow down.' }) {
  const hits = new Map(); // key -> { count, resetAt }
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
  }, windowMs).unref();

  return function rateLimit(req, res, next) {
    const key = keyFn(req);
    const now = Date.now();
    let rec = hits.get(key);
    if (!rec || rec.resetAt <= now) {
      rec = { count: 0, resetAt: now + windowMs };
      hits.set(key, rec);
    }
    rec.count += 1;
    const remaining = Math.max(0, max - rec.count);
    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(remaining));
    if (rec.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((rec.resetAt - now) / 1000)));
      return res.status(429).json({ error: message });
    }
    next();
  };
}

// --- CSRF: double-submit cookie (A01 session riding) ---
function timingEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ab.length !== bb.length || ab.length === 0) return false;
  return crypto.timingSafeEqual(ab, bb);
}

function issueCsrfCookie(cookieName) {
  return function (req, res, next) {
    if (!req.cookies || !req.cookies[cookieName]) {
      const token = crypto.randomBytes(32).toString('hex');
      res.cookie(cookieName, token, { httpOnly: false, sameSite: 'lax', secure: SECURE_COOKIES, path: '/' });
      req.cookies = req.cookies || {};
      req.cookies[cookieName] = token;
    }
    next();
  };
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
function enforceCsrf(cookieName) {
  return function (req, res, next) {
    if (SAFE_METHODS.has(req.method)) return next();
    const cookie = req.cookies && req.cookies[cookieName];
    const header = req.get('X-CSRF-Token');
    if (!cookie || !header || !timingEqual(cookie, header)) {
      return res.status(403).json({ error: 'Invalid or missing CSRF token.' });
    }
    next();
  };
}

// --- Error handling: never leak stack traces to clients (A05/A09) ---
function notFound(req, res) {
  res.status(404).json({ error: 'Not found' });
}
function errorHandler(err, req, res, _next) {
  // eslint-disable-next-line no-console
  console.error('[kanbo] unhandled error:', err && err.message);
  if (res.headersSent) return;
  res.status(500).json({ error: 'Internal server error' });
}

module.exports = {
  clientIp,
  securityHeaders,
  createRateLimiter,
  issueCsrfCookie,
  enforceCsrf,
  notFound,
  errorHandler,
  SECURE_COOKIES,
};

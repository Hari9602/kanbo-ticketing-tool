// Builds a hardened Express app for one plane (user or admin). Middleware order
// matters: headers -> cookies -> CSRF issue -> JSON(limit) -> static -> rate-limit
// -> CSRF enforce -> routes -> 404 -> error handler.
const express = require('express');
const path = require('path');
const cookieParser = require('cookie-parser');
const security = require('./security');

function createApp({ staticDir, csrfCookie, apiRouter }) {
  const app = express();
  app.disable('x-powered-by');       // don't advertise the framework (A05)
  app.set('trust proxy', process.env.KANBO_TRUST_PROXY === '1');

  app.use(security.securityHeaders);
  app.use(cookieParser());
  app.use(security.issueCsrfCookie(csrfCookie));
  app.use(express.json({ limit: '32kb' }));   // body-size cap (API4 resource abuse)

  app.use(express.static(path.join(__dirname, staticDir), {
    dotfiles: 'ignore',
    index: ['index.html'],
    setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff'),
  }));

  // Baseline API rate limit per IP, then CSRF enforcement on state changes.
  app.use('/api', security.createRateLimiter({
    windowMs: 15 * 60 * 1000, max: 600, keyFn: security.clientIp,
  }));
  app.use('/api', security.enforceCsrf(csrfCookie));
  app.use('/api', apiRouter);

  app.use(security.notFound);
  app.use(security.errorHandler);
  return app;
}

module.exports = createApp;

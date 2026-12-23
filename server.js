// Kanbo entrypoint. Starts TWO isolated apps on TWO different ports:
//   - User app  (projects/issues)      on PORT        (default 4000)
//   - Admin app (superadmin console)   on ADMIN_PORT  (default 4100)
// They share the database but NOTHING else: separate static roots, separate
// cookies, separate JWT secrets + audiences, separate CSRF cookies.
const createApp = require('./createApp');
const repo = require('./repo');
const auth = require('./auth');
const security = require('./security');
const userApi = require('./routes/userApi');
const adminApi = require('./routes/adminApi');

const deps = { repo, auth, security };

const userApp = createApp({ staticDir: 'public', csrfCookie: 'csrf_u', apiRouter: userApi(deps) });
const adminApp = createApp({ staticDir: 'admin', csrfCookie: 'csrf_a', apiRouter: adminApi(deps) });

const USER_PORT = Number(process.env.PORT) || 4000;
const ADMIN_PORT = Number(process.env.ADMIN_PORT) || 4100;

if (USER_PORT === ADMIN_PORT) {
  // eslint-disable-next-line no-console
  console.error('Refusing to start: user and admin planes must use different ports.');
  process.exit(1);
}

// Periodically purge stale sessions (last activity past the plane's idle window —
// their tokens have already expired). Runs at startup and every 5 minutes.
function sweepSessions() {
  const now = Date.now();
  repo.cleanupStaleSessions({
    user: new Date(now - auth.PLANES.user.idleMs).toISOString(),
    admin: new Date(now - auth.PLANES.admin.idleMs).toISOString(),
  });
}
sweepSessions();
setInterval(sweepSessions, 5 * 60 * 1000).unref();

userApp.listen(USER_PORT, () => console.log(`Kanbo user app   -> http://localhost:${USER_PORT}`));
adminApp.listen(ADMIN_PORT, () => console.log(`Kanbo admin app  -> http://localhost:${ADMIN_PORT}`));

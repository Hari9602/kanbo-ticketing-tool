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

// Defaults 4500/4600: ports < 4464 and the 8306+ block are often reserved by
// Windows/Hyper-V (WinNAT), which causes EACCES. Override with PORT / ADMIN_PORT.
const USER_PORT = Number(process.env.PORT) || 4500;
const ADMIN_PORT = Number(process.env.ADMIN_PORT) || 4600;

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

function listen(app, port, label) {
  const srv = app.listen(port, () => console.log(`Kanbo ${label} -> http://localhost:${port}`));
  srv.on('error', (err) => {
    if (err.code === 'EACCES') {
      console.error(`\nCannot bind port ${port}: it is reserved by Windows (Hyper-V/WinNAT).`);
      console.error(`Run it on free ports, e.g.:  $env:PORT=5500; $env:ADMIN_PORT=5600; npm start`);
      console.error(`(See reserved ranges with: netsh int ipv4 show excludedportrange protocol=tcp)`);
    } else if (err.code === 'EADDRINUSE') {
      console.error(`\nCannot bind port ${port}: already in use. Stop the other process or set PORT/ADMIN_PORT.`);
    } else {
      console.error(err);
    }
    process.exit(1);
  });
}
listen(userApp, USER_PORT, 'user app ');
listen(adminApp, ADMIN_PORT, 'admin app');

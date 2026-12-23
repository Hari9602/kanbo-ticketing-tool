# Kanbo

A hardened, self-hosted issue tracker with a Kanban board, user accounts,
role-based access, and an **isolated superadmin console that runs on a separate
port**. Real SQLite database, security controls mapped to OWASP and MITRE ATT&CK,
and **zero third-party runtime dependencies beyond four well-maintained packages**.
Open source (MIT), runs locally, no license fees.

Kanbo is an independent, clean-room project. It is **not** affiliated with,
endorsed by, or derived from Atlassian or Jira.

## Two planes, two ports

Kanbo starts **two isolated apps**:

| Plane | Default port | Who | Static root |
|-------|--------------|-----|-------------|
| **User app** | `:4000` | Everyone — projects, boards, issues | `public/` |
| **Admin console** | `:4100` | Superadmins only — users, roles, oversight, audit log | `admin/` |

They share only the database. Everything else is separate: **separate session
cookies, separate JWT signing secrets, separate audiences, separate CSRF cookies,
separate static roots.** A user token is cryptographically invalid on the admin
plane and vice-versa, and every admin route additionally re-checks
`role === superadmin`. The server refuses to start if both are configured to the
same port.

## Roles

- **Global role** (`superadmin` / `admin` / `user`) governs the admin console.
  - **superadmin** — full control, including password resets and managing other
    superadmins.
  - **admin** — same access as a superadmin **except**: cannot reset passwords,
    and cannot grant, modify, or disable the `superadmin` role.
  - **user** — uses the product (board, issues, VAPT/Compliance), no console access.
- **Project role** (`owner` / `member`) governs project data.
- **No self-registration.** Accounts are created only by an admin/superadmin from
  the console (an admin may create `user`/`admin`; only a superadmin may create a
  `superadmin`). Roles can never be set by the account holder — no privilege
  escalation via mass assignment.

## Features

- Projects with per-project issue keys (`KAN-1`), members, and roles
- Kanban board (To Do / In Progress / In Review / Done) with drag-and-drop
- Issues: type, priority, assignee, description; inline-editing slide-over panel
- Comments; text search and filters; keyboard shortcuts
- Admin console: create users, manage roles & status, reset passwords and delete
  users (superadmin only), oversee all projects, view the security audit log
- **Every board issue carries a mandatory category** — VAPT, Compliance, or General.
- **VAPT, Compliance, and General dashboards** roll up the matching issues across
  *all* your projects: a status pie (Pending / In Progress / Done), completion
  coverage, and a **per-project breakdown** (which project has how many pending /
  WIP / done).
- **VAPT, Compliance, and General trackers** list those issues across projects with
  inline status changes and **CSV / Excel export**.
- Account lockout, rate limiting, and a full audit trail

## Security controls

Hand-rolled and dependency-free where practical (fewer components = smaller
attack surface). `npm audit` reports **0 vulnerabilities**.

| Area | Control |
|------|---------|
| **A01 / API1 — Broken access control / IDOR / BOLA** | Every project/issue/comment route verifies membership server-side; deny-by-default; random UUID ids; admin plane isolated + role-gated |
| **A02 — Cryptographic failures** | bcrypt (cost 12) password hashing; signed JWTs; `httpOnly` + `SameSite=Lax` cookies; `Secure` + HSTS when `KANBO_SECURE=1` |
| **A03 — Injection** | Parameterized SQL everywhere; no `innerHTML` with data (XSS-safe DOM); strict CSP (`script-src 'self'`) |
| **A04 / API4 — Insecure design / resource abuse** | Rate limiting (per-IP global + stricter on auth); 32 KB body cap; input length caps; separate admin plane |
| **A05 / API8 — Misconfiguration** | CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, COOP/CORP; `x-powered-by` removed; generic error responses (no stack traces) |
| **A06 — Vulnerable components** | Only `express`, `cookie-parser`, `bcryptjs`, `jsonwebtoken` (current/patched); `npm audit` clean |
| **A07 / API2 — Auth failures** | Strong password policy; account lockout after 5 failures (15 min); anti-enumeration (generic errors + constant-time dummy hash); live status/role re-check per request; **idle session timeout — 15 min (users) / 5 min (admins), sliding, with a 30-second "stay signed in" warning**; **per-device server-side sessions** — logout ends just that device; "sign out of all devices" and a password reset end every session; a logged-out/old cookie stops working; expired session rows are pruned automatically (startup + every 5 min) |
| **API3 — Mass assignment** | Strict field whitelists on create/update; role/owner/reporter never client-settable |
| **API5 — Broken function-level auth** | Admin functions only exist on the admin plane behind a superadmin check |
| **A09 — Logging & monitoring** | Append-only `audit_log` of logins, failures, lockouts, denials, and admin actions, viewable by superadmins |
| **CSRF** | Double-submit cookie + `X-CSRF-Token` header on all state-changing requests |

**MITRE ATT&CK mitigations:** T1110 Brute Force (lockout + rate limit), T1078
Valid Accounts / T1098 Account Manipulation (audit log + live role checks),
T1190 Exploit Public-Facing App (input validation, CSP, patched deps), T1528
Steal Session Token (httpOnly/SameSite cookies, short-lived JWT, plane-scoped
secrets), T1021 Remote Services misuse (deny-by-default authorization).

> Rate limiting and lockout counters are in-memory / single-node. For a
> multi-node deployment, move them to a shared store (e.g. Redis) and put the app
> behind a TLS-terminating proxy with `KANBO_SECURE=1` and `KANBO_TRUST_PROXY=1`.

## Requirements

- [Node.js](https://nodejs.org) **22.5+** (the database is built into Node).
  Node 22/23: start with `node --experimental-sqlite server.js`. Node 24+: no flag.

## Run it locally

```bash
cd kanbo
npm install
npm run seed      # optional: superadmin + demo users + sample project
npm start
```

- User app:        http://localhost:4000
- Admin console:   http://localhost:4100

Seed logins:

```
  Superadmin console (:4100)   admin@kanbo.local  /  adminpass123
  User app (:4000)             demo@kanbo.local   /  demopass123
```

## Configuration (environment variables)

| Var | Default | Purpose |
|-----|---------|---------|
| `PORT` | `4000` | User app port |
| `ADMIN_PORT` | `4100` | Admin console port (must differ from `PORT`) |
| `KANBO_USER_SECRET` / `KANBO_ADMIN_SECRET` | auto-generated to `data/*.secret` | JWT signing secrets (set these in production) |
| `KANBO_SECURE` | `0` | Set `1` behind HTTPS to add `Secure` cookies + HSTS |
| `KANBO_TRUST_PROXY` | `0` | Set `1` only behind a trusted reverse proxy (uses `X-Forwarded-For`) |

## Data

SQLite at `data/kanbo.db`; signing secrets at `data/*.secret`. All git-ignored.
Back up by copying `data/`. Delete `data/kanbo.db` and re-seed to start fresh.

## API (summary)

**User plane (`:4000`)** — `POST /api/auth/register|login|logout`, `GET /api/auth/me`,
`GET/POST /api/projects`, `GET /api/projects/:id/{members,issues}`,
`POST /api/projects/:id/{members,issues}`, `GET/PATCH/DELETE /api/issues/:id`,
`GET/POST /api/issues/:id/comments`.

**Admin plane (`:4100`, superadmin)** — `POST /api/auth/login|logout`, `GET /api/auth/me`,
`GET /api/users`, `PATCH /api/users/:id/{role,status}`,
`GET /api/projects`, `DELETE /api/projects/:id`, `GET /api/audit`.

All non-auth routes require a session; all state-changing routes require the CSRF header.

## License

MIT — see [LICENSE](LICENSE).

// Kanbo database. SQLite via Node's built-in node:sqlite — a real embedded SQL
// database with ZERO native build step. Requires Node >= 22.5
// (Node 22/23: run with --experimental-sqlite; Node 24+ needs no flag).
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'kanbo.db'));
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id              TEXT PRIMARY KEY,
  email           TEXT UNIQUE NOT NULL,
  name            TEXT NOT NULL,
  password_hash   TEXT NOT NULL,
  role            TEXT NOT NULL DEFAULT 'user',       -- 'superadmin' | 'admin' | 'user'
  status          TEXT NOT NULL DEFAULT 'active',     -- 'active' | 'disabled'
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until    TEXT,
  last_login_at   TEXT,
  created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id          TEXT PRIMARY KEY,
  key         TEXT NOT NULL,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner_id    TEXT NOT NULL REFERENCES users(id),
  seq         INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_members (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       TEXT NOT NULL DEFAULT 'member',          -- 'owner' | 'member'
  PRIMARY KEY (project_id, user_id)
);

CREATE TABLE IF NOT EXISTS issues (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  key         TEXT NOT NULL,
  number      INTEGER NOT NULL,
  title       TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  type        TEXT NOT NULL DEFAULT 'task',
  priority    TEXT NOT NULL DEFAULT 'medium',
  status      TEXT NOT NULL DEFAULT 'todo',
  category    TEXT NOT NULL DEFAULT 'general',   -- 'vapt' | 'compliance' | 'general'
  assignee_id TEXT REFERENCES users(id),
  reporter_id TEXT REFERENCES users(id),
  order_index INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS comments (
  id         TEXT PRIMARY KEY,
  issue_id   TEXT NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  author_id  TEXT NOT NULL REFERENCES users(id),
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Security/audit trail (OWASP A09, MITRE T1098/T1078).
CREATE TABLE IF NOT EXISTS audit_log (
  id          TEXT PRIMARY KEY,
  created_at  TEXT NOT NULL,
  actor_id    TEXT,
  actor_email TEXT,
  action      TEXT NOT NULL,
  target_type TEXT,
  target_id   TEXT,
  ip          TEXT,
  plane       TEXT,
  detail      TEXT
);

-- VAPT findings (vulnerability assessment & penetration testing tracker).
CREATE TABLE IF NOT EXISTS vapt_findings (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  severity    TEXT NOT NULL DEFAULT 'medium',   -- critical|high|medium|low|info
  status      TEXT NOT NULL DEFAULT 'to_do',    -- to_do|in_progress|done
  reporter_id TEXT REFERENCES users(id),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- Compliance controls tracker.
CREATE TABLE IF NOT EXISTS compliance_items (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  framework   TEXT NOT NULL DEFAULT 'General',  -- e.g. ISO 27001, SOC 2, PCI DSS
  control     TEXT NOT NULL DEFAULT '',
  title       TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'to_do',    -- to_do|in_progress|done
  reporter_id TEXT REFERENCES users(id),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_issues_project ON issues(project_id);
CREATE INDEX IF NOT EXISTS idx_comments_issue ON comments(issue_id);
CREATE INDEX IF NOT EXISTS idx_members_user   ON project_members(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_created  ON audit_log(created_at);
CREATE INDEX IF NOT EXISTS idx_vapt_project   ON vapt_findings(project_id);
CREATE INDEX IF NOT EXISTS idx_comp_project    ON compliance_items(project_id);
`);

// --- Lightweight migrations for databases created before these columns existed ---
function columns(table) {
  return db.prepare(`SELECT name FROM pragma_table_info(?)`).all(table).map((r) => r.name);
}
function addColumnIfMissing(table, name, ddl) {
  if (!columns(table).includes(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
}
addColumnIfMissing('users', 'role', `role TEXT NOT NULL DEFAULT 'user'`);
addColumnIfMissing('users', 'status', `status TEXT NOT NULL DEFAULT 'active'`);
addColumnIfMissing('users', 'failed_attempts', `failed_attempts INTEGER NOT NULL DEFAULT 0`);
addColumnIfMissing('users', 'locked_until', `locked_until TEXT`);
addColumnIfMissing('users', 'last_login_at', `last_login_at TEXT`);
addColumnIfMissing('issues', 'category', `category TEXT NOT NULL DEFAULT 'general'`);

module.exports = db;

// Seed Kanbo with a superadmin + demo users and a sample project.
// Run: npm run seed  (idempotent-ish: skips if the demo project already exists)
const repo = require('./repo');
const auth = require('./auth');

// Passwords satisfy the policy (>= 10 chars, letters + numbers).
const SUPERADMIN = { email: 'admin@kanbo.local', name: 'Super Admin', password: 'adminpass123', role: 'superadmin' };
const DEMO = { email: 'demo@kanbo.local', name: 'Demo User', password: 'demopass123', role: 'user' };
const TEAM = [
  { email: 'riya@kanbo.local', name: 'Riya Sharma', password: 'memberpass123', role: 'user' },
  { email: 'arjun@kanbo.local', name: 'Arjun Mehta', password: 'memberpass123', role: 'user' },
  { email: 'meera@kanbo.local', name: 'Meera Nair', password: 'memberpass123', role: 'user' },
];

function ensureUser(u) {
  return repo.getUserByEmail(u.email) ||
    repo.createUser({ email: u.email, name: u.name, passwordHash: auth.hashPassword(u.password), role: u.role });
}

ensureUser(SUPERADMIN);
const demo = ensureUser(DEMO);
const team = TEAM.map(ensureUser);

if (repo.listProjectsForUser(demo.id).length > 0) {
  console.log('Demo account already has projects — nothing to seed.');
} else {
  const project = repo.createProject({
    name: 'Kanbo Demo', key: 'KAN',
    description: 'Sample workspace. Invite teammates by email, or delete and start fresh.',
    ownerId: demo.id,
  });
  for (const t of team) repo.addMember(project.id, t.id, 'member');
  const byName = Object.fromEntries([demo, ...team].map((u) => [u.name.split(' ')[0], u.id]));
  const seed = [
    { title: 'Set up local dev environment', type: 'task', priority: 'high', status: 'done', assignee: 'Riya' },
    { title: 'Design the board UI', type: 'story', priority: 'medium', status: 'done', assignee: 'Arjun' },
    { title: 'Cards do not reorder after drop', type: 'bug', priority: 'urgent', status: 'in_progress', assignee: 'Riya' },
    { title: 'Add issue search and filters', type: 'story', priority: 'medium', status: 'in_progress', assignee: 'Meera' },
    { title: 'Write user documentation', type: 'task', priority: 'low', status: 'in_review', assignee: 'Arjun' },
    { title: 'Support custom board columns', type: 'epic', priority: 'high', status: 'todo', assignee: null },
    { title: 'Export issues to CSV', type: 'task', priority: 'low', status: 'todo', assignee: 'Meera' },
    { title: 'Dark mode', type: 'story', priority: 'medium', status: 'todo', assignee: null },
  ];
  for (const si of seed) {
    repo.createIssue(project.id, {
      title: si.title, type: si.type, priority: si.priority, status: si.status,
      assigneeId: si.assignee ? byName[si.assignee] : null,
    }, demo.id);
  }
  console.log(`Seeded workspace "${project.name}" with ${seed.length} issues and ${team.length + 1} members.`);
}

console.log('');
console.log('  Superadmin console (port 4100):  ' + SUPERADMIN.email + '  /  ' + SUPERADMIN.password);
console.log('  User app (port 4000):            ' + DEMO.email + '  /  ' + DEMO.password);
console.log('');
console.log('Start the app with: npm start');

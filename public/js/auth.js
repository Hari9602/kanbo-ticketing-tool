// Auth screen: login / register, rendered into #auth. Calls onAuthed(user) on success.
import { api } from '/js/api.js';
import { el } from '/js/ui.js';

export function renderAuth(onAuthed) {
  const root = document.getElementById('auth');
  root.replaceChildren(buildScreen('login', onAuthed));
}

function buildScreen(mode, onAuthed) {
  const errorBox = el('div', { class: 'auth-error hidden' });

  const nameField = el('div', { class: 'field' }, [
    el('label', { text: 'Full name' }),
    el('input', { class: 'input', id: 'af-name', placeholder: 'Jordan Lee', autocomplete: 'name' }),
  ]);
  const emailInput = el('input', { class: 'input', id: 'af-email', type: 'email', placeholder: 'you@company.com', autocomplete: 'email' });
  const passInput = el('input', { class: 'input', id: 'af-pass', type: 'password', placeholder: '••••••••', autocomplete: mode === 'login' ? 'current-password' : 'new-password' });

  const submit = el('button', { class: 'btn btn-primary btn-block', type: 'submit', text: mode === 'login' ? 'Sign in' : 'Create account' });

  const form = el('form', { class: 'auth-form' }, [
    errorBox,
    mode === 'register' ? nameField : null,
    el('div', { class: 'field' }, [el('label', { text: 'Email' }), emailInput]),
    el('div', { class: 'field' }, [el('label', { text: 'Password' }), passInput]),
    submit,
  ]);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorBox.classList.add('hidden');
    submit.disabled = true;
    submit.textContent = mode === 'login' ? 'Signing in…' : 'Creating…';
    try {
      const payload = mode === 'login'
        ? { email: emailInput.value.trim(), password: passInput.value }
        : { name: document.getElementById('af-name').value.trim(), email: emailInput.value.trim(), password: passInput.value };
      const res = await api(`/auth/${mode}`, { method: 'POST', body: payload });
      onAuthed(res.user);
    } catch (err) {
      errorBox.textContent = err.message;
      errorBox.classList.remove('hidden');
      submit.disabled = false;
      submit.textContent = mode === 'login' ? 'Sign in' : 'Create account';
    }
  });

  const switcher = el('div', { class: 'auth-switch' }, [
    mode === 'login' ? "New to Kanbo? " : 'Already have an account? ',
    el('button', {
      type: 'button',
      text: mode === 'login' ? 'Create an account' : 'Sign in',
      onClick: () => document.getElementById('auth').replaceChildren(buildScreen(mode === 'login' ? 'register' : 'login', onAuthed)),
    }),
  ]);

  const demo = mode === 'login'
    ? el('div', { class: 'auth-demo' }, [
        'Demo login — ', el('b', { text: 'demo@kanbo.local' }), ' / ', el('b', { text: 'demopass123' }),
      ])
    : null;

  const card = el('div', { class: 'auth-card' }, [
    el('div', { class: 'brand-mobile' }, [el('span', { class: 'brand-mark', text: 'K' }), 'Kanbo']),
    el('h1', { text: mode === 'login' ? 'Welcome back' : 'Create your account' }),
    el('p', { class: 'sub', text: mode === 'login' ? 'Sign in to your workspace.' : 'Start tracking work in minutes.' }),
    form,
    demo,
    switcher,
  ]);

  const features = ['Kanban boards with drag-and-drop', 'Projects, members, and roles', 'Your data stays on your server'];
  const aside = el('div', { class: 'auth-aside' }, [
    el('div', { class: 'aa-top' }, [el('span', { class: 'brand-mark', text: 'K' }), el('span', { style: 'font-weight:700;font-size:18px', text: 'Kanbo' })]),
    el('div', {}, [
      el('h2', { text: 'Track work without the overhead.' }),
      el('p', { text: 'A fast, self-hosted tracker for teams. Boards, issues, and comments — all on your own machine.' }),
      el('ul', { class: 'aa-list' }, features.map((t) =>
        el('li', {}, [el('span', { class: 'aa-check', text: '✓' }), t])
      )),
    ]),
    el('div', { class: 'aa-foot', text: 'Open source · MIT licensed · Self-hosted' }),
  ]);

  return el('div', { style: 'display:contents' }, [aside, el('div', { class: 'auth-main' }, [card])]);
}

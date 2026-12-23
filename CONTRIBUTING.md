# Contributing to Kanbo

Thanks for your interest. Kanbo is small on purpose — keep changes simple.

## Setup

```bash
npm install
npm run seed
npm run dev   # auto-restarts on file changes
```

## Guidelines

- No build step and minimal dependencies. Keep it that way unless there's a
  strong reason.
- Backend logic goes in `store.js` (data) and `server.js` (routes).
- Frontend is plain JS in `public/app.js`. No framework.
- Keep functions small and readable.
- Clean-room rule: do not copy code, assets, names, or copy from any
  proprietary tracker. Original implementations only.

## Pull requests

1. Fork and branch from `main`.
2. Describe what changed and why.
3. Test manually: create a project, add issues, drag between columns, comment.

## Reporting bugs

Open an issue with steps to reproduce, what you expected, and what happened.

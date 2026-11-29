# Adorable Menagerie

A storefront and administration platform for a fictional crocheting and knitting studio, built in the open as an engineering portfolio. All content is synthetic; nothing can be bought.

## Current state

Repository foundation (phase 0): an Nx monorepo with a placeholder Next.js storefront. CI (GitHub Actions) and a pre-commit hook are in place. The placeholder page is deployed on Vercel: https://adorable-menagerie.vercel.app.

## Requirements

- Node.js 24 (see `.nvmrc`), npm 11

## Commands

Verified locally and by the GitHub Actions workflow.

| Task | Command |
|---|---|
| Install | `npm ci` |
| Run the storefront (http://localhost:3000) | `npx nx dev storefront` |
| Lint (fails on any warning) | `npx nx run-many -t lint -- --max-warnings=0` |
| Type check | `npx nx run-many -t typecheck` |
| Unit tests with coverage (fails below 80% of `apps/storefront/src`) | `npx nx run-many -t test -- --coverage` |
| Build | `npx nx run-many -t build` |
| End-to-end tests | `npx playwright install --with-deps` once, then `npx nx e2e storefront-e2e` |
| Format check | `npx nx format:check --all` |

## Pre-commit hook

`npm ci` installs a hook (`.githooks/pre-commit`) that checks formatting and fails on lint warnings in the changed projects. CI fails on lint warnings too, across all projects.

## License

All rights reserved (`UNLICENSED`).

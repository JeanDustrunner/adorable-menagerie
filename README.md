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

## Pre-push hook

`npm ci` also installs `.githooks/pre-push`. It refuses a push unless a recorded review covers the exact changes of every pushed branch or tag, measured against `origin/main`. The fingerprint is the `git patch-id` of the whole branch diff: an amend, a fix-up or a new commit needs a new review; a rebase onto a newer `main` that leaves the diff unchanged keeps the existing one.

After the review is clean, stage exactly what was reviewed and record it before committing:

```sh
node tools/review-gate/src/bin.mts record --reviewer code-reviewer \
  [--reviewer security-reviewer] --open-critical 0 --open-high 0
```

Changes to hooks, CI, dependencies, build or check configuration and the gate itself also need `security-reviewer` (the path list is in `tools/review-gate/src/policy.mts`). Records live in `.git/review-markers/` and are never committed. `node tools/review-gate/src/bin.mts check --commit <sha>` shows whether a commit is covered.

The hook exits 1 when a review is missing or stale, and 2 when it cannot decide: no `origin/main` (run `git fetch origin`), no `node` on `PATH`, unexpected input, or uncommitted changes under `.githooks/` or `tools/review-gate/` (the hook runs the gate from the working tree, so the gate that runs is exactly the committed one). A crash, for example a Node too old to run `.mts` files, also exits non-zero. In every case the push is refused.

Limits:

- Git runs the hook from the checked-out commit. A branch created before the hook existed has none, so its pushes go unchecked; rebase it onto `main` first. `record` warns when `core.hooksPath` is not `.githooks`.
- Pushes that bypass `git push` hooks (the GitHub web UI or API, tools that ignore `core.hooksPath`) are not checked. On GitHub, `main` refuses force-pushes and deletion and requires CI.
- A committed change to the gate on the pushed branch is judged by that changed gate until it reaches `main` (review on the pull request is then the only check), so review gate changes before committing them.
- The hook is a local guard, not a security boundary. Deliberate tricks such as restoring a file's timestamp after an edit or a `clean` filter can hide a gate edit from `git status`. Never bypass it with `--no-verify` or by changing `core.hooksPath`, and never pipe, truncate or redirect the output of `git commit` or `git push`.

## License

All rights reserved (`UNLICENSED`).

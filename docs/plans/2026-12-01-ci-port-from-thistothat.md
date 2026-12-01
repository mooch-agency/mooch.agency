# CI checks ported from thistothat: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the gaps in mooch.agency's CI that thistothat's CI covers: tests for the four untested API endpoints and the middleware, ESLint, a type check of the server JS, and browser smoke tests for the tool pages, while keeping CI fast.

**Architecture:** Unit tests follow the repo's existing pattern (`scripts/*.test.mjs`, `node:test`, collaborators faked through `module.exports.deps` as `api/deslop.js` and `api/copy-count.js` already do). ESLint and `tsc --checkJs` run as steps in the `fast` job. Browser smoke tests are a new `smoke` job that gates itself on what the pull request changed, as `a11y-perf` does, and joins `ci-required`.

**Tech Stack:** Node 22, `node:test`, ESLint 9 flat config with `@eslint/js` and `globals`, TypeScript (`checkJs`, no emit), `@playwright/test` with the runner's preinstalled Chrome, `serve@14`.

**Spec (controller, 1 Dec 2026, from the owner's request "do it all both ways"):**

| Check | Why | Confidence |
|---|---|---|
| Tests for `api/rewrite.js`, `api/say-less.js`, `api/copy-count.js`, `api/creditcards-stats.js` (none today), with the model and every upstream faked | `rewrite` and `say-less` spend on model calls; tests prove bad input, a wrong origin, the kill switch and the rate limit are refused before any spend | High |
| Test for `middleware.js` | Untested, and it sits in front of every page | High |
| ESLint on `api/`, `middleware.js`, root `*.js`, `scripts/`, `audit/` | Catches undefined names and unhandled promises in untyped JS | High |
| Browser smoke tests for the tool pages, desktop only, changed pages only | Catches broken page scripts the HTML and axe checks miss | Medium |
| Type check of `api/` and `middleware.js` | Real bugs, but untyped code will throw many errors first | Medium |

Skipped on purpose: screenshot comparisons (pages change on purpose), a database job (no database), three viewports (overkill for a marketing site). The repo is public, so minutes are free; speed is the constraint (the owner likes that CI finishes in about 2 minutes).

Page to endpoint map (from the pages' own fetch calls): `say-less.html` uses `/api/say-less` and `/api/feedback`; `paulgraham.html` uses `/api/rewrite`; `creditcards.html` uses `/api/creditcards-stats`; `axbeat.html` uses `/api/axbeat-lead`; `index.html` uses `/api/audit`; `state.js` uses `/api/copy-count`.

## Global Constraints

- Work only in `~/Local Documents/Coding/mooch.agency-ci-port` on branch `moochbot/ci-port` (from `origin/master` ef20134). Never touch the other mooch.agency worktrees; other sessions own them.
- `ci-required` is the one required check in branch protection: every new job goes into its `needs` and its result check.
- Keep `fast` sub-minute where it is today; new steps there must each stay under about 30 seconds on the runner. The whole workflow's wall time target: under 4 minutes.
- Endpoint behaviour does not change. A seam for tests is `module.exports.deps` (production never touches it), exactly as `api/deslop.js` does. If a lint or type finding is a real bug, fix it in its own commit with a test; if it is noise, change the config with a comment saying why, never a blanket disable.
- Tests make no network calls and no model calls; any unfaked `fetch` in a test throws.
- `pnpm audit --audit-level=high` must stay green with the new dev dependencies.
- No em dashes. Comments explain why. pnpm only. TDD. Commit per task, whole files by explicit path, `git diff <file>` first, never `add -A`, stash, reset, rebase or force push. Trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` once.
- 8 GB machine: `ps` before any suite or browser run; another agent runs thistothat's heavy vitest and Playwright suites in `~/Local Documents/Coding/from-this-to-that-phase-2`, so wait for theirs to clear. Never pkill. Never print a key or an env file.
- The pre-commit hook rebuilds `md/` when a page changes; this work should not change pages. If it must, let the hook run.

## Review Focus

1. A request refused for bad input must not use up the caller's rate limit (the guard's two-phase limiter): pin it for each of the four endpoints (Task 1 tests: a 400 followed by a valid request is not 429).
2. An upstream outage (model error, Notion 500, OpenSea timeout) must give the endpoint's own error reply, not a crash or a hang (Task 1 tests per endpoint).
3. `Accept: text/html, text/markdown;q=0.1`, a trailing slash, `/index` and an unknown slug with Markdown asked (Task 2 tests pin what the middleware does today; if a case looks wrong, report it, do not change behaviour in this pull request).
4. A smoke test that passes because the page never called the API (Task 5: each happy-path test asserts its faked route was hit).
5. The `smoke` job on a pull request that changes no page and no root script: it must skip its browser work and still count as passed in `ci-required` (Task 5 Step 3: run the decide step's shell locally against a docs-only and a page-changing file list and show both outputs; this pull request itself changes `package.json`, so its own run takes the "run" path).

---

### Task 1: Tests for the four untested endpoints

**Files:**
- Test: `scripts/api-rewrite.test.mjs`, `scripts/api-say-less.test.mjs`, `scripts/api-copy-count.test.mjs`, `scripts/api-creditcards-stats.test.mjs`
- Modify (only if no seam exists): `api/rewrite.js`, `api/say-less.js`, `api/creditcards-stats.js` to export `module.exports.deps` holding their upstream calls (model client or fetch wrapper)

**Interfaces:**
- Consumes: `fakeReq`/`fakeRes` shape from `scripts/api-deslop.test.mjs` (copy the pattern; a shared helper file only if three or more tests would duplicate it).

- [ ] **Step 1:** For each endpoint, write tests for: wrong method (its own status), wrong origin or referer where the guard checks one, kill switch env set, invalid body (400) with the upstream fake asserting it was never called, rate limit reached (429) after the endpoint's own cap with fresh IPs elsewhere, a 400 not consuming quota, an upstream failure giving the endpoint's error reply, and one happy path with the upstream faked (for streaming endpoints, assert the streamed chunks reach the response).
- [ ] **Step 2:** Run `node --test scripts/api-*.test.mjs`. Expected: new tests FAIL only where a seam is missing.
- [ ] **Step 3:** Add the minimal `deps` seam where missing, with a comment pointing at deslop's rationale.
- [ ] **Step 4:** Run `pnpm test`. Expected: all pass. Kill one mutant per endpoint (remove the input check, or call the upstream before validating) and see a test fail.
- [ ] **Step 5:** Commit.

### Task 2: Middleware test

**Files:**
- Test: `scripts/middleware.test.mjs`

- [ ] **Step 1:** Tests on the exported `middleware(request)` with real `Request` objects: Markdown asked for a known slug rewrites to `/md/<slug>.md` with `content-type: text/markdown; charset=utf-8` and `vary: Accept`; `/` maps to `md/index.md`; Markdown asked for an unknown slug and a normal browser request both fall through with `vary: Accept`; the `config.matcher` patterns exclude `/api/`, `/md/`, `/.well-known/` and paths with a dot. Read `@vercel/functions`' `rewrite` and `next` return shape to assert on (the rewrite target travels in a response header; find which).
- [ ] **Step 2:** Run it; it should pass against today's code (this is a characterization test). Kill a mutant (drop the `PAGES.has` check) and see a failure.
- [ ] **Step 3:** Commit.

### Task 3: ESLint

**Files:**
- Create: `eslint.config.mjs`
- Modify: `package.json` (devDependencies `eslint`, `@eslint/js`, `globals`; script `"lint": "eslint ."`), `.github/workflows/ci.yml` (a `Lint` step in `fast` after install), files with real findings

- [ ] **Step 1:** Flat config: `@eslint/js` recommended; CommonJS + Node globals for `api/**/*.js`; ESM + Node for `middleware.js`, `scripts/**/*.mjs`, `audit/**/*.mjs`; browser globals for the root `*.js` page scripts; ignore `node_modules`, `audit/node_modules`, `.scratch`, `md/`, `mooch-cards/`, `pg-rewriter/` (no JS to lint there; check), `axbeat-logos/`, generated files.
- [ ] **Step 2:** Run `pnpm lint`. Triage every finding: real bug (fix in its own commit with a test where the behaviour matters), dead code (remove), or rule noise (config change with a why comment).
- [ ] **Step 3:** Run `pnpm lint` and `pnpm test`. Expected: exit 0, all pass. Commit the config and the CI step separately from the fixes.

### Task 4: Type check the server JS

**Files:**
- Create: `tsconfig.json` (root; `allowJs`, `checkJs`, `noEmit`, `strict: false`, `module`/`moduleResolution` `nodenext`, `target` `es2022`, `types: ["node"]`, `include: ["api/**/*.js", "middleware.js"]`)
- Modify: `package.json` (devDependencies `typescript`, `@types/node`; script `"typecheck": "tsc -p tsconfig.json"`), `.github/workflows/ci.yml` (a `Type check` step in `fast`), files with real findings

- [ ] **Step 1:** Run `pnpm typecheck` and triage as in Task 3: real bug, JSDoc type where inference fails, or a narrow `// @ts-expect-error <reason>`. No `// @ts-nocheck`.
- [ ] **Step 2:** Make sure `mooch-cards/tsconfig.json` is unaffected (the root config must not pick up `mooch-cards/`).
- [ ] **Step 3:** `pnpm typecheck`, `pnpm lint`, `pnpm test`. Expected: green. Commit.

### Task 5: Browser smoke tests for the tool pages

**Files:**
- Create: `playwright.config.mjs`, `e2e/tools.spec.mjs`
- Modify: `package.json` (devDependency `@playwright/test`; script `"smoke": "playwright test"`), `.github/workflows/ci.yml` (job `smoke`, added to `ci-required`), `.gitignore` (`test-results/`, `playwright-report/`)

**Interfaces:**
- Config: one project, desktop 1280x800, `channel: 'chrome'` (the runner's preinstalled Chrome locally and in CI: no browser download), `webServer` `pnpm dlx serve@14 -l 3001 .`, `reuseExistingServer: !process.env.CI`, `forbidOnly` and `retries: 1` in CI, `reducedMotion: 'reduce'` (the site's `.reveal` fade starts at opacity 0).

- [ ] **Step 1:** In `e2e/tools.spec.mjs`, a `beforeEach` that aborts every request leaving `localhost` and fulfils `**/api/**` only through per-test routes. For each of say-less, paulgraham (rewrite), creditcards, axbeat (lead form), index (audit form) and the copy counter (`state.js`): one happy-path test (fake the endpoint's real reply shape, read from the endpoint's code; assert the page shows the result text and that the route was hit) and one failure test (429 or 500; assert the page's own error copy shows and the form can be used again).
- [ ] **Step 2:** Run `pnpm smoke` locally (`ps` first). Expected: pass. Break one page script on purpose and see its test fail; revert.
- [ ] **Step 3:** Job `smoke` in `ci.yml`: checkout with `fetch-depth: 0`; decide in-job with the same diff approach as `a11y-perf` (env-passed base ref, `--diff-filter=d`): run when any root `*.html` the spec covers, any root `*.js` or `*.css`, `e2e/**`, `playwright.config.mjs` or `package.json` changed; otherwise skip the remaining steps (green). Install, then `pnpm smoke`. Upload the report on failure (7 days). Add `smoke` to `ci-required`'s `needs`, env and loop.
- [ ] **Step 4:** `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm smoke`, `pnpm audit --audit-level=high`. Expected: green. Commit.

### Task 6: Review, push, pull request

- [ ] **Step 1:** Controller runs `/code-review` on `origin/master..moochbot/ci-port`; fix what survives, commit.
- [ ] **Step 2:** Controller pushes `moochbot/ci-port`, opens the pull request into `master`, and watches CI: every job green, `smoke` ran (this pull request changes `package.json`), wall time recorded.

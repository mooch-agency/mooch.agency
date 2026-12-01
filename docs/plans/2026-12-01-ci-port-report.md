# CI port from thistothat: implementer's report

Branch `moochbot/ci-port`, from `origin/master` ef20134. Sixteen commits, then a merge of master (e13a1c0) and the commit that adds this report; not pushed.

| Commit | What |
|---|---|
| 6000841 | Task 1: tests for say-less, copy-count, creditcards-stats; `deps.fetch` seams; shared fakes; the plan file |
| a7208c4 | **Bug fix:** /api/rewrite threw on every request (with its tests) |
| 2f93cdb | **Bug fix:** copy-count accepted inherited names as slugs (with a test) |
| 55dde49 | Task 2: middleware characterization tests |
| 44f5644 | Task 3: lint findings fixed (dead code, needless escapes, error cause) |
| b0c9482 | Task 3: ESLint config, `pnpm lint`, CI step |
| 208da95 | cross-spawn override so `pnpm audit --audit-level=high` passes (red on master today); superseded by 53bf618 |
| e553305 | Task 4: `tsconfig.json`, `pnpm typecheck`, JSDoc for inference gaps, CI step |
| f2d49ba | Task 5: Playwright smoke tests, config, `smoke` job in `ci-required` |
| 53bf618 | Controller's call: drop 208da95's override, ignore GHSA-ghv9-86vm-4v8m until 2026-12-12 |
| c1165c7 | Review: **bug fix**, a null body or a non-string `text`/`slug` gave a 500 (rewrite, copy-count, feedback via the shared reader) |
| 310b60f | Review: **bug fix**, a blank OpenSea USD price gave a cached $0 floor |
| 097fc58 | Review: the middleware honours q-values (the FLAGGED test, flipped) |
| 4b8b296 | Review: endpoint replies shared by the unit tests and the smoke tests; spec header corrected |
| a5523b1 | Review: every `fast` check reports after a failure; the smoke gate runs on a failed diff and on api/ changes |
| 8f74266 | Review: pnpm `minimumReleaseAge` 14 days; six transitive ESLint deps pinned back under it |
| e13a1c0 | Merge of master after the hotfix (#146, squash e0f7b4c); the merged tree is identical to 8f74266's |

## Final checks on 8f74266

All exit 0, each started only after `ps` showed no other suite running. Times are local wall-clock on the 8 GB MacBook Air.

| Command | Result | Time |
|---|---|---|
| `pnpm install --frozen-lockfile` | ok | |
| `pnpm lint` | 0 problems | 1.4s |
| `pnpm typecheck` | 0 errors | 2.1s |
| `pnpm test` | 147 tests pass (93 before this branch) | 3.4s |
| `pnpm smoke` | 13 pass | 9.0s |
| `pnpm run ci:check` | pass | 1.0s |
| `pnpm run ci:validate-html` | pass | 0.9s |
| `pnpm audit --audit-level=high` | exit 0 | 1.2s |
| `cd audit && pnpm install --frozen-lockfile && pnpm test` | 112 pass | |

Re-run on e13a1c0 (the master merge, same tree as 8f74266): frozen install, lint, typecheck, test (147 pass), smoke (13 pass) and `pnpm audit --audit-level=high` all exit 0.

Also run: the pinned gitleaks 8.30.1 `dir` scan CI uses (no leaks) and actionlint on `ci.yml`. actionlint's one remaining note (SC2086) is on the existing Lighthouse step's deliberate `$urlflags` word splitting, which is unchanged from master. Earlier, at f2d49ba: `--repeat-each=5` on the smoke suite (65 of 65 pass).

New `fast` steps add about 3 seconds locally (lint 1s, type check 2s), well under the 30 seconds per step budget. `smoke` runs in parallel with `fast`, so it adds no wall time unless it is the slowest job; expect checkout, install and about 10 seconds of browser tests.

## Real bugs found

1. **/api/rewrite has answered 500 to every request since d4ca231 (8 Nov 2026).** Inside the handler, `const guard = clientAbort(res)` shadowed the imported `guard`, so the handler's first line read the local in its temporal dead zone and threw a ReferenceError. Confirmed live: POST `https://mooch.agency/api/rewrite` with `{"text":""}` returns 500 where a working endpoint returns 400 (empty input, so no model spend). The Paul Graham tool is down in production until this merges and deploys. Fixed by renaming the local to `abort` (a7208c4). Every new rewrite test failed before the rename. ESLint (unused import, and now `no-use-before-define`) and the type check (TS2448) both catch this class now. Messaged to team-lead at the time.
2. **copy-count's slug allowlist matched inherited names.** `PAGES[slug]` on a plain object accepted `constructor`, `__proto__` and `toString`, skipped the 404, used a slot of the caller's quota and sent Notion a GET for a junk page id (Notion refused, so a 502; no count changed). Fixed with `Object.hasOwn` (2f93cdb), test included.
3. **Not a code bug, but master's `security` job is red as of today.** GHSA-ghv9-86vm-4v8m (critical, published 1 Dec 2026, cross-spawn below 7.1.0, Windows-only) hits the cross-spawn 7.0.6 that @vercel/functions pulls in. 208da95 overrode it to 7.1.2; the controller chose the ignore instead, since every fixed release dates from 28 Nov or later and the bug needs Windows. 53bf618 drops the override and adds GHSA-ghv9-86vm-4v8m to `ignoreGhsas`. package.json can't hold a comment, so, as with GHSA-mrhx-c7xc-m3w5 (b71193f), the reason and the removal date live in the commit message: remove by 2026-12-12, then add the override `"cross-spawn@^7": "^7.1.0"`.

4. **(review) A null JSON body or a non-string field crashed three endpoints with a 500.** The shared `readBody` (and copy-count's own copy) returned whatever the JSON parsed to, so `null` reached `const { text } = null` in rewrite and `.slug` of null in copy-count; rewrite also called `.trim()` on `{"text":5}`. copy-count's `String()` coercion turned `{"slug":["deslop"]}` into `"deslop"` and counted it. Now `readBody` always returns a plain object, rewrite requires a string and answers its own 400, copy-count requires a string and answers its own 404 "Unknown page." (not 400: a slug it doesn't count already gets that 404, and a second status for the same case helps no caller). feedback, which shares the reader, now answers its own 400 "Unknown event." to a null body instead of 502 "Feedback write failed.". c1165c7, tests failed before.
5. **(review) A blank OpenSea USD price gave a $0 floor cached for 30 minutes.** `Number(null)`, `Number("")` and `Number("0")` are 0 and passed `isFinite`. Only a positive price counts now; anything else is `floorUsd: null`, which the page treats as "keep the baked number". 310b60f, test failed before.
6. **(review) The middleware ignored q-values** (reported as FLAGGED in round one). 097fc58: Markdown only when `text/markdown` is named with q above 0 and at least text/html's q (from text/html, then text/*, then */*); a tie goes to Markdown, so plain `Accept: text/markdown` and Cloudflare's scan still get it; a malformed q drops that range. CLAUDE.md and markdown-pages.mjs's notes updated.
7. **(review) The smoke gate could fail a PR instead of running.** Under `bash -e`, a failing `git diff` (no merge base after the depth-1 base fetch) failed the step. Now it falls back to running; dry run below.

## Found and reported, not changed

- **AXBeat shows the wrong message for a server-rejected email.** `axbeat.html` computes `why = out.reason || out.error`, so a 400 `{ error: "email", reason: "mx" }` (or `blocklist`, `syntax`) makes `why` the reason, never `"email"`, and the visitor gets "That didn't send on our end." plus a mailto fallback instead of "That address didn't check out. Try another." The homepage band maps reasons correctly. A one-line page fix (test `out.error === "email"`); left alone because this work was not to change pages. The smoke tests cover AXBeat's success, store failure and 429 paths, not this one.
- `/index` with Markdown asked falls through (only `""` maps to `md/index.md`); `/axbeat/` and `//axbeat//` find the page. Both pinned as today's behaviour; neither looks wrong.

## Task notes

### Task 1: endpoint tests

- `scripts/api-rewrite.test.mjs` (11), `api-say-less.test.mjs` (9), `api-copy-count.test.mjs` (11), `api-creditcards-stats.test.mjs` (9). Each covers wrong method, origin policy, kill switch (sent with a foreign origin and an empty body, to show it answers first), bad input refused before any upstream call, the per-IP cap, refused input not using quota (review focus 1), upstream outages giving the endpoint's own reply (review focus 2), and a happy path. Streaming tests feed a real SSE body through the real `_stream.js` pump and assert the exact chunks written.
- Seams: `module.exports.deps = { fetch: (url, init) => fetch(url, init) }` in rewrite, say-less and creditcards-stats, passed to `pumpSSE` as `fetchImpl` or used by `opensea()`. The wrapper looks up the global per call, as before. copy-count already had `deps.notion`.
- `scripts/api-fakes.mjs` holds the shared fakes (four suites use them; the older deslop and guard suites keep their inline copies). Its `forbidNetwork()` replaces the global fetch with one that records and throws, and fails the test in `afterEach`: a thrown fetch alone would be swallowed by the pump as "unreachable" and pass. Verified with a scratch test that swallows the error.
- Mutants killed: say-less without the 1,200-character check, say-less committing quota before validation, creditcards-stats without the payload check, copy-count committing quota before the slug check, rewrite without the whitespace check, rewrite without the abort signal (bounded with a 2s test timeout so it fails fast).

### Task 2: middleware

10 tests on real `Request` objects (9 in round one; the FLAGGED test became two when 097fc58 changed the q-value rule). The rewrite target travels in `x-middleware-rewrite`; a pass-through carries `x-middleware-next: 1`. The matcher is tested by compiling each pattern as a RegExp (no named parameters, so the string is the same expression). Dropping the `PAGES.has` check fails 2 tests. Node prints a `MODULE_TYPELESS_PACKAGE_JSON` warning when the test imports `middleware.js` (ESM syntax in a package without `"type"`); harmless, and adding `"type": "module"` would break every CommonJS endpoint, so it stays.

### Task 3: ESLint

ESLint 10.15.0, not 9 as the plan said: 10 is the current major and 9 is in maintenance. Exact pins, each at least two weeks old (`eslint` 10.16.0 was 4 days old, so 10.15.0). 26 findings on first run:

- 13 `no-empty`, all empty `catch {}` blocks: noise, `allowEmptyCatch: true` with a why comment.
- 5 `no-undef` for `document`/`window` in the audit runner's `page.evaluate()` callbacks: noise, those two files get the two globals.
- 4 `no-unused-vars`, all dead code, removed: `SITE_ORIGIN` and `pageKeys` in check-site.mjs, a never-called `degraded()` test helper, a no-op format replace in noise-floor.mjs.
- 2 `no-useless-escape` in regex character classes: fixed, with a brute-force check over 12,288 characters that old and new accept exactly the same strings.
- 2 `preserve-caught-error` in creditcards-update.mjs: fixed by attaching `cause`; messages unchanged.
- Also turned off: unused catch bindings (`caughtErrors: 'none'`), because the ES5-style page scripts keep `catch (e)` on purpose (11 findings).
- Added: `no-use-before-define` limited to same-scope reads. Zero findings today; it names the rewrite bug directly.

### Task 4: type check

TypeScript 6.0.3, not 7. Tried 7.0.2 first: its native checker rejects the `module.exports = handler; module.exports.deps = deps` export every endpoint uses (18 extra errors), so 7 would mean changing that idiom in nine files. 6 found 20 errors, all inference gaps (JSON typed as unknown, an options bag inferred from its default, an Error carrying a tag, x402's narrow types for env-sourced strings). Fixed with JSDoc types or casts at the point inference fails. No `@ts-nocheck`, no `@ts-expect-error`. One expression changes shape but not behaviour: `extra: "eip712" in asset ? asset.eip712 : undefined`. The root config includes only `api/**/*.js` and `middleware.js` (plus `md/slugs.js`, which the middleware imports); `mooch-cards/tsconfig.json` is untouched and not picked up.

One thing to watch on the preview deploy: there is now a root `tsconfig.json`. Vercel reads it only for TypeScript functions and there are none, so I expect no change, but the preview is the place to confirm the endpoints and middleware still build.

### Task 5: smoke tests

13 tests in `e2e/tools.spec.mjs`, one happy path and one refusal per page (AXBeat has a third for the 429 cooldown, driven with Playwright's clock). Every happy path asserts its route was hit (review focus 4). Off-site requests are aborted and an unanswered `/api/` call fails like a dead network. Two workers locally and in CI.

Proof the tests bite: breaking each page's endpoint wiring (URL or selector) failed 12 of 13 (the creditcards outage test never reads the broken line); breaking each page's failure handling failed all six refusal tests. Pages restored from copies after each run.

#### The `smoke` job's skip rule

Decided before install, from `git diff --name-only origin/$BASE_REF...HEAD` over these paths: the five covered pages and `prompts/*.html`, any root `*.js` or `*.css` (`:(glob)`, so only root files match), `api` and `scripts/api-replies.mjs` (added in review: the smoke tests serve the replies the endpoints' unit tests pin), `e2e`, `playwright.config.mjs`, `package.json`, `pnpm-lock.yaml` and `.github/workflows/ci.yml`. If any matched, it runs; otherwise every later step is skipped and the job is green, which `ci-required` counts as a pass. Deliberate differences from a11y-perf: no `--diff-filter=d` (deleting `state.js` is the change that breaks a page), and it fails closed: no resolvable base branch, or (since review) a `git diff` that fails, means it runs. This PR changes `package.json`, so its own run takes the run path.

Dry run at a5523b1: the decide step's shell, extracted verbatim from `ci.yml`, run with git 2.39 (the runner's git is newer; macOS's 2.23 does not fail on a missing merge base) against a scratch repo with a local origin and an unrelated branch for the no-merge-base case. The last case is the round-one step on the no-merge-base case: it dies with exit 128 and writes no output, which fails the job.

```
git version 2.39.5 (Apple Git-154)
== docs-and-unit-tests-only (base master; PR diff: M docs/plan.md M scripts/api-rewrite.test.mjs M scripts/check.mjs )
   run=false
   exit=0 GITHUB_OUTPUT: run=false
== endpoint-change (base master; PR diff: M api/rewrite.js )
   run=true
   changed: api/rewrite.js
   exit=0 GITHUB_OUTPUT: run=true
== shared-replies-change (base master; PR diff: M scripts/api-replies.mjs )
   run=true
   changed: scripts/api-replies.mjs
   exit=0 GITHUB_OUTPUT: run=true
== page-change (base master; PR diff: M say-less.html )
   run=true
   changed: say-less.html
   exit=0 GITHUB_OUTPUT: run=true
== root-script-deleted (base master; PR diff: D state.js )
   run=true
   changed: state.js
   exit=0 GITHUB_OUTPUT: run=true
== no-merge-base (base unrelated; PR diff: M docs/plan.md )
   git diff against origin/unrelated failed; running
   run=true
   changed: (unknown)
   exit=0 GITHUB_OUTPUT: run=true
== base branch missing (fetch fails)
   base origin/no-such-branch not found; running
   run=true
   changed: (unknown)
   exit=0 GITHUB_OUTPUT: run=true
== no-merge-base, the round-one step (ci.yml before a5523b1)
   fatal: origin/unrelated...HEAD: no merge base
   exit=128 GITHUB_OUTPUT: []
```

(git's "From ... FETCH_HEAD" lines trimmed. The round-one dry run had the same skip/run results for its four cases.)

### Review round

- Shared replies (4b8b296): `scripts/api-replies.mjs` holds what rewrite, say-less, creditcards-stats and copy-count send their pages, with the upstream input that produces it. Each unit test feeds the input and asserts exactly that reply (say-less per arm, since the arms interleave); `e2e/tools.spec.mjs` serves the same replies. Mutating the shared rewrite stream or creditcards floor fails the unit tests. axbeat-lead and audit have no unit tests, so their fakes stay hand-written, and the spec header now says so rather than claiming the shapes are read from the endpoint code.
- `fast` (a5523b1): every step after install has `if: ${{ !cancelled() && steps.install.outcome == 'success' }}`, so a lint or type error no longer hides the HTML, link, site and unit results; a cancelled run or failed install still stops it; the job still fails if any step did. Chosen over reordering, which would only move the blind spot.
- Release-age hold (8f74266): `minimumReleaseAge: 20160` in a new root `pnpm-workspace.yaml` (local pnpm is 10.18.3, CI takes the latest 10.x; both 10.16+). Checked: adding flatted 3.5.0 (30 Nov) fails with ERR_PNPM_NO_MATCHING_VERSION, 3.4.4 resolves, and a frozen install of a lockfile still holding fresh versions passes. Every lockfile entry checked against npm publish times (cutoff 17 Nov): the direct dev deps were all old enough (newest: eslint 10.15.0 and @playwright/test 1.65.1, 13 Nov), six transitive ESLint deps were not and are pinned back (regexpp 4.12.3, config-array 0.23.6, @types/estree 1.0.10, brace-expansion 5.0.13, flatted 3.4.4, minimatch 11.0.9). Swapped in by hand because `pnpm update` also re-resolved the wallet tree's zod peer away from master's; the lockfile diff is those six packages only. All 535 entries now predate the cutoff. The CI `pnpm dlx` tools resolve to old-enough versions too (serve 14.2.8 from 13 Nov, @axe-core/cli 4.12.1, wait-on 7.2.0, @lhci/cli 0.14.0).

Re-run on 53bf618 (only package.json and the lockfile changed; the lockfile diff is the override line and cross-spawn 7.1.2 back to 7.0.6, master's version, no other package): `pnpm install --frozen-lockfile`, `pnpm audit --audit-level=high`, `pnpm lint`, `pnpm typecheck` and `pnpm test` (142 pass) all exit 0. The audit's "2 high (1 ignored)" is two zod 3 findings under the one ignored GHSA-mrhx-c7xc-m3w5, not an unignored high: a scratch copy with no ignores lists exactly uuid (moderate), zod (high, ignored) and cross-spawn (critical, ignored).

## Deviations from the plan, and why

- ESLint 10 and TypeScript 6 instead of "ESLint 9" and an unspecified TypeScript: reasons above.
- The cross-spawn ignore entry: not in the plan, but the audit gate is red on master today and the plan requires it green.
- The smoke gate counts deletions and fails closed, unlike the `--diff-filter=d` the plan copied from a11y-perf.
- The smoke trigger list adds `pnpm-lock.yaml` and `ci.yml` to the plan's list, so a Playwright bump or a change to the job itself runs the job.
- Review item 1: copy-count answers a non-string slug with its existing 404 "Unknown page.", not a new 400 (reason under bug 4).
- Release-age hold: `pnpm-workspace.yaml` spells out `packages: ['.']`, because pnpm 9 (which Vercel may pick for a lockfileVersion 9.0 project) fails without it ("packages field missing or empty", reproduced with 9.15.9; with it, 9.15.9 installs and leaves the lockfile unchanged). And `audit/` gets its own `pnpm-workspace.yaml` with the same hold: without it, `pnpm install` in `audit/` (CI's audit-tests job) walked up to the root file and installed the site's dependencies instead of audit's (reproduced; fixed and rechecked from a fresh copy).

## Left for the controller

- Task 6: review, push, pull request, watching CI. The PR should show `smoke` running (package.json changed).
- Decide whether the AXBeat email-reason fix gets its own pull request (the q-value case is now fixed here).
- On the Vercel preview, confirm the install: there is now a root `pnpm-workspace.yaml`, and I don't know whether Vercel uses pnpm 9 or 10 for this project. Both are tested locally; the build log names the version.
- Hotfix: done. `moochbot/rewrite-hotfix` 7dd6a50 (the `abort` rename, a two-test `scripts/api-rewrite.test.mjs` with this branch's test names, the same cross-spawn ignore) merged to master as squash e0f7b4c (#146, same tree as 7dd6a50). e13a1c0 merges master back in: the one add/add conflict, on `scripts/api-rewrite.test.mjs`, was resolved by keeping this branch's file; `package.json` and `api/rewrite.js` merged cleanly, and `ignoreGhsas` lists the cross-spawn entry once. The merged tree is identical to 8f74266's, as the throwaway-clone simulations predicted.
- The 2026-12-12 cross-spawn removal date sits only in commit messages, so nothing will prompt it.
- Process note: in round one my final verification run started while one of the other agent's processes was still listed (a single process, not a suite). In the review round every run waited for three clear `ps` checks in a row.

# mooch.agency

Static HTML site. No build step, no framework. Each page is a standalone `.html`
served as-is (Vercel, `cleanUrls`). Shared styling lives in 4 root files; anything
page-specific stays inline in that page's `<style>`.

## Design system

Before building any UI, read `tokens.css`, `ui.css` and `styleguide.html`, and
reuse what's there before inventing anything new.

- `tokens.css` colour, type, spacing, motion timing. Never hardcode a colour, size
  or duration in a page. A new value goes here first, even on its first use. This
  is the rule that stops drift.
- `motion.css` entrance motion (`.reveal`, word stagger, `.rise`) plus the
  reduced-motion guards.
- `ui.css` buttons (`.pill`, `.ghost`).
- `motion.js` declarative entrances (`data-stagger`, `data-reveal`), loaded only
  by pages that use those attributes (homepage, axbeat).

Full reference: `docs/design-system.md`. Rendered, living version: `/styleguide`.

### Adding a component
- One-off: keep it inline on the page.
- Reused: on the second or third use, promote it into shared CSS and use the class
  everywhere (rule of three).
- When you promote something to shared CSS, add it to `styleguide.html` in the same
  commit, so the guide stays a mirror of what actually ships. Don't add page-local
  one-offs to the styleguide.

### New page
Copy `case-study-template.html` (or `index.html`). Keep the shared `<link>`s in the
head, in order: `tokens.css`, then `motion.css`, then `ui.css`. Add `motion.js`
before `</body>` only if the page uses `data-reveal` / `data-stagger`. Put only
page-specific layout in the inline `<style>`. Add public pages to `sitemap.xml` and
`llms.txt`.

Every public page ships its own share card, and **creating it is part of
creating the page, never a separate ask**: whoever builds a page (usually
Claude) adds a `card` block to `mooch-cards/og-site.sh` in the same change, with
eyebrow/title/subtitle drawn from the page's own hero copy, runs `pnpm
cards:build`, and points the page's `og:image` / `twitter:image` at the card
(with width, height and alt). Tahi and Natalie never do this by hand.

`pnpm cards:build` renders every card straight to its `og-<slug>.png` in the
repo root and stamps the URLs, so there is no copy step. CI is the safety net,
not the instructions: `check-site` fails a shipped page without a resolving
`og:image`, and `stamp-cards --check` fails a stale or missing stamp, so a page
cannot ship cardless or stale even if this paragraph is ignored. First run
needs the renderer's deps (`cd mooch-cards && pnpm install`); to eyeball a card
before it lands, `./mooch-cards/og-site.sh /tmp/preview`. `og-image.png` is the
brand card and the fallback only.

`mooch-cards/` here is a vendored copy of the renderer from the private
mooch-cards repo, which Natalie also uses for brand assets. The split is by
ownership: **card definitions live only here** (`og-site.sh` is site content and
versions with the pages), **brand assets live only there**. The renderer exists
in both on purpose, which pins the site's cards to a known engine and keeps them
reproducible from this repo alone. To take a rendering improvement, copy the
changed file across deliberately.

Then run `pnpm cards:stamp`. Card URLs carry a `?v=<content-hash>` stamp, because
Telegram, X and LinkedIn cache preview images by URL and never revalidate one they
have already fetched. Reusing a filename for new artwork is how the site ended up
serving a card from months earlier on every platform at once. The stamp makes a
redesigned card a new URL, so this cannot recur, and `pnpm ci:check` fails on a
stale stamp.

Retiring a card: never let its URL start 404ing. Add a redirect in `vercel.json`
so snapshots cached elsewhere resolve to something current, then the file itself
can go (Vercel matches redirects before the filesystem, so the redirect works
either way). Point the destination at a card, not at a bare filename: `cards:stamp`
stamps redirect destinations too, precisely so a retired URL cannot hand a crawler
back the unstamped key it was already caching.

## Paths and subdomains

One rule: **the address follows the code.**

- **Code in this repo gets a path**, `mooch.agency/<slug>`. Case studies,
  prompts, offer pages, and free tools that exist to show what Mooch does
  (Say Less, Write like Paul Graham, Credit Cards).
- **Code with its own repo and Vercel project gets a subdomain**,
  `<slug>.mooch.agency`, or its own domain. Products and playthings with their
  own code, deploys, payments or users (FRWA, samantha, Monitoring the
  Situation), plus infrastructure (`notion-webhook`).

For something new, ask: does it sell Mooch, or does it run as its own thing? If it
sells Mooch, build it here and ship it as a path. If it runs as its own thing, give
it its own repo and its subdomain from day one.

Two things this rules out. Never serve a page from this repo on a subdomain: a
host rewrite makes one app look like two, and splits its analytics. Never copy
another project's pages in here: the copy drifts from the real one. When
something moves, leave a permanent redirect from the old address in
`vercel.json`. Older playthings still on `*.vercel.app` addresses are a known
exception, left as they are.

## Analytics

Vercel Web Analytics is on. Every shipped page loads `analytics.js`, which is a
loader, not the vendor script: it honours a per-device `?notrack=1` opt-out so
our own browsing doesn't pollute numbers this small. Internal pages (styleguide,
templates, portfolio explorations, stagger-tuner) deliberately have no analytics.

Custom events are the point, not pageviews. A new page ships with the clicks
that matter already instrumented, in the same change as the page. Conventions:

- `snake_case` names, scoped by surface where a page owns a flow (`sayless_ask`,
  `sayless_result`). One name per intent: two buttons that mean different things
  never share an event, which is exactly the bug that made `prompt_copy` a mix
  of "took the prompt" and "installed the skill".
- Custom fields go under `data`, flat. Vercel allows strings, numbers, booleans
  and null only, no nesting, 255 characters per name, key and value.
- Guard the call (`try { if (window.va) ... }`), so a blocked script never
  throws into the page.

Reading the numbers: the dashboard, or the query API via the CLI, which needs no
stored token because it uses your `vercel login` session:

```
vercel api "/v1/query/web-analytics/events/aggregate?projectId=<id>&teamId=<id>&since=<ms>&until=<ms>&by=eventName"
```

Note the API has no `hostname` dimension. Until 25 Sep 2026 the Paul Graham
tool was served at `paulgraham.mooch.agency`, so its visits before then report
as `/` and blend into the homepage: split those by event name, not by path.
From that date it reports as `/paulgraham`.

### The copy counter

/say-less shows how many times its install prompt has actually been copied,
next to the copy button (`.copy-count` in `ui.css`). The three prompt pages
(/prompts/deslop, /soundlikeme, /which-artifact) showed one too until 9 Dec
2026, when each prompt moved to a Substack post behind a free sign-up and the
page's copy box became a "Get the prompt" link (event `prompt_get_click`, data
`page` and `from`: `topbar` or `section`). Their Notion counts and the slugs in `api/copy-count.js` are kept
until Tahi decides what the counter becomes. The number is
baked into the HTML by `pnpm counts:build`, which reads it from Notion: the
same Count property `api/copy-count.js` increments and serves at runtime. It
used to read the `prompt_copy` analytics event, but analytics misses anyone
blocking the script, so the baked number sat low and visibly jumped when the
runtime fetch landed; `scripts/copy-counts.mjs` has the history. The script
needs `NOTION_TOKEN` (the endpoint's own token; `vercel env pull` fetches it).

Build time, not request time, and deliberately: the page ships static with a
sensible number already in it, and the runtime fetch merely confirms or
nudges it instead of overwriting a blank.

The number therefore only moves on deploy, which is fine at these volumes. It is
a floor, not a true total, until the runtime fetch lands. A count of
0 hides itself. `pnpm counts:check` fails if a page's number has drifted from
what Notion now reports; it is **not** in `ci:check`, because the count
legitimately goes stale between deploys and would otherwise fail every PR.
Everything that **is** in `ci:check` must stay deterministic on committed
files: the Credit Cards daily job runs it on master before committing, so a
gate that depends on the network, the environment or the clock silently stops
perk and archive updates the day it wobbles.

## Agent discovery

Four things advertise the site to agents, on top of `llms.txt` and `sitemap.xml`:

- **`Content-Signal` in `robots.txt`** declares how automated systems may use the
  content. All three signals (`ai-train`, `search`, `ai-input`) are `yes` on
  purpose: mooch is found by being read, cited and answered with. It is a
  preference signal, not access control, so it never gates anything.
- **A `Link` header** on every response (set in `vercel.json`) points at
  `llms.txt`, the skills index and the sitemap, so an agent finds them from a
  HEAD request without guessing paths.
- **`/.well-known/agent-skills/index.json`**, the Agent Skills Discovery index
  (Cloudflare RFC v0.2.0), answering "what skills does mooch publish?" from the
  front door rather than only from GitHub.
- **Markdown for agents.** Any page requested with `Accept: text/markdown`
  (q above 0 and at least text/html's q, so `q=0` or a preference for HTML
  gets the page) gets its Markdown copy instead of the HTML (`middleware.js`,
  Vercel Routing Middleware, because Vercel serves an existing file before a
  `vercel.json` rewrite could fire). The copies live in `md/`, generated from each page's
  `<main>` by `scripts/markdown-pages.mjs` and committed, since there is no
  build step. A pre-commit hook (`.githooks/pre-commit`, installed by `pnpm
  install`) rebuilds and stages `md/` whenever a commit touches a page; run
  `pnpm md:build` by hand only if you commit without it. `ci:check` fails on a
  stale copy either way. The two automated bakes (`axbeat-data.mjs`, `creditcards-update.mjs`)
  refresh their own page's copy in the same run. Added 14 Oct 2026: it was the
  one check holding the site at 2/5 on the scan AXBeat publishes.

Since 16 Dec 2026 the site also publishes the rest of what AXBeat scores and
fits a site with no logins: a Search for Agents endpoint
(`/.well-known/search?q=`, `api/search.js`, Markdown results off `md/`,
advertised by `<meta name="agent:endpoint">` on every public page), WebMCP
tools (`webmcp.js`, loaded by every public page), an API catalog
(`/.well-known/api-catalog`), an ARD manifest (`/.well-known/ai-catalog.json`,
built from the skills index by `scripts/ai-catalog.mjs`, `--check`ed in
`ci:check`) and a Personal Agent Protocol file (`/.well-known/poppy.json`).
A new public page needs the meta tag and the `webmcp.js` script like the rest.
The checks we deliberately skip (OAuth, auth.md, A2A card) only apply to a
site with sign-in. MCP server card and DNS-AID need a real MCP server first.

The skills themselves are **vendored** into `.well-known/agent-skills/`, copied
from `mooch-agency/skills`. That is deliberate, and the same ownership split as
`mooch-cards/`. Every index entry carries a SHA-256 `digest` that clients MUST
verify before using the skill; if the `url` pointed at raw.githubusercontent,
any commit in the skills repo would silently invalidate every digest we serve
and nothing here could detect it. Serving our own copies makes the check
self-contained, so it actually runs in CI.

```
pnpm skills:sync ../skills-repo-staging   # re-copy from a skills-repo clone, then rebuild
pnpm skills:build                          # rebuild index.json + archives from what is vendored
```

A skill with its own prompt page can also ship an upload zip
(`UPLOAD_ZIPS` in `scripts/agent-skills.mjs`): `<name>.zip` beside the index,
holding `<name>/SKILL.md`, which is what Claude's Upload a skill wants. The
zip stays served for anyone with the link; /which-artifact's Download card was
removed on 10 Dec 2026. It is built and `--check`ed like the
archives (stored entries, fixed timestamps), and not listed in `index.json`.

A skill that is `SKILL.md` alone ships as `type: "skill-md"`. One with
supporting files ships as a reproducible `.tar.gz` (`type: "archive"`), so its
relative references still resolve; `scripts/agent-skills.mjs` writes the tar by
hand precisely so the bytes, and therefore the digest, never churn between
builds, and gzips at level 0 because compressed deflate output differs between
zlib builds (three Node versions gave three digests for one tar). `pnpm ci:check`
runs `--check` and fails on any drift between a vendored skill and the index
that describes it.

Adding a skill to the public repo is not automatic here: run `skills:sync` and
commit, or the index goes stale and CI says so.

## AXBeat (`/axbeat`)

The public agent-experience board for the top L2s. Two hosts per chain, the
website and the docs, each ranked on how many of Cloudflare's scored
agent-readiness checks it passes, republished unaltered.

The page's comments ship to readers, so keep them short: anything longer than a
few lines goes in `docs/axbeat-notes.md` with a numbered pointer. It is about
40 KB gzipped; CI fails it past a 2.5s LCP on simulated mobile, and each
5 KB adds about 25ms.

`https://mooch.agency/axbeat` is the canonical URL and the only place the board is
served. If a short AXBeat domain is ever bought it becomes a **permanent redirect
here**, never a second copy: two hosts would split the inbound links and hand
search engines a duplicate to pick between. Add it as a `redirects` entry in
`vercel.json`, not as a new page.

The scores are **baked into the page**, not fetched at request time:

```
pnpm axbeat:build ../ax-audit   # re-bake from a local ax-audit clone (pull it first)
pnpm axbeat:check               # verify what is baked; runs in ci:check
```

**Weekly publish loop (added 7 Oct 2026):** ax-audit's `weekly-scan` workflow
(Mondays 06:00 UTC) scans, commits a publishable result there, then runs this bake
and opens or refreshes a PR here on `scan/axbeat-weekly` with a per-host summary of
what changed. **Merging that PR is the publish step**, so a human sees every score
change before it goes live. A held or broken scan opens an issue in ax-audit
instead. The PAT that opens the PR (`MOOCH_AGENCY_PR_TOKEN`) lives in ax-audit's
secrets, so this repo still holds no credential for the private one. A hand bake
(above) is still fine for an off-cycle scan.

`scripts/axbeat-data.mjs` is the only bridge to the private `mooch-agency/ax-audit`
repo, and it runs on a machine that has both, never in CI. It reads that repo's
`results/l2-top22-latest.json`, writes two things into `axbeat.html` in one pass
(the JSON block the interactive board reads, and the static no-JavaScript board
above it), and **holds the build** if any row is low confidence: a failed scan, or
a host with more than two checks Cloudflare returned as `unableToCheck`. A
week-stale board beats a row we cannot stand behind. One or two `unableToCheck`
on a host publish as **unconfirmed** (added 14 Dec 2026, after Base's new
Personal Agent Protocol file held the whole board): left out of that host's
score, so it reads 8/17 rather than 8/18, with nothing extra on the row; the
opened panel lists it in its own Unconfirmed group under Missing, with a one-line
explanation and "no answer" as each check's value (it counts neither for nor against). The cap is `MAX_NOT_CHECKED` in both this script and
ax-audit's `bin/gate.mjs`; keep them equal. Wording the bake doesn't know never
holds the board (since 28 Dec 2026, when one new sentence about Base's agent card
stopped all 44 hosts): the check keeps Cloudflare's pass or fail, its small tag is
left blank, and the bake log lists it under `UNREADABLE` so a rule can be added. There is deliberately **no GitHub token**: baking and
committing the numbers makes a re-scan a reviewable diff and keeps builds hermetic.

Two rules that are easy to break by accident:

- **Never hand-edit the baked block or the static table.** `axbeat:check`
  regenerates both from the data and fails on any drift, including a row whose AI
  access policy no longer matches the check message it was read from.
- **Cloudflare's `nextLevel.requirements` must never derive a score, a level or an
  ordering.** Its entries carry a `prompt` and a `skillUrl`, which makes it a list
  of suggested fixes for a coding agent rather than a rule, and on this data it is
  demonstrably not the gate: it names Link headers for a 1/5 site while every 1/5
  site fails Link headers. It is not baked or shown anywhere as of 16 Sep 2026:
  the opened row lists which scored checks passed and which did not, verbatim off
  the baked block, with no level names and no advice. Two earlier panel designs
  died and stay dead: derived per-level gates (retired 15 Sep: nothing scored 2/5,
  so gates 2 and 3 came out byte-identical and five scored checks fell in no gate)
  and a pip ladder quoting Cloudflare's advice on the next rung (retired 16 Sep
  with the ladder itself). If the advice ever returns, quoting it attributed is
  allowed; reading it back into a score, level or ordering is not.

**Rank moves (added 5 Nov 2026).** Each score carries a triangle and count
(▲3, ▼4) for places gained or lost since the last published board, with the
date in its tooltip and screen-reader text. Rules:

- The move is a **rank** move from the board's own ordering (checks found, then
  value secured), never from Cloudflare's level. On 2 Nov Starknet dropped 3rd
  to 7th while its level read 1 both weeks.
- "Previous" is the board baked in `axbeat.html` at bake time, i.e. the last one
  readers saw, not ax-audit's previous scan file (which can be a held or
  unmerged week). The weekly bake runs on a fresh master checkout, so this holds.
  Re-baking the same scan carries the comparison forward unchanged.
- Never label it "7D": held scans make the gap longer than a week.
- To re-seed by hand: `node scripts/axbeat-data.mjs ../ax-audit --prev <old axbeat.html>`
  (e.g. from `git show <rev>:axbeat.html`).
- `axbeat:check` fails on a malformed `prev`/`was` block, previous ranks that
  disagree with previous checks found, duplicate ranks, or the page's `sorted()`
  drifting from the bake's `ranked()`.

**Entry list and archiving (added 12 Dec 2026).** The board is the L2s
L2Beat (now ETHBEAT, ethbeat.org) listed as rollups on 8 Sep 2026, plus rollups
it adds later (Lens, 12 Dec, rank 22: a newcomer goes last on the tie-break so
no locked chain moves). A chain ETHBEAT moves to another category but still
lists stays (BOB, now in Others): we rank L2s. A chain ETHBEAT archives leaves
ax-audit's targets and is marked `archived: { on, note }` in
`scripts/axbeat-chains.json` (the note is a record for us, not shown); the bake freezes its last published row off the
page into `data.archived`, shown greyed and unranked inside one folded
"Archived (n)" line under the board (Tahi, 27 Dec: no trail of dead chains), so its
`/axbeat#<slug>` link still lands (Ethscriptions, 12 Dec). Never type an
archived row's numbers in. A chain that announces it is closing is archived on its
own notice, before ETHBEAT does (Abstract, 27 Dec). Both repos change together:
the bake fails if only one has. Previous ranks leave the archived chain out, so
the chains below it don't show a climb they didn't make. Hand-written copy never
says how many L2s are on the board (Tahi, 27 Dec), so it can't go stale.

**AXBeat measures, Mooch fixes (added 26 Dec 2026).** AXBeat's main action is
requesting a report: the form in each opened row, under the board, and in a
floating card (events carry `from`: `row`, `foot` or `card`; only a row's sends
a chain). The card replaced a button in the hero, which crowded the fold and
named a report new readers knew nothing about. It appears about five rows into
the board, hides while another report form is on screen, and stays gone once
closed or once a request is sent (`axbeat_card_show`, `_open`, `_close`).
Mooch's paid offer, the AX Sprint, is a Mooch page, `/ax-sprint` (it was the
AX Task Test at `/ax-task-test` for a day, which redirects), never one under
`/axbeat`. The board links to it with one quiet line that shows
no price. Both
the ask and the line exist twice, in the page's script and in `staticBoard()`
in `scripts/axbeat-data.mjs`: change both. Events: `axbeat_tasktest_click`,
`tasktest_book` (`from`: `hero` or `close`), `tasktest_proof`.

Display copy carrying a chain's name or a reader-facing caveat lives in
`scripts/axbeat-chains.json`, keyed by the brand in ax-audit's targets file.
Nothing there can change a score.

Each row has its own link, `/axbeat#<slug>`, which opens that row (added 28 Sep
2026 for launch outreach). The slug is baked from the display name (`ADI Chain` ->
`adi-chain`), so **renaming a chain breaks every link already sent for it**: once
outreach has gone out, treat display names as frozen.

Leads land via `api/axbeat-lead.js` in the same Notion "Inbound Audit Leads" DB as
the homepage audit band (Reviewer: Natalie), so there is one review queue. The
`Source` column tells them apart (`AXBeat` or `Homepage audit`, set by each
endpoint; AXBeat ids also start `axb_`). An AXBeat row is never Approved: its
report is written and sent by hand, one page per chain, and the audit batch
skips it (`isAuditLead` in `audit/scripts/leads.mjs`). Site URL is the email's domain, not the chain's site. The
endpoint accepts any work email (the board-domain allowlist was deliberately
dropped 17 Sep 2026: the board is public, so gating on it added nothing); its
guards are local-part syntax, Mailchecker's disposable blocklist, an MX lookup
that fails open on timeout, and per-domain plus global rate limits.

Every AXBeat lead is also **emailed to us as it lands** (`api/_alert.js`, Resend,
the key the audit batch already uses; recipients in `LEADS_ALERT_TO`), with the
lead in the body, so a Notion failure can't lose one: the subject says NOT SAVED
and the email is the record. Added 12 Dec 2026 after the Notion token sat dead
from about August to 9 Nov and every lead in between vanished. A daily Vercel
cron (`api/axbeat-health.js`, needs `CRON_SECRET`) checks the Notion token and
the Resend key and emails us only when one is broken. The form posts the opened row's chain name
(`chain`), so the alert subject and the Notion Coverage note say which chain's
report was asked for; it is a label only, never checked against the board.

## Credit Cards index (`/creditcards`)

Capped at the first 50 projects we came across: a showcase, not a daily feed.
It filled on 12 Oct 2026 and froze the same day (`meta.frozenOn`). The bake and
`ci:check` refuse a 51st approved project (`scripts/creditcards-cap.mjs`). Since the freeze
the daily job runs no X searches at all (perks moved to Monitoring the
Situation, below), and saves each project to the Wayback Machine a few a run
(`scripts/creditcards-archive.mjs`, stored as `archive`). A project whose site
dies gets `"offline": true` by hand and its card then opens the archived copy.

Every approved project in `data/creditcards.json` needs a `category` and an
`access` (`none`, `optional`, `wallet`, `paid`: what it takes to try it, see
`scripts/creditcards-access.mjs`). Discovery suggests both on each pending
entry; check them when approving. The bake and `ci:check` refuse an approved
project without them.

The index has two views from **one baked markup**: a card grid and a list
(Grid/List toggle, remembered per device, list by default). Each card carries
its type, access and a New tag (added in the last 7 days of the bake); the
grid hides them, the list lays them out as sortable rows. With no JavaScript
the page is the grid. Cyan means one thing on this page, an open perk: the
type marks use the other process inks (`--credit-r` is the magenta-over-yellow
red). Events: `creditcards_view`, `creditcards_sort`.

## Credit Cards perk alerts (moved to Monitoring the Situation)

Perk alerts for Credits holders moved to **Monitoring the Situation**
(`mts.mooch.agency`, repo `gichigi/monitoring-the-situation`) when the index
froze at 50 projects (#101). MTS runs the perk search and the @jesusdoteth
mentions search that used to run here, has a person approve each find, and
emails Credits subscribers at $5 a month. The $8 standing order, its cron,
webhook, portal and Stripe price are gone.

What stays here: `perks[]` in `data/creditcards.json` and the Perks view, as
a frozen record of the perks found while the index was live. The band keeps
its two homes (the foot of the index, and `li[data-standing-slot]` in the
Perks view) and its baked opening line (`perksLine()`), but is now a link to
`https://mts.mooch.agency/?collection=credits` (event
`creditcards_mts_click`). The old form and Manage links redirect there
(`/api/creditcards-subscribe` 303, `/api/creditcards-portal` 302, in
`vercel.json`), so emails already sent still land somewhere useful.

## Voice
British English, terse, no em dashes. Full house style: MOOCHBOT.md in Notion.

## Privacy
Don't commit Tahi's personal email address anywhere: repo docs, code, or commit
metadata. Commit as `Claude <noreply@anthropic.com>`. The brand and public
contact (the business email, social handles, the husband-and-wife framing) are
intentional and stay.

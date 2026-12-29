#!/usr/bin/env node
// ---------------------------------------------------------------------------
// axbeat-data.mjs: bakes the AXBeat board data into axbeat.html.
//
// AXBeat republishes Cloudflare's agent-readiness scan for the top L2s, one
// website host and one docs host each, ranked on how many of the scan's scored
// checks each host passes. The scan itself lives in the private
// `ax-audit` repo; this script is the only bridge between the two, and it runs
// on a machine that has both, never in this repo's CI.
//
// Weekly, ax-audit's own weekly-scan workflow runs it after a publishable scan and
// opens (or refreshes) a PR here on the `scan/axbeat-weekly` branch, with a summary
// of what changed. Merging that PR is the human publish step. The token for that
// lives in ax-audit, so nothing in this repo holds a credential for the private one.
//
//   pnpm axbeat:build [../ax-audit]   read the scan, rebuild the baked block
//   pnpm axbeat:check                 verify what is baked (no scan needed)
//
// Why a sibling clone and not a token
// -----------------------------------
// The obvious alternative is a read-only GitHub token so CI can pull the scan
// itself. We do not, for the same reason `skills:sync` takes a path to a local
// clone: a token in CI turns every build into a live dependency on a private
// repo, and the data would then change under a deploy nobody reviewed. Baking
// the numbers into the page and committing them makes a scan update an explicit,
// reviewable diff, keeps production builds hermetic, and means no credential
// exists to leak. `--check` runs everywhere and fails on a malformed or
// internally inconsistent block, so CI still guards the data without reading it.
//
// What "holds publication" means
// ------------------------------
// Cloudflare answers a check with pass, fail, neutral or unableToCheck.
// `unableToCheck` is not a finding: it means the scan could not reach an answer,
// so that host's level is a floor rather than a result. Since 14 Dec 2026 a host
// with one or two of them publishes with those checks shown as "unconfirmed" and
// left out of its score (see autoNotChecked). A host with more, or one that failed
// to scan at all, stops the build. We ship a week-stale board over a row we
// cannot stand behind. This mirrors ax-audit's own gate (bin/gate.mjs);
// it is restated rather than imported because this repo must build without the
// other one present.
//
// What derives the levels
// -----------------------
// Nothing. The level on every row is Cloudflare's, verbatim, and the opened row
// simply lists which scored checks passed and which did not, straight off the
// baked block. Two earlier designs died here and stay dead:
//
// A derived gate per level (every check passed by 100% of hosts at or above it)
// was retired 16 Sep: nothing scored 2/5, so gates 2 and 3 came out identical,
// and five scored checks landed in no gate at all. A derivation with holes that
// size looked more certain than it was.
//
// Quoting Cloudflare's `nextLevel.requirements` on a next-rung pip went with the
// pip ladder itself, so the field is no longer baked at all. The ban on it stays
// for any future revival: it is a list of suggested fixes for a coding agent,
// demonstrably not the gate on this data, and must never derive a score, a
// level or an ordering.
// ---------------------------------------------------------------------------

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { writeMarkdown } from './markdown-pages.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PAGE = path.join(ROOT, 'axbeat.html');
const OVERLAY = path.join(__dirname, 'axbeat-chains.json');

// The baked block sits between these, so the builder can replace the data
// without touching a line of the page around it.
const OPEN = '<script type="application/json" id="scan">';
const CLOSE = '</script>';

// The no-JavaScript rendering of the board, generated from the same data and
// written between these markers. See the comment above them in axbeat.html.
const STATIC_OPEN = '<!-- @AXBEAT-STATIC@ -->';
const STATIC_CLOSE = '<!-- @/AXBEAT-STATIC@ -->';

// The scan date in the nav. It sits outside the static board, so it gets its own
// slot: the text after the dot, rewritten on every bake.
const NAV_DATE = /(<span class="state"><span class="dot"><\/span>)([^<]*)(<\/span>)/;

// What the board names in its "Built on" column, in two tiers, because the
// column now runs on both views and a website has no docs tool to name.
//
// DOC_TOOLS come first and win a tie. The test for being here is unchanged: the
// tool has a documented, default mechanism for the checks Cloudflare scores, so
// its presence can move a score with nobody configuring anything. GitBook is the
// clearest case: all five GitBook hosts pass both Content Signals and Markdown
// negotiation, and all five move as one. They sat on exactly 3/5 through the
// 8 and 18 Sep scans, then on 28 Sep all five gained an MCP Server Card (and an
// ARD manifest Cloudflare rejects) at once and moved to 4/5 together, which is
// GitBook shipping a feature, not five chains each fixing their docs.
//
// SITE_FRAMEWORKS were deliberately absent while this was a docs-only column,
// on the grounds that naming one would suggest a cause that is not operating.
// That reasoning still holds and the fix is in the copy, not the list: the
// column describes a stack, it never explains a score, and the method note
// says so with the numbers. Without them every row on the website view reads
// "Not detected" (with them, 12 of 22 are named on the 28 Sep scan), which tells a
// reader nothing at all.
//
// Order matters only as a tiebreak when a host reports two; the first match
// wins, which is why a Docusaurus site on Next.js still reads Docusaurus.
//
// No headless CMS belongs on either list. A CMS stores the content; something
// else builds the pages, so "Built on: Sanity" names the wrong thing. Sanity and
// Contentful were listed until 15 Oct 2026 and put exactly that on optimism.io
// and linea.build, both of which are Next.js sites Cloudflare fails to detect
// (#122). Where Cloudflare only names the CMS, the row honestly reads "Not
// detected".
//
// Vocs and Fumadocs joined on 2 Nov 2026. Cloudflare started returning both
// around 27 Oct 2026 (docs.taiko.xyz, docs.unichain.org), and those rows read
// "Not detected" only because the names were missing here. Vocs meets the test
// above: it generates llms.txt and .md twins of every page itself. Fumadocs
// only half does: its LLM output is a one-command opt-in, not a default. It
// sits here anyway because it runs on Next.js and has to win that tie, or the
// row names the framework instead of the docs tool.
const DOC_TOOLS = [
  'Docusaurus', 'GitBook', 'MkDocs', 'Mintlify', 'VitePress',
  'Nextra', 'Docsify', 'Sphinx', 'Read the Docs', 'Redocly', 'Vocs', 'Fumadocs',
];
const SITE_FRAMEWORKS = [
  'Framer Sites', 'Next.js', 'Nuxt.js', 'Astro', 'SvelteKit', 'Remix',
  'Gatsby', 'Hugo', 'Jekyll', 'Eleventy', 'WordPress', 'Webflow', 'Squarespace',
  'Wix', 'Vue.js', 'React',
];
const BUILDERS = [...DOC_TOOLS, ...SITE_FRAMEWORKS];

// Hosting and CDN names, used for one thing only: showing that Cloudflare being
// detected on a host does not mean Cloudflare serves it. See the platform note.
const HOSTS = ['Vercel', 'Netlify', 'Amazon Web Services', 'Firebase', 'Google Cloud'];

const ARGV = process.argv.slice(2);
const CHECK = ARGV.includes('--check');
// --prev <file>: an axbeat.html whose baked board is the one to measure rank
// moves against. Defaults to the page itself (see movesFrom). Only needed to
// re-seed the moves by hand, e.g. from `git show <rev>:axbeat.html`.
const prevIdx = ARGV.indexOf('--prev');
const PREV_ARG = prevIdx === -1 ? null : ARGV[prevIdx + 1];
if (prevIdx !== -1 && !PREV_ARG) { console.error('axbeat-data: --prev needs a file'); process.exit(1); }
// The scan path is the first bare argument that is not --prev's value. Guard on
// prevIdx: without --prev it is -1, and `i !== prevIdx + 1` alone would skip
// index 0, silently dropping the path the weekly CI bake passes (`..`) and
// falling back to ../ax-audit, which does not exist on the runner (9 Nov 2026).
const scanArg = ARGV.find((a, i) => !a.startsWith('-') && (prevIdx === -1 || i !== prevIdx + 1));

const die = (msg) => { console.error(`axbeat-data: ${msg}`); process.exit(1); };

// ---------------------------------------------------------------------------
// Reading the scan
// ---------------------------------------------------------------------------

// Accepts either the ax-audit checkout or the results file itself, so the common
// call is `pnpm axbeat:build ../ax-audit`.
function resolveScan(arg) {
  const given = arg ? path.resolve(ROOT, arg) : path.resolve(ROOT, '..', 'ax-audit');
  if (!existsSync(given)) return null;
  if (given.endsWith('.json')) return given;
  const latest = path.join(given, 'results', 'l2-top22-latest.json');
  return existsSync(latest) ? latest : null;
}

// The scan records the targets file it ran against; that file is the authority
// on which host belongs to which brand and in what rank order. Resolved relative
// to the ax-audit checkout (results/ sits one level under it).
function readTargets(scanPath, scan) {
  const auditRoot = path.resolve(path.dirname(scanPath), '..');
  const rel = scan.targetsFile || 'targets/l2-top22.json';
  const file = path.join(auditRoot, rel);
  if (!existsSync(file)) die(`scan names ${rel} but it is not at ${file}`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

// Cloudflare's checks arrive nested by category; the board addresses them by
// key, which is safe because every key is unique across categories.
//
// Flattened to three fields, and only three on purpose. The block is 65% of
// the page's bytes, so a field nobody reads is weight on a page whose whole
// argument is that a site should be cheap to read:
//
//   s  the status, which decides pass/fail everywhere
//   m  Cloudflare's own message. Not displayed, but --check re-derives both
//      derived values from it, so it is the evidence that keeps the bake
//      honest and it stays whatever else goes.
//   v  the short value beside the check name in an opened row (checkValueFrom)
//
// Two fields were dropped on 18 Sep because nothing read them, in the page or
// in --check, and together they were 62KB, a quarter of the whole page:
//
//   a  the address the check actually requested. Baked for a per-check address
//      list that moved into the emailed report, which is written from ax-audit
//      itself, where the full evidence lives.
//   c  Cloudflare's category key. Baked for the category-card panel, retired
//      16 Sep.
//
// Either comes back by re-adding its line here and rebuilding; the scan they
// come from is re-read weekly, so nothing is lost by not carrying them now.
function flattenChecks(agentReadiness) {
  const out = {};
  for (const byKey of Object.values(agentReadiness.checks || {})) {
    for (const [key, check] of Object.entries(byKey || {})) {
      out[key] = {
        s: check.status,
        m: check.message,
        // A waived check has no answer to read a value from (see applyNotChecked).
        v: check.status === 'notChecked' ? 'not checked' : checkValueFrom(key, check),
      };
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Panel status value: the short "200" / "absent" / "html only" shown beside
// each check name in the opened row's Found/Missing columns. Two families,
// matching how each check actually reaches its verdict:
//
//   HTTP_STATUS_KEYS  the verdict IS a fetch's response code, the resource is
//                      there or it isn't, so the panel shows that code
//                      straight off the scan's own evidence. Never invented:
//                      a check named here with no fetch evidence is baked
//                      with no value (see noValue).
//   WORD_RULES         the verdict comes from parsing what was fetched (or,
//                      for dnsAid, from a DNS-over-HTTPS lookup that always
//                      answers 200 whatever it finds, which would actively
//                      mislead as a "status"). These map Cloudflare's own
//                      message to one of a fixed, exhaustively-listed words,
//                      the same pattern as policyFromMessage below: a
//                      reworded message is baked with no value, never a guess.
//
// Checks in neither family (the payment checks, and webBotAuth's neutral
// informational check) carry no panel value; scoredChecks() never shows them.
// ---------------------------------------------------------------------------
const HTTP_STATUS_KEYS = new Set([
  'robotsTxt', 'sitemap', 'apiCatalog', 'authMd', 'mcpServerCard',
  'a2aAgentCard', 'agentSkills', 'oauthDiscovery', 'oauthProtectedResource', 'ard',
  // Added 25 Dec 2026. Cloudflare started scoring these on 2 Nov and 7 Dec, and
  // until then both were in neither family, so every row showed a blank value.
  'personalAgentProtocol', 'searchForAgents',
]);

// Which path each check is actually asking for. A check's evidence is not
// only its own target: several of them fetch a page as context too, and the
// order is not stable across hosts. oauthProtectedResource is the clearest
// case on this scan: base.org and optimism.io record the context GET first
// and the well-known path second, while mantle.xyz and docs.arbitrum.io
// record them the other way round. Taking the first fetch, or the last one,
// therefore reports 200 for a check that 404d on some hosts and not others.
// Matching the path instead is the only reading that holds for all 44.
//
// Every key in HTTP_STATUS_KEYS has an entry, and the paths are the ones this
// scan actually requests. A check whose target path never appears in its own
// evidence is baked with no value rather than falling back to a fetch that
// answers a different question.
const TARGET_PATHS = {
  robotsTxt: /\/robots\.txt/i,
  sitemap: /sitemap/i,
  apiCatalog: /\/\.well-known\/api-catalog/i,
  authMd: /\/auth\.md/i,
  mcpServerCard: /\/\.well-known\/mcp/i,
  a2aAgentCard: /\/\.well-known\/agent-card/i,
  agentSkills: /\/\.well-known\/(agent-)?skills/i,
  oauthDiscovery: /openid-configuration|oauth-authorization-server/i,
  oauthProtectedResource: /\/\.well-known\/oauth-protected-resource/i,
  ard: /ai-catalog/i,
  personalAgentProtocol: /\/\.well-known\/poppy/i,
  // A site can advertise its own search address, so this also takes any fetch
  // carrying a q= query, not only the well-known path.
  searchForAgents: /\/\.well-known\/search|[?&]q=/i,
};

// The status shown is the one the check's own target answered with. Two things
// are filtered out before anything is chosen: DNS-over-HTTPS lookups, which
// answer 200 from the resolver whatever they find, and any fetch whose path is
// not what this check is looking for (see TARGET_PATHS).
// On a pass, a multi-candidate check (three MCP paths, two OAuth discovery
// paths) may not win on its first try, so the first 2xx is preferred. On a
// fail every candidate failed, so the first is as true as any and is the
// canonical location the check tried first.
function httpStatusFrom(key, check) {
  const wanted = TARGET_PATHS[key];
  const fetches = (check.evidence || []).filter((e) =>
    e.response && typeof e.response.status === 'number' &&
    !String(e.request?.url || '').includes('cloudflare-dns.com') &&
    (!wanted || wanted.test(String(e.request?.url || ''))));
  if (!fetches.length) return null;
  if (check.status === 'pass') {
    const ok = fetches.find((e) => e.response.status >= 200 && e.response.status < 300);
    if (ok) return String(ok.response.status);
  }
  return String(fetches[0].response.status);
}

// One array of [pattern, word] per WORD_RULES check, tested in order. Every
// message this scan is known to produce for that check is listed; anything
// else is unrecognised (see checkValueFrom) rather than defaulted.
// Cloudflare's robotsTxtAiRules message is read twice over, for two different
// columns: the board's AI Rules cell (named / blanket / none / no-robots, see
// aiPolicyFrom) and the opened panel's status word (named / blanket / no
// rules / no robots.txt). Four states because Cloudflare's check produces
// four distinct messages, kept distinct rather than folded to three: an
// earlier version merged "robots.txt exists but has no usable rule" and "no
// robots.txt at all" into one "missing" bucket, which is two different facts
// about a host wearing one label. One table, four columns, so a reworded
// message is caught in one place rather than needing the same four patterns
// corrected in two lists that must agree.
const AI_RULE_FORMS = [
  [/^Found rules for AI bots/i, 'named', 'named'],
  [/^No AI-specific bot rules; wildcard rules apply/i, 'blanket', 'blanket'],
  [/^No AI-specific bot rules and no wildcard rules/i, 'none', 'no rules'],
  [/^Cannot check AI rules without robots\.txt/i, 'no-robots', 'no robots.txt'],
];

const WORD_RULES = {
  robotsTxtAiRules: AI_RULE_FORMS.map(([re, , word]) => [re, word]),
  contentSignals: [
    [/^Content Signals found in robots\.txt/i, 'present'],
    [/^No Content Signals found in robots\.txt/i, 'absent'],
    [/^Cannot check Content Signals without robots\.txt/i, 'n/a'],
  ],
  markdownNegotiation: [
    [/^Site supports Markdown for Agents/i, 'md'],
    [/^Site does not support Markdown for Agents/i, 'html only'],
  ],
  linkHeaders: [
    [/^Found agent-useful Link relations:/i, 'found'],
    [/^No Link headers found on target page/i, 'absent'],
    [/^Link headers present but no agent-useful relation types found/i, 'unhelpful'],
    [/^Target page returned status \d+/i, 'blocked'],
  ],
  dnsAid: [
    [/^DNS for AI Discovery \(DNS-AID\) discovery record found at/i, 'named'],
    [/^DNS for AI Discovery \(DNS-AID\) well-known entrypoint records not found/i, 'absent'],
    [/^DNS for AI Discovery \(DNS-AID\) records found, but DNSSEC was not validated/i, 'unverified'],
  ],
  webMcp: [
    [/^Found \d+ WebMCP tools/i, 'found'],
    [/^No WebMCP tools detected/i, 'absent'],
  ],
};

// Returns null on a message none of the rules for this key recognise, so the
// two callers (the build, and --check re-verifying the bake) can each react
// in their own way rather than carrying their own copy of the patterns.
function wordFrom(key, message) {
  for (const [re, word] of WORD_RULES[key] || []) {
    if (typeof message === 'string' && re.test(message)) return word;
  }
  return null;
}

// A failed check whose own target answered 2xx. The code is then not the
// reason it failed, and printing it in the Missing column reads as a pass:
// "robots.txt not found" beside a green-looking 200 is the exact opposite of
// what happened. Three sites here (Ink, Morph, Ethscriptions) answer 200 to
// every path, so on those every Missing row would have read 200.
// The failure itself is the value instead, in the message's own terms.
// "has no valid entries" arrived with the 28 Sep 2026 scan: five GitBook docs
// hosts now serve an ARD capability manifest whose entries Cloudflare rejects
// ("entry 0 is missing displayName"), a file that is there but unusable, which
// is what 'invalid' already means here.
const FAIL_2XX_RULES = [
  [/returned HTML instead of/i, 'html'],
  // Search for Agents: "returned an HTML page instead of search results", and
  // "returned a page instead of search results" for a Markdown answer.
  [/returned an HTML page instead of/i, 'html'],
  [/returned a page instead of/i, 'invalid'],
  [/^No .*(found|metadata)/i, 'absent'],
  [/not found/i, 'absent'],
  [/exists but/i, 'invalid'],
  [/appears invalid/i, 'invalid'],
  [/has no valid entries/i, 'invalid'],
  // A2A Agent Card, first seen 28 Dec 2026 on Base: "Invalid A2A Agent Card:
  // Missing or empty required field ...", a file that is there but unusable.
  [/^Invalid /i, 'invalid'],
];
function fail2xxWord(message) {
  for (const [re, word] of FAIL_2XX_RULES) {
    if (typeof message === 'string' && re.test(message)) return word;
  }
  return null;
}

// Wording this file does not know never holds the board (since 28 Dec 2026, when
// one new sentence about Base's agent card stopped all 44 rows). The value is only
// the small tag beside a check's name: the pass or fail, and so the score and the
// rank, is Cloudflare's status, which is read separately. So an unreadable value is
// baked as null, which the panel draws as no tag, and the bake lists it so a rule
// can be added. Never guess a word here, and never fall back to a 2xx code on a
// fail: that reads as a pass.
const unreadable = [];
function noValue(key, check, why) {
  unreadable.push(`${key} (${check.status}): ${why}: "${check.message}"`);
  return null;
}

function checkValueFrom(key, check) {
  if (HTTP_STATUS_KEYS.has(key)) {
    const v = httpStatusFrom(key, check);
    if (v === null) {
      // --check only has the message to go on, so a fail that has a word carries it.
      return (check.status !== 'pass' && fail2xxWord(check.message)) || noValue(key, check, 'no fetch of its own target path');
    }
    // Any pass must show the 2xx that earned it.
    if (check.status === 'pass' && !/^2/.test(v)) return noValue(key, check, `passed on HTTP ${v}`);
    if (check.status !== 'pass' && /^2/.test(v)) {
      return fail2xxWord(check.message) ?? noValue(key, check, `failed on HTTP ${v}, unknown message`);
    }
    return v;
  }
  if (WORD_RULES[key]) {
    return wordFrom(key, check.message) ?? noValue(key, check, 'unknown message');
  }
  // A scored check in neither family is one Cloudflare has added since. It
  // still publishes, with a blank value, so say so rather than hold the week.
  if ((check.status === 'pass' || check.status === 'fail') && !PAYMENT_KEYS.includes(key)) {
    console.warn(`axbeat-data: ${key} has no panel value; add it to HTTP_STATUS_KEYS or WORD_RULES`);
  }
  return null;
}

// One-scan waivers for a check Cloudflare could not answer (added 16 Nov 2026).
//
// The gate below holds the whole board on any unableToCheck. On 16 Nov one check
// (Unichain's website, discovery.webMcp) came back unableToCheck on 10 of 10
// attempts across two runs while every other row was clean, and Tahi chose to
// publish with that one check shown as not checked rather than hold the week.
//
// A waiver lives in scripts/axbeat-chains.json under "notChecked" and names the
// scan label, the check (category.key, as the gate prints it) and the scan date
// (YYYY-MM-DD, UTC). It only applies to a scan from that exact date, so it can
// never quietly cover a later week: an unmatched waiver is ignored with a warning
// and can be deleted. A waived check is baked with status "notChecked", which
// the scores leave out exactly like Cloudflare's own "neutral" (so the host is
// scored out of one fewer check), and the waiver's note joins the row's note.
// --check refuses any notChecked status that no waiver for that date covers.
function applyNotChecked(scan, waivers) {
  const day = String(scan.scannedAt || '').slice(0, 10);
  const used = [];
  for (const w of waivers) {
    if (w.scan !== day) {
      console.warn(`axbeat-data: notChecked waiver for ${w.label} ${w.check} is for ${w.scan}, not this ${day} scan; ignored (delete it)`);
      continue;
    }
    const [category, key] = String(w.check).split('.');
    const row = scan.results.find((r) => r.label === w.label);
    const check = row?.agentReadiness?.checks?.[category]?.[key];
    if (!check) die(`notChecked waiver names ${w.label} ${w.check}, which is not in the scan`);
    if (check.status !== 'unableToCheck') {
      console.warn(`axbeat-data: ${w.label} ${w.check} came back ${check.status}, so its waiver is not needed; ignored`);
      continue;
    }
    if (!w.brand || !w.note) die(`notChecked waiver for ${w.label} needs a brand and a note`);
    check.status = 'notChecked';
    used.push(w);
  }
  return used;
}

// Automatic "unconfirmed" (added 14 Dec 2026, Tahi's call). On 14 Dec Base added a
// Personal Agent Protocol manifest that Cloudflare could not read, on both hosts,
// on every retry, and the any-unableToCheck rule held all 44 rows and kept Lens,
// the board's newest chain, off it. Now a host with at most MAX_NOT_CHECKED
// unanswered checks publishes: each one is baked as "notChecked", the scores leave
// it out exactly like a waived check (so the host is scored out of fewer checks),
// and the opened panel lists it in its own Unconfirmed group under Missing; the
// row shows nothing extra (Tahi, 14 Dec). A host with more than that, an error or no result still holds the run: that is what a
// fault on Cloudflare's side looks like (7 Dec 2026, most checks on every host).
// The same cap is ax-audit's bin/gate.mjs MAX_NOT_CHECKED; keep the two equal.
const MAX_NOT_CHECKED = 2;
function unableList(row) {
  const out = [];
  for (const [category, byKey] of Object.entries(row.agentReadiness?.checks || {})) {
    for (const [key, check] of Object.entries(byKey || {})) {
      if (check?.status === 'unableToCheck') out.push({ category, key, check });
    }
  }
  return out;
}
function autoNotChecked(scan) {
  const out = [];
  for (const row of scan.results) {
    if (row.error || !row.agentReadiness) continue;
    const unable = unableList(row);
    if (!unable.length || unable.length > MAX_NOT_CHECKED) continue;
    for (const u of unable) {
      u.check.status = 'notChecked';
      out.push(`${row.label} ${u.category}.${u.key}`);
    }
  }
  if (out.length) console.warn(`axbeat-data: publishing as unconfirmed (Cloudflare could not answer): ${out.join('; ')}`);
  return out;
}

// Mirrors the waiver test above for --check, which only has the baked page.
function waived(waivers, scannedAt, brandName, key) {
  const day = String(scannedAt || '').slice(0, 10);
  return waivers.some((w) => w.scan === day && w.check.split('.')[1] === key &&
    (w.name || w.brand) === brandName);
}

// The publication gate, mirroring ax-audit/bin/gate.mjs. See the header note.
// Runs after autoNotChecked, so any unableToCheck left here is on a host with more
// than MAX_NOT_CHECKED of them.
function heldReason(row) {
  if (row.error) return `scan failed: ${row.error}`;
  if (!row.agentReadiness) return 'no agentReadiness block';
  const unable = unableList(row).map((u) => `${u.category}.${u.key}`);
  if (unable.length) return `unableToCheck on ${unable.length} checks (more than ${MAX_NOT_CHECKED}): ${unable.join(', ')}`;
  return null;
}

// Cloudflare's `platform` is Wappalyzer's flat list of everything it recognised
// on the host, analytics tags and all: 13 entries for one site is normal. The
// board needs two things out of it, and neither is "the list".
//
//   builder   the tool that builds the pages, when it is one that ships these
//             files by default (see BUILDERS). Otherwise null, shown as "Not detected".
//   cloudflare / otherHost
//             whether Cloudflare was detected, and whether another hosting
//             provider was detected alongside it. Both are facts about the
//             detection, never a claim about who serves the host: on the 18 and
//             28 Sep 2026 scans Cloudflare is detected on 23 of the 44 hosts and
//             15 of those also report Vercel, Netlify, AWS, Firebase or Google
//             Cloud. That is why the board has no host column and the method note
//             says so. The count moves with the scan (it was 25 on 8 Sep, and Ink
//             dropped off it), so treat it as a snapshot, not a constant.
//
// `detected` keeps Cloudflare's full string, so nothing is lost and any future
// reading of it starts from the original.
function platformFrom(raw) {
  const apps = String(raw || '').split(', ').map((a) => a.trim()).filter(Boolean);
  return {
    builder: BUILDERS.find((b) => apps.includes(b)) || null,
    cloudflare: apps.includes('Cloudflare'),
    otherHost: apps.some((a) => HOSTS.includes(a)),
    detected: raw || '',
  };
}

function hostFrom(row) {
  const ar = row.agentReadiness;
  return {
    // The host as a reader types it, not as the scanner submitted it.
    url: row.url.replace(/^https?:\/\//, '').replace(/\/$/, ''),
    level: ar.level,
    levelName: ar.levelName,
    platform: platformFrom(row.platform),
    scannedAt: row.scannedAt,
    reportUrl: row.reportUrl,
    checks: flattenChecks(ar),
    ai: aiPolicyFrom(ar.checks?.botAccessControl?.robotsTxtAiRules),
  };
}

// ---------------------------------------------------------------------------
// AI access policy: what a site's robots.txt says to AI crawlers specifically.
//
// Read off Cloudflare's robotsTxtAiRules check rather than parsed here, and
// derived at build time rather than in the page, so the page never has to
// match on a scanner's prose at runtime. The known message forms are listed
// exhaustively and an unrecognised one is baked as null (unknown) with a
// warning: a reworded message that silently fell through to a default would
// misreport what a host's robots.txt actually says.
//
//   named      robots.txt names AI crawlers (GPTBot, ClaudeBot and friends)
//   blanket    robots.txt exists, one wildcard rule covers every crawler
//   none       robots.txt exists but has no rule that reaches a crawler
//   no-robots  no robots.txt to read at all
//
// Four states, not three: an earlier version folded "has a file but nothing
// in it for a crawler" and "has no file" into one "missing" bucket, on the
// reasoning that both fail the same scored check. They are still two
// different facts about a host, so the column keeps them apart and names
// them off Cloudflare's own message rather than inventing a tier between
// them (see the AI Rules comment below .platpill in axbeat.html for why no
// state is highlighted over another).
// The policy says which crawlers are addressed, never whether they are
// allowed: naming a bot to block it and naming it to welcome it both read as
// "named", because that is as far as this check looks.
// ---------------------------------------------------------------------------
const AI_POLICIES = ['named', 'blanket', 'none', 'no-robots'];

// The one mapping, shared by the build and by --check, and reading the same
// AI_RULE_FORMS table the panel's own word comes off. Returns null on a message
// it does not know, so each caller can react in its own way rather than both
// carrying their own copy of these patterns: an earlier version had --check
// falling through to 'missing' on a message the build would have died on, which
// is the exact drift this file exists to catch.
function policyFromMessage(m) {
  if (typeof m !== 'string') return null;
  const hit = AI_RULE_FORMS.find(([re]) => re.test(m));
  return hit ? hit[1] : null;
}

function aiPolicyFrom(check) {
  // No check at all is a scan that never ran it: no evidence of a robots.txt
  // either way, so this is the same bucket as an explicit "no robots.txt".
  if (!check) return 'no-robots';
  // An unknown message is already listed by checkValueFrom, which reads the same table.
  return policyFromMessage(check.message);
}

// ---------------------------------------------------------------------------
// Per-row links: /axbeat#<slug> opens that chain's row (added 28 Sep 2026, so
// launch outreach can link a chain straight to its own row).
//
// The slug is the chain's display name, lowercased, with every run of anything
// that is not a letter or digit collapsed to one hyphen: Base -> base,
// ADI Chain -> adi-chain, Honeypot v2 -> honeypot-v2. Baked onto each row
// rather than derived in the page, so the static no-JS table (its <tr id>) and
// the interactive board (its row id, and the hash it opens) read the one value
// and cannot disagree. It follows the display name, not L2Beat's entry name,
// because the display name is what a reader sees and would guess at.
//
// A link sent to a chain has to keep working, so renaming a chain in
// scripts/axbeat-chains.json breaks every link already sent for it. Treat the
// display name as frozen once outreach has gone out.
// ---------------------------------------------------------------------------
function slugFrom(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

// The first slug two rows share, or null. Used by the build and by --check.
function slugClash(rows) {
  const seen = new Set();
  for (const r of rows) {
    if (seen.has(r.slug)) return r.slug;
    seen.add(r.slug);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Rank moves: where each chain sat on the previous published board.
//
// The move is a RANK move, computed from the same ordering the board shows
// (checks found, then value secured; see ranked()), never from Cloudflare's
// level. The level is too coarse to see most movement: on the 2 Nov 2026 scan
// Starknet's website lost a check (4 found to 3) and fell from 3rd to 7th
// while its level read 1 both weeks, so a level diff reported no change at all.
//
// "Previous" means the last board we published, read off the page being
// re-baked, not ax-audit's previous scan file. ax-audit can hold a scan that
// never shipped (an unmerged weekly PR, a held run), and a reader compares
// against the board they last saw. ax-audit's weekly workflow bakes on a fresh
// checkout of master, so the page it reads is exactly that board.
//
// Baked per row as `was: { site: { r, f }, docs: { r, f } }`, the previous
// rank and checks found per view, or null for a chain that was not on the
// previous board. `prev.scannedAt` dates the comparison, because the gap is not
// always a week (held scans: 19 Oct to 2 Nov was two), so the page must never
// call it "7D".
//
// Re-baking the scan that is already on the page carries its `was` forward
// unchanged; otherwise a second bake of the same scan would compare the board
// with itself and zero every move.
//
// A chain archived since then is left out of the previous ranks too (added 27 Dec
// 2026, Abstract). It leaves from the middle of the board, and counting it would
// show every chain below it as up one place for doing nothing.
// ---------------------------------------------------------------------------
const VIEWS = ['site', 'docs'];

// The board's own ordering for one view, as slug -> { r, f }. Mirrors sorted()
// in axbeat.html and staticBoard()'s list below: ties on checks found break on
// value secured, so every row gets a distinct rank.
function ranked(rows, view) {
  const out = {};
  [...rows]
    .sort((a, b) => (scoredCount(b[view]).found - scoredCount(a[view]).found) || (a.tvs - b.tvs))
    .forEach((r, i) => { out[r.slug] = { r: i + 1, f: scoredCount(r[view]).found }; });
  return out;
}

function movesFrom(data, prevData) {
  if (!prevData || !Array.isArray(prevData.rows) || !prevData.rows.length) return data;
  const gone = new Set((data.archived || []).map((r) => r.slug));
  if (prevData.scannedAt === data.scannedAt) {
    // Same scan re-baked: keep the comparison it already shipped with.
    if (!prevData.prev) return data;
    const left = prevData.rows.filter((r) => gone.has(r.slug) && r.was);
    const closeUp = (w, v) => ({ ...w[v], r: w[v].r - left.filter((l) => l.was[v].r < w[v].r).length });
    const was = new Map(prevData.rows.map((r) =>
      [r.slug, r.was ? Object.fromEntries(VIEWS.map((v) => [v, closeUp(r.was, v)])) : null]));
    return { ...data, prev: { ...prevData.prev, count: prevData.prev.count - left.length }, rows: data.rows.map((r) => ({ ...r, was: was.get(r.slug) ?? null })) };
  }
  if (Number.isNaN(Date.parse(prevData.scannedAt)) || Date.parse(prevData.scannedAt) > Date.parse(data.scannedAt)) {
    die(`the previous board (${prevData.scannedAt}) is not a date before this scan (${data.scannedAt})`);
  }
  // Rows are matched across boards by slug, so a previous board with a missing,
  // malformed or repeated slug, or a row without both hosts, would hand one
  // chain another's rank. Refuse it rather than guess.
  const prevRows = prevData.rows;
  const bad = prevRows.find((r) => typeof r.slug !== 'string' || r.slug !== slugFrom(r.name) || !r.site || !r.docs);
  if (bad) die(`the previous board's row "${bad.name}" has no usable slug or is missing a host`);
  if (slugClash(prevRows)) die(`the previous board has two rows on #${slugClash(prevRows)}`);
  const stayed = prevRows.filter((r) => !gone.has(r.slug));
  const before = Object.fromEntries(VIEWS.map((v) => [v, ranked(stayed, v)]));
  return {
    ...data,
    prev: { scannedAt: prevData.scannedAt, count: stayed.length },
    rows: data.rows.map((r) => ({
      ...r,
      was: before.site[r.slug] ? { site: before.site[r.slug], docs: before.docs[r.slug] } : null,
    })),
  };
}

// ---------------------------------------------------------------------------
// Archived chains (added 12 Dec 2026, Ethscriptions).
//
// The board follows L2Beat (renamed ETHBEAT): when it archives a chain, so do
// we. We also archive on the chain's own notice that it is closing (Abstract,
// 27 Dec 2026), which can come before ETHBEAT's. The chain leaves ax-audit's targets, so it is no longer scanned, but its
// row stays on the page, greyed, unranked, folded under the board, with the last
// scores we published for it. Links already sent to /axbeat#<slug> still land.
//
// Those scores are never typed in. The first bake after a chain is archived
// freezes its row off the board being replaced (the page as readers last saw
// it); every later bake carries the frozen row forward unchanged. A chain
// marked archived that is on neither board stops the build rather than ship
// a row with numbers from nowhere.
//
// Marked in scripts/axbeat-chains.json as
//   "archived": { "on": "YYYY-MM-DD", "note": "why, for our record, not shown" }
// Baked as data.archived[]: { name, slug, logo, on, note, scannedAt, site, docs },
// each view { url, found, total, levelName }, counted by scoredCount().
// ---------------------------------------------------------------------------
function frozenView(v) {
  const { found, total } = scoredCount(v);
  return { url: v.url, found, total, levelName: v.levelName || LEVEL_NAME[v.level] };
}

function archivedFrom(entries, prevData) {
  return entries.map((e) => {
    const name = e.name || e.brand;
    const slug = slugFrom(name);
    const a = e.archived;
    if (!a || !/^\d{4}-\d{2}-\d{2}$/.test(a.on || '') || typeof a.note !== 'string' || !a.note) {
      die(`${e.brand}: "archived" needs { on: "YYYY-MM-DD", note } in scripts/axbeat-chains.json`);
    }
    if (!e.logo) die(`${e.brand} has no logo in scripts/axbeat-chains.json`);
    const kept = (prevData?.archived || []).find((r) => r.slug === slug);
    if (kept) return { ...kept, name, logo: e.logo, on: a.on, note: a.note };
    const last = (prevData?.rows || []).find((r) => r.slug === slug);
    if (!last || !last.site || !last.docs) {
      die(`${e.brand} is archived but is on neither the current board nor its archive, so there is no published row to keep`);
    }
    return {
      name, slug, logo: e.logo, on: a.on, note: a.note,
      scannedAt: last.site.scannedAt || prevData.scannedAt,
      site: frozenView(last.site),
      docs: frozenView(last.docs),
    };
  });
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------
function build(scanPath, prevData) {
  const scan = JSON.parse(readFileSync(scanPath, 'utf8'));
  const targets = readTargets(scanPath, scan);
  const overlay = JSON.parse(readFileSync(OVERLAY, 'utf8')).chains;

  if (!Array.isArray(scan.results) || !scan.results.length) die('scan has no results');
  if (scan.results.length !== targets.targets.length) {
    die(`scan has ${scan.results.length} rows but the targets file lists ${targets.targets.length}`);
  }

  // One-off waivers (see applyNotChecked). Applied before the gate so a waived
  // check no longer reads as unableToCheck; anything not waived still holds.
  const notChecked = applyNotChecked(scan, JSON.parse(readFileSync(OVERLAY, 'utf8')).notChecked || []);
  autoNotChecked(scan);

  // Hold the whole run on any row we cannot stand behind, and say which.
  const held = scan.results
    .map((row, i) => ({ label: row.label || targets.targets[i]?.label, why: heldReason(row) }))
    .filter((r) => r.why);
  if (held.length) {
    console.error(`axbeat-data: publication held, ${held.length} row(s) are not high confidence:`);
    for (const h of held) console.error(`  ${h.label}: ${h.why}`);
    console.error('Re-scan in ax-audit (bin/rescan.sh) and build again. The board stays as it is.');
    process.exit(2);
  }

  // Pair the two hosts of each brand by rank, in the targets file's own order,
  // which is L2Beat's value-secured ranking.
  const byBrand = new Map();
  scan.results.forEach((row, i) => {
    const t = targets.targets[i];
    if (!t) die(`scan row ${i} (${row.label}) has no matching target`);
    if (row.url !== t.url) die(`scan row ${i} is ${row.url} but the targets file expects ${t.url}`);
    const entry = byBrand.get(t.brand) || { brand: t.brand, tvs: t.rank };
    entry[t.role === 'apex' ? 'site' : 'docs'] = hostFrom(row);
    byBrand.set(t.brand, entry);
  });

  const rows = [...byBrand.values()]
    .sort((a, b) => a.tvs - b.tvs)
    .map((e) => {
      if (!e.site || !e.docs) die(`${e.brand} is missing its ${e.site ? 'docs' : 'apex'} host`);
      const ed = overlay[e.brand] || {};
      if (!ed.logo) die(`${e.brand} has no logo in scripts/axbeat-chains.json`);
      // A waived check says so in the row's own note, after any standing caveat.
      const notes = [ed.note, ...notChecked.filter((w) => w.brand === e.brand).map((w) => w.note)].filter(Boolean);
      return {
        name: ed.name || e.brand,
        slug: slugFrom(ed.name || e.brand),
        domain: e.site.url,
        tvs: e.tvs,
        note: notes.length ? notes.join(' ') : null,
        logo: ed.logo,
        site: e.site,
        docs: e.docs,
      };
    });

  // Archived chains (see archivedFrom). One still in the scan is a mistake in
  // one of the two repos: archiving means it has left the targets file.
  const archivedBrands = Object.keys(overlay).filter((b) => overlay[b].archived);
  const stillScanned = archivedBrands.filter((b) => byBrand.has(b));
  if (stillScanned.length) {
    die(`${stillScanned.join(', ')} archived in scripts/axbeat-chains.json but still in the scan: drop it from ax-audit's targets`);
  }
  const archived = archivedFrom(archivedBrands.map((b) => ({ brand: b, ...overlay[b] })), prevData);

  // A note left behind by an upstream rename would silently stop showing.
  const unknown = Object.keys(overlay).filter((b) => !byBrand.has(b) && !overlay[b].archived);
  if (unknown.length) die(`scripts/axbeat-chains.json names brands not in the scan: ${unknown.join(', ')}`);

  // Two chains on one slug would send one chain's link to the other's row,
  // archived rows included: their links were sent too.
  const clash = slugClash([...rows, ...archived]);
  if (clash) die(`two chains share the row link #${clash}: rename one in scripts/axbeat-chains.json`);

  const data = {
    scannedAt: scan.scannedAt,
    source: 'Cloudflare URL Scanner, agent readiness scan',
    rows,
  };
  if (archived.length) data.archived = archived;
  return data;
}

// ---------------------------------------------------------------------------
// The static board: what a reader, a crawler or an agent gets with no
// JavaScript. Every score is present, so the page's own claim (that what you
// publish should be readable without ceremony) holds for the page itself.
//
// It reuses the interactive board's classes so it inherits the same type and
// rules rather than carrying a second stylesheet, and it is deliberately plain:
// no toggle, no disclosure, no form. Both scores sit on one row here, because
// without the Website/Docs switch there is nowhere else to put the second one.
// ---------------------------------------------------------------------------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Fallback only. Every scanned host carries Cloudflare's own levelName and that
// is what renders; this fills a level nothing on the board reached.
const LEVEL_NAME = ['Not Ready', 'Basic Web Presence', 'Bot-Aware', 'Agent-Readable', 'Agent-Integrated', 'Agent-Native'];

// Mirrors scoredChecks()/score() in axbeat.html: the same payment-family
// exclusion and neutral filter, so the no-JS score text ("x/16") agrees with
// the interactive board's bar and the opened panel's "Found x/16" for every
// host, not just an approximation of them. Kept as a second copy rather than
// imported, the same as the held-publication check above: this file has to
// build standing alone, with nothing shared at runtime with the page it bakes.
const PAYMENT_KEYS = ['x402', 'mpp', 'ucp', 'acp', 'ap2'];
function scoredCount(view) {
  let found = 0;
  let total = 0;
  for (const [key, check] of Object.entries(view.checks || {})) {
    if (PAYMENT_KEYS.includes(key)) continue;
    if (check.s === 'neutral' || check.s === 'notChecked') continue;
    total += 1;
    if (check.s === 'pass') found += 1;
  }
  return { found, total };
}

// Pinned to UTC, because this string is baked into the file and then compared
// byte for byte by --check. Without it the date follows the machine's zone, so
// a scan landing after about 23:00 UTC would render one day here and a
// different one in CI, and the check would fail on a page nobody had touched.
function scanDate(data, month = 'long') {
  return new Date(data.scannedAt).toLocaleDateString('en-GB', {
    day: 'numeric', month, year: 'numeric', timeZone: 'UTC',
  });
}
// Short month, so the nav stays on one line on phones.
const navDate = (data) => `Scanned ${scanDate(data, 'short')}`;

// The no-JavaScript copy of the page's archivedFold(): one line that opens, as a
// native <details>.
function archivedBoard(archived) {
  if (!archived?.length) return '';
  return `
<details class="archfold"><summary>Archived (${archived.length})</summary>
<table class="board">
<thead><tr><th scope="col">Chain</th><th scope="col">Website score</th><th scope="col">Docs score</th></tr></thead>
<tbody>
${archived.map((r) =>
    `<tr id="${esc(r.slug)}" class="archived">` +
    `<td><span class="chainname"><img class="chainlogo" src="${esc(r.logo)}" alt="" width="20" height="20" loading="lazy">` +
    `<span class="brand">${esc(r.name)}</span></span><span class="brandurl">${esc(r.site.url)}</span></td>` +
    `<td><span class="snum">${r.site.found}/${r.site.total}</span> ${esc(r.site.levelName)}</td>` +
    `<td><span class="snum">${r.docs.found}/${r.docs.total}</span> ${esc(r.docs.levelName)}</td></tr>`).join('\n')}
</tbody></table></details>`;
}

function staticBoard(data) {
  const when = scanDate(data);
  // Ranked the way the board opens: checks found on the website view, not
  // Cloudflare's level (see scoredCount above and axbeat.html's own sorted()):
  // the row shows a checks-found count, so it has to sort on that count or a
  // 4/16 could sit under a 3/16 with nothing on the page explaining why. Ties
  // broken on value secured.
  const list = [...data.rows].sort((a, b) => (scoredCount(b.site).found - scoredCount(a.site).found) || (a.tvs - b.tvs));
  // Rank moves, the same triangles the interactive board draws after each
  // score (moveMark() in axbeat.html), each against its own view's ranking.
  const prevWhen = data.prev && new Date(data.prev.scannedAt).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'short', timeZone: 'UTC' });
  const now = Object.fromEntries(VIEWS.map((v) => [v, ranked(data.rows, v)]));
  const move = (r, view) => {
    if (!data.prev) return '';
    const w = r.was?.[view];
    if (!w) return ' <span class="mv mv-new">new</span>';
    const d = w.r - now[view][r.slug].r;
    if (!d) return '';
    return ` <span class="mv ${d > 0 ? 'mv-up' : 'mv-down'}" aria-hidden="true">${d > 0 ? '▲' : '▼'}${Math.abs(d)}</span>` +
      `<span class="sr">, ${d > 0 ? 'up' : 'down'} ${Math.abs(d)} place${Math.abs(d) === 1 ? '' : 's'} since ${esc(prevWhen)}</span>`;
  };

  // Kept in sync by hand with hero()'s own frontloaded copy in axbeat.html
  // (there is no JS here to share it with): eyebrow text, the lede, and the
  // one "how it works" fact (what the scan checks, and that onchain AX is a
  // separate, unshipped measure). hero() tucks that fact behind "How it
  // works"; a disclosure with no JS to open it would just be permanently
  // missing copy, so the no-JS page states it plainly and stops.
  return `<div class="pad pad-hero">
<div>
<p class="eyebrowrow"><span class="eyebrow">Agent Experience</span></p>
<h1 class="display">How <em>agent friendly</em> is your Layer 2?</h1>
<p class="lede">L2Beat ranks security. AXBeat ranks agent experience (AX), how well AI can read a protocol’s website and docs on behalf of a user.</p>
<p class="caveat">We run the <a href="https://blog.cloudflare.com/agent-readiness/" rel="noopener">Cloudflare agent-readiness scanner</a> on a protocol’s website and docs. It checks that signposts for agents exist, not whether the content is correct. Onchain AX, how well an agent can take onchain actions, is TBD.</p>
<p class="caveat"><a href="https://moochagency.substack.com/p/ax-ux-for-the-other-half-of-the-web" rel="noopener">What is AX?</a> Our essay on agent experience, and why we built AXBeat.</p>
</div>
<div class="tablewrap"><table class="board">
<caption class="sr">The top ${data.rows.length} Layer 2s by value secured, with how many of Cloudflare's scored agent-readiness checks each passed for their website and their docs, scanned ${esc(when)}.</caption>
<thead><tr><th scope="col">#</th><th scope="col">Chain</th><th scope="col">Website score</th><th scope="col">Docs score</th></tr></thead>
<tbody>
${list.map((r, i) => {
  const site = scoredCount(r.site);
  const docs = scoredCount(r.docs);
  // The id is the row's link target (see slugFrom), so /axbeat#<slug> lands
  // on the right row here too, where there is no JS to open anything.
  return `<tr id="${esc(r.slug)}"><td class="rank">${i + 1}</td>` +
    `<td><span class="chainname"><img class="chainlogo" src="${esc(r.logo)}" alt="" width="20" height="20" loading="lazy">` +
    `<span class="brand">${esc(r.name)}</span></span><span class="brandurl">${esc(r.site.url)}</span></td>` +
    `<td><span class="snum">${site.found}/${site.total}</span>${move(r, 'site')} ${esc(r.site.levelName || LEVEL_NAME[r.site.level])}</td>` +
    `<td><span class="snum">${docs.found}/${docs.total}</span>${move(r, 'docs')} ${esc(r.docs.levelName || LEVEL_NAME[r.docs.level])}</td></tr>`;
}).join('\n')}
</tbody></table></div>${archivedBoard(data.archived)}
<aside class="askband"><div><p class="askband-h">Get the full report</p><p>Get the full AXBeat report for your L2 with what to fix first.</p></div><a class="pill" href="mailto:hey@mooch.agency?subject=AXBeat%3A%20report%20request">Get your report <span class="arrow" aria-hidden="true">→</span></a></aside>
<p class="boardfoot"><a class="secondary" href="/ax-sprint">Talk to us about fixing your AX</a></p>
</div>`;
}

// ---------------------------------------------------------------------------
// Checking what is already baked. Runs with no scan present, which is the point:
// CI has this repo and nothing else.
// ---------------------------------------------------------------------------
function readBaked(file = PAGE) {
  if (!existsSync(file)) die(`${path.relative(ROOT, file)} does not exist`);
  const html = readFileSync(file, 'utf8');
  const start = html.indexOf(OPEN);
  if (start === -1) die(`${path.relative(ROOT, file)} has no baked scan block`);
  const from = start + OPEN.length;
  const end = html.indexOf(CLOSE, from);
  if (end === -1) die('the baked scan block is not closed');
  try {
    return { html, data: JSON.parse(html.slice(from, end)) };
  } catch (e) {
    return die(`the baked scan block is not valid JSON: ${e.message}`);
  }
}

function check() {
  const { html, data } = readBaked();
  const problems = [];
  const want = (cond, msg) => { if (!cond) problems.push(msg); };

  const nav = NAV_DATE.exec(html);
  if (!nav) problems.push('the nav has no scan date slot');
  else if (nav[2] !== navDate(data)) {
    problems.push(`the nav says "${nav[2]}" but the baked scan is "${navDate(data)}": rebuild with pnpm axbeat:build`);
  }

  // The static board has to still be the board. Regenerating it from the baked
  // data and comparing is the only check that catches the failure that matters:
  // a page whose visible-without-JS scores no longer match the scores it ships.
  const sFrom = html.indexOf(STATIC_OPEN);
  const sTo = html.indexOf(STATIC_CLOSE);
  if (sFrom === -1 || sTo === -1) {
    problems.push('the static-board markers are missing');
  } else if (Array.isArray(data.rows) && data.rows.length && data.rows.every((r) => r.site && r.docs)) {
    const have = html.slice(sFrom + STATIC_OPEN.length, sTo).trim();
    if (have !== staticBoard(data).trim()) {
      problems.push('the no-JavaScript board does not match the baked data: rebuild with pnpm axbeat:build');
    }
  }

  want(typeof data.scannedAt === 'string' && !Number.isNaN(Date.parse(data.scannedAt)),
    'scannedAt is missing or not a date');
  want(Array.isArray(data.rows) && data.rows.length > 0, 'no rows');

  for (const r of data.rows || []) {
    for (const view of ['site', 'docs']) {
      const h = r[view];
      if (!h) { problems.push(`${r.name}: no ${view} host`); continue; }
      want(Number.isInteger(h.level) && h.level >= 0 && h.level <= 5,
        `${r.name} ${view}: level ${h.level} is outside 0-5`);
      want(h.checks && Object.keys(h.checks).length > 0, `${r.name} ${view}: no checks`);
      // A held row must never have reached the page. This is the same gate as
      // the build, asserted against what actually shipped.
      const unable = Object.entries(h.checks || {}).filter(([, c]) => c.s === 'unableToCheck');
      want(unable.length === 0,
        `${r.name} ${view}: shipped with unableToCheck on ${unable.map(([k]) => k).join(', ')}`);
      // notChecked not covered by a hand waiver for this scan's date is capped at
      // MAX_NOT_CHECKED per host, the same rule autoNotChecked applies after the
      // waivers in build().
      const waivers = JSON.parse(readFileSync(OVERLAY, 'utf8')).notChecked || [];
      const auto = Object.keys(h.checks || {})
        .filter((k) => h.checks[k].s === 'notChecked' && !waived(waivers, data.scannedAt, r.name, k));
      want(auto.length <= MAX_NOT_CHECKED,
        `${r.name} ${view}: ${auto.length} unwaived checks are notChecked (more than ${MAX_NOT_CHECKED})`);
      want(typeof h.url === 'string' && h.url.length > 0, `${r.name} ${view}: no host`);
    }
  }

  // Row links (see slugFrom): each row carries its own, it is the one its display
  // name produces, and no two rows share one, or a link sent to one chain would
  // open another chain's row or none at all.
  for (const r of data.rows || []) {
    want(typeof r.slug === 'string' && r.slug === slugFrom(r.name) && r.slug.length > 0,
      `${r.name}: row link "#${r.slug}" is not the one its name produces ("#${slugFrom(r.name)}")`);
  }
  const clash = slugClash(data.rows || []);
  want(clash === null, `two chains share the row link #${clash}`);

  // Archived rows (see archivedFrom): well formed, never also ranked, counts
  // that a scored total could produce, and scores no newer than the board.
  if (data.archived !== undefined) {
    want(Array.isArray(data.archived) && data.archived.length > 0, 'archived must be a non-empty list or absent');
    const ranked = new Set((data.rows || []).map((r) => r.slug));
    for (const a of data.archived || []) {
      want(typeof a.slug === 'string' && a.slug === slugFrom(a.name || ''),
        `archived ${a.name}: row link "#${a.slug}" is not the one its name produces`);
      want(!ranked.has(a.slug), `${a.name} is both on the board and archived`);
      want(/^\d{4}-\d{2}-\d{2}$/.test(a.on || ''), `archived ${a.name}: "on" is not a date`);
      want(typeof a.note === 'string' && a.note.length > 0, `archived ${a.name}: no note`);
      want(typeof a.logo === 'string' && a.logo.length > 0, `archived ${a.name}: no logo`);
      want(!Number.isNaN(Date.parse(a.scannedAt)) && Date.parse(a.scannedAt) <= Date.parse(data.scannedAt),
        `archived ${a.name}: scannedAt ${a.scannedAt} is missing or after this scan`);
      for (const view of VIEWS) {
        const v = a[view];
        want(v && Object.keys(v).sort().join() === 'found,levelName,total,url' &&
          Number.isInteger(v.found) && Number.isInteger(v.total) && v.found >= 0 && v.found <= v.total &&
          typeof v.url === 'string' && v.url.length > 0,
          `archived ${a.name} ${view}: ${JSON.stringify(v)} is not { url, found, total, levelName }`);
      }
    }
    const allClash = slugClash([...(data.rows || []), ...(data.archived || [])]);
    want(allClash === null, `two chains share the row link #${allClash}`);
  }

  // Rank moves (see movesFrom). The previous board is not in this repo's CI, so
  // the ranks cannot be re-derived; what can be asserted is that the block is
  // well formed, dated before this scan, and that no two chains claim the same
  // previous rank on one view.
  //   - prev is exactly { scannedAt, count }, dated before this scan
  //   - every row has `was`: null (new since then) or { site, docs }, each
  //     exactly { r, f } integers, r within 1..count, f within 0..that host's
  //     own scored total
  //   - no two chains share a previous rank on one view
  //   - the previous ranks agree with the previous checks found: a chain that
  //     had more checks cannot sit below one that had fewer, which is the
  //     ordering ranked() applies and the one thing a hand edit would break
  //   - the page and this file still agree on the ordering they rank by
  if (data.prev !== undefined) {
    const P = data.prev;
    want(P && typeof P === 'object' && Object.keys(P).sort().join() === 'count,scannedAt',
      'prev must be exactly { scannedAt, count }');
    want(typeof P?.scannedAt === 'string' && Date.parse(P.scannedAt) < Date.parse(data.scannedAt),
      `prev.scannedAt (${P?.scannedAt}) is missing or not before this scan`);
    want(Number.isInteger(P?.count) && P.count > 0, `prev.count (${P?.count}) is not a positive integer`);
    want((data.rows || []).some((r) => r.was !== null), 'no row was on the previous board');
    for (const view of VIEWS) {
      const seen = new Map();
      for (const r of data.rows || []) {
        if (r.was === null) continue;
        want(r.was && typeof r.was === 'object' && Object.keys(r.was).sort().join() === 'docs,site',
          `${r.name}: was must be null or exactly { site, docs }`);
        const w = r.was?.[view];
        const total = r[view] ? scoredCount(r[view]).total : 0;
        const ok = w && Object.keys(w).sort().join() === 'f,r' &&
          Number.isInteger(w.r) && w.r >= 1 && w.r <= (P?.count ?? 0) &&
          Number.isInteger(w.f) && w.f >= 0 && w.f <= total;
        want(ok, `${r.name} ${view}: previous rank ${JSON.stringify(w)} is not { r: 1..${P?.count}, f: 0..${total} }`);
        if (!ok) continue;
        want(!seen.has(w.r), `${view}: ${r.name} and ${seen.get(w.r)} both claim previous rank ${w.r}`);
        seen.set(w.r, r.name);
      }
      const prior = (data.rows || []).filter((r) => r.was?.[view]).map((r) => ({ n: r.name, ...r.was[view] }))
        .sort((a, b) => a.r - b.r);
      for (let i = 1; i < prior.length; i++) {
        want(prior[i].f <= prior[i - 1].f,
          `${view}: ${prior[i].n} was ranked ${prior[i].r} with ${prior[i].f} checks, below ` +
          `${prior[i - 1].n} at ${prior[i - 1].r} with ${prior[i - 1].f}: previous ranks and checks disagree`);
      }
    }
    // Moves are computed against this file's ranked() at bake time and against
    // sorted() in the page at render time. If either ordering changes alone, the
    // triangles silently measure against a different board, so pin the page's.
    want(html.includes('var d = foundCount(viewOf(b, view)) - foundCount(viewOf(a, view));\n    return d || a.tvs - b.tvs;'),
      "axbeat.html's sorted() no longer ranks on checks found then value secured; " +
      'update ranked() in scripts/axbeat-data.mjs to match, or the rank moves are wrong');
  } else {
    want((data.rows || []).every((r) => r.was === undefined), 'rows carry previous ranks but there is no prev block');
  }

  // The AI access policy is derived at build time from a check message, so it is
  // the one baked field that could silently go stale against its own row. Both
  // halves are asserted: the value is one the column can render, and it still
  // agrees with the check it was read from.
  for (const r of data.rows || []) {
    for (const view of ['site', 'docs']) {
      const h = r[view];
      if (!h) continue;
      want(h.ai === null || AI_POLICIES.includes(h.ai),
        `${r.name} ${view}: AI access policy "${h.ai}" is not one of ${AI_POLICIES.join(', ')}`);
      const rules = h.checks?.robotsTxtAiRules;
      if (!rules) continue;
      // Same verdict the build would reach, including its refusal to guess: a
      // message neither of them recognises has to be null here, never a default.
      const expect = policyFromMessage(rules.m);
      want(h.ai === expect,
        `${r.name} ${view}: AI access policy is "${h.ai}" but the check message reads "${expect}"`);
    }
  }

  // The panel's status value (checks[key].v) is derived the same way the AI
  // policy is, so it gets the same two-part check: it is a shape the panel can
  // print, and it still agrees with the message it was read from. The fetch
  // evidence itself is never baked, so an HTTP_STATUS_KEYS value cannot be
  // re-derived from the block; what can be asserted is the invariant that
  // matters, which is that a code never appears against a failed check. A
  // failed check carries the word its message implies instead, so that half
  // is re-derived in full.
  for (const r of data.rows || []) {
    for (const view of ['site', 'docs']) {
      const h = r[view];
      if (!h) continue;
      for (const [key, c] of Object.entries(h.checks || {})) {
        // A waived check (applyNotChecked) has no answer to verify; the waiver
        // itself is asserted above, so here it only has to carry the fixed word.
        if (c.s === 'notChecked') {
          want(c.v === 'not checked', `${r.name} ${view} ${key}: notChecked but its panel value is "${c.v}"`);
          continue;
        }
        if (HTTP_STATUS_KEYS.has(key)) {
          // No value: the build could not read one (noValue). A message this file
          // can word must carry its word, so null is only allowed without one.
          if (c.v === null && (c.s === 'pass' || fail2xxWord(c.m) === null)) continue;
          if (c.s === 'pass') {
            want(/^2\d\d$/.test(c.v || ''),
              `${r.name} ${view} ${key}: check passed but its panel value "${c.v}" is not a 2xx status`);
          } else {
            // A failed check shows either the code that failed it, or, when
            // its own target answered 2xx, the word its message implies. It
            // must never show a 2xx code: that reads as a pass.
            const word = fail2xxWord(c.m);
            want(!/^2\d\d$/.test(c.v || ''),
              `${r.name} ${view} ${key}: check failed but its panel value "${c.v}" is a 2xx status, ` +
              'which reads as a pass under Missing');
            want(/^\d{3}$/.test(c.v || '') || (word !== null && c.v === word),
              `${r.name} ${view} ${key}: panel value "${c.v}" is neither a status code nor the word ` +
              `its message implies ("${word}"): "${c.m}"`);
          }
        } else if (WORD_RULES[key]) {
          const expect = wordFrom(key, c.m);
          want(c.v === expect,
            `${r.name} ${view} ${key}: panel value is "${c.v}" but the check message reads "${expect}"`);
        }
      }
    }
  }

  // Every count in the body derives from the data, but the meta description and
  // the share card are hand-written and cannot. The description at least says a
  // number out loud, so check it still matches. A re-scan that changes the field
  // size should not leave the search result claiming the old one.
  const desc = /<meta name="description" content="([^"]*)"/.exec(html);
  const claimed = desc && /\btop (\d+)\b/i.exec(desc[1]);
  if (claimed && Array.isArray(data.rows) && Number(claimed[1]) !== data.rows.length) {
    problems.push(
      `the meta description says "top ${claimed[1]}" but the board has ${data.rows.length} chains ` +
      '(update the description, the og:description, the twitter:description and the share card)'
    );
  }

  if (problems.length) {
    console.error(`axbeat-data --check: ${problems.length} problem(s)`);
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  console.log(`axbeat-data --check: ${data.rows.length} chains, scanned ${data.scannedAt.slice(0, 10)}, AI policies consistent. PASS`);
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------
if (CHECK) {
  check();
} else {
  const scanPath = resolveScan(scanArg);
  if (!scanPath) {
    die(
      'no scan found. Pass the ax-audit checkout, e.g. pnpm axbeat:build ../ax-audit\n' +
      '  (clone github.com/mooch-agency/ax-audit next to this repo, and `git pull` it first:\n' +
      '   the weekly scan commits straight to main, so a stale clone rebuilds a stale board)'
    );
  }
  const { html: page } = readBaked();
  const prevData = PREV_ARG ? readBaked(path.resolve(ROOT, PREV_ARG)).data : readBaked().data;
  const data = movesFrom(build(scanPath, prevData), prevData);

  if (!NAV_DATE.test(page)) die('axbeat.html has no scan date slot in the nav');
  const html = page.replace(NAV_DATE, `$1${navDate(data)}$3`);

  // The static board first, so the offsets of the data block are still valid
  // when we splice it. Both are written in one pass: a page carrying a new scan
  // with last week's static table would be worse than either alone.
  const sFrom = html.indexOf(STATIC_OPEN);
  const sTo = html.indexOf(STATIC_CLOSE);
  if (sFrom === -1 || sTo === -1) die('axbeat.html has no static-board markers');
  const withStatic =
    html.slice(0, sFrom + STATIC_OPEN.length) + '\n' + staticBoard(data) + '\n' + html.slice(sTo);

  const start = withStatic.indexOf(OPEN) + OPEN.length;
  const end = withStatic.indexOf(CLOSE, start);
  writeFileSync(PAGE, withStatic.slice(0, start) + JSON.stringify(data) + withStatic.slice(end));
  // Keep md/axbeat.md (the Markdown copy agents get) in step with the bake.
  writeMarkdown();
  if (unreadable.length) {
    console.warn(`axbeat-data: UNREADABLE: ${unreadable.length} value(s) baked with no tag. Scores are not affected; add a rule for each:`);
    for (const u of unreadable) console.warn(`  ${u}`);
  }
  const levels = data.rows.flatMap((r) => [r.site.level, r.docs.level]);
  console.log(
    `axbeat-data: baked ${data.rows.length} chains (${levels.length} hosts) from ${path.relative(ROOT, scanPath)}\n` +
    `  scanned ${data.scannedAt.slice(0, 10)}, levels ${Math.min(...levels)}-${Math.max(...levels)}, ` +
    `AI access policy read on ${data.rows.flatMap((r) => [r.site, r.docs]).filter((h) => h.ai).length} hosts`
  );
}

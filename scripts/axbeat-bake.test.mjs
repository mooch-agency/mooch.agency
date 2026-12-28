// Regression, 28 Dec 2026: Cloudflare worded one failure on Base's website in a
// way the bake had not seen, and that one tag stopped all 44 rows publishing.
// Unknown wording must bake, with no tag and the same score, and pass --check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function baked(dir) {
  const html = readFileSync(path.join(dir, 'axbeat.html'), 'utf8');
  const open = '<script type="application/json" id="scan">';
  const from = html.indexOf(open) + open.length;
  return JSON.parse(html.slice(from, html.indexOf('</script>', from)));
}

// A throwaway copy of the site (the bake writes to its own root) and a scan made
// from the board on the page, one day later, with each check's evidence faked
// from its baked value. `edit` changes the scan before it is baked.
function bake(edit) {
  const dir = mkdtempSync(path.join(tmpdir(), 'axbeat-bake-'));
  const site = path.join(dir, 'site');
  cpSync(root, site, {
    recursive: true,
    filter: (f) => !/[\\/](node_modules|\.git|mooch-cards|audit|fonts)$/.test(f),
  });
  // markdown-pages.mjs imports cheerio.
  symlinkSync(path.join(root, 'node_modules'), path.join(site, 'node_modules'));

  const board = baked(site);
  const overlay = JSON.parse(readFileSync(path.join(site, 'scripts', 'axbeat-chains.json'), 'utf8')).chains;
  const PATHS = {
    robotsTxt: '/robots.txt', sitemap: '/sitemap.xml', apiCatalog: '/.well-known/api-catalog', authMd: '/auth.md',
    mcpServerCard: '/.well-known/mcp', a2aAgentCard: '/.well-known/agent-card.json', agentSkills: '/.well-known/agent-skills',
    oauthDiscovery: '/.well-known/openid-configuration', oauthProtectedResource: '/.well-known/oauth-protected-resource',
    ard: '/.well-known/ai-catalog.json', personalAgentProtocol: '/.well-known/poppy.json', searchForAgents: '/.well-known/search?q=a',
  };
  const targets = [];
  const results = [];
  for (const [brand, e] of Object.entries(overlay)) {
    const row = board.rows.find((r) => r.name === (e.name || brand));
    if (!row) continue;
    for (const [role, view] of [['apex', 'site'], ['docs', 'docs']]) {
      const h = row[view];
      const url = `https://${h.url}`;
      const cat = {};
      for (const [k, c] of Object.entries(h.checks)) {
        cat[k] = {
          status: c.s === 'notChecked' ? 'unableToCheck' : c.s,
          message: c.m,
          evidence: PATHS[k] ? [{ request: { url: url + PATHS[k] }, response: { status: /^\d+$/.test(c.v) ? Number(c.v) : 200 } }] : [],
        };
      }
      targets.push({ label: `${brand} (${role})`, brand, role, url, rank: row.tvs });
      results.push({
        label: `${brand} (${role})`, url, platform: h.platform.detected, scannedAt: h.scannedAt,
        agentReadiness: { level: h.level, levelName: h.levelName, checks: { botAccessControl: cat } },
      });
    }
  }
  const scan = {
    scannedAt: new Date(Date.parse(board.scannedAt) + 864e5).toISOString(),
    targetsFile: 'targets/t.json', results,
  };
  edit?.(scan);
  const audit = path.join(dir, 'audit');
  mkdirSync(path.join(audit, 'results'), { recursive: true });
  mkdirSync(path.join(audit, 'targets'));
  writeFileSync(path.join(audit, 'targets', 't.json'), JSON.stringify({ targets }));
  writeFileSync(path.join(audit, 'results', 'l2-top22-latest.json'), JSON.stringify(scan));
  const run = (...a) => spawnSync(process.execPath, [path.join(site, 'scripts', 'axbeat-data.mjs'), ...a], { cwd: site, encoding: 'utf8' });
  const build = run(audit);
  return { build, check: build.status === 0 ? run('--check') : null, before: board, after: () => baked(site) };
}

const checksOf = (scan, i) => scan.results[i].agentReadiness.checks.botAccessControl;

test('a scan in wording the bake knows leaves no value unreadable', () => {
  const r = bake();
  assert.equal(r.build.status, 0, r.build.stderr);
  assert.doesNotMatch(r.build.stderr, /UNREADABLE/);
  assert.equal(r.check.status, 0, r.check.stderr);
});

test('unknown wording publishes with no tag and does not move the status', () => {
  let brand;
  const odd = 'Zorble quux, a sentence Cloudflare has never used';
  const r = bake((scan) => {
    brand = scan.results[0].label.replace(' (apex)', '');
    const c = checksOf(scan, 0);
    Object.assign(c.a2aAgentCard, { status: 'fail', message: odd });
    c.a2aAgentCard.evidence[0].response.status = 200;
    c.robotsTxtAiRules.message = odd;
    c.linkHeaders.message = odd;
    c.apiCatalog.evidence = [];
  });
  assert.equal(r.build.status, 0, r.build.stderr);
  assert.match(r.build.stderr, /UNREADABLE: 4 value/);
  assert.equal(r.check.status, 0, r.check.stderr);
  const find = (d) => d.rows.find((x) => x.name === brand || x.tvs === 1).site;
  const was = find(r.before);
  const now = find(r.after());
  assert.equal(now.ai, null);
  for (const k of ['a2aAgentCard', 'robotsTxtAiRules', 'linkHeaders', 'apiCatalog']) assert.equal(now.checks[k].v, null, k);
  assert.equal(now.checks.a2aAgentCard.s, 'fail');
  for (const k of ['robotsTxtAiRules', 'linkHeaders', 'apiCatalog']) assert.equal(now.checks[k].s, was.checks[k].s, k);
});

test('a fail with known wording but no fetch of its own path bakes its word', () => {
  const r = bake((scan) => {
    const c = checksOf(scan, 0).a2aAgentCard;
    Object.assign(c, { status: 'fail', message: 'Invalid A2A Agent Card: no name', evidence: [] });
  });
  assert.equal(r.build.status, 0, r.build.stderr);
  assert.equal(r.check.status, 0, r.check.stderr);
});

test('a host Cloudflare could not scan still holds the board', () => {
  const r = bake((scan) => { scan.results[0].error = 'poll failed (HTTP 500)'; });
  assert.equal(r.build.status, 2);
});

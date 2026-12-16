#!/usr/bin/env node
// ---------------------------------------------------------------------------
// ai-catalog.mjs: write .well-known/ai-catalog.json from the skills index.
//
// The ARD capability manifest (Agentic Resource Discovery) is one of the 18
// agent-readiness checks AXBeat scores, so mooch.agency publishes one. Its
// entries are the skills we already vendor in .well-known/agent-skills/,
// read straight off index.json, so a skill added with `pnpm skills:sync`
// cannot be missing here: `--check` (in ci:check) fails on any drift.
//
// The shape matches what Cloudflare's scanner accepts (specVersion, host,
// entries with a urn:air identifier, displayName, type, url, description and
// 2 to 5 representativeQueries). The queries are ours, one pair per skill,
// written from the skill's own description; a skill without a pair fails the
// build rather than shipping a guess.
//
//   node scripts/ai-catalog.mjs           # write
//   node scripts/ai-catalog.mjs --check   # fail if the committed file is stale
// ---------------------------------------------------------------------------

import { readFileSync, writeFileSync } from 'node:fs';

const ORIGIN = 'https://mooch.agency';
const INDEX = '.well-known/agent-skills/index.json';
const OUT = '.well-known/ai-catalog.json';

const QUERIES = {
  'baby-app': ['Prototype this UI idea before we build it', 'Spin up a throwaway design spike'],
  'content-audit': ['Run a content audit on example.com', 'Find broken links and contradictions on this site'],
  deslop: ['Remove the AI tells from this draft', 'De-slop this paragraph'],
  'pre-launch-website-check': ['Run a pre-launch check on my site', 'Audit this site before launch'],
  'save-to-reading': ['Save this article to my reading list', 'Add this link to my Reading database'],
  soundlikeme: ['Make this draft sound like me', 'Learn my writing voice'],
  vl: ['Keep your answers short', 'Switch to low-verbosity mode'],
  'which-artifact': ['Which artifact type should I use for this?', 'Should this be a doc, a deck or a page?'],
};

const TYPES = { 'skill-md': 'application/agent-skills+md', archive: 'application/agent-skills+gzip' };

export function build(index) {
  const entries = index.skills.map((s) => {
    const queries = QUERIES[s.name];
    if (!queries) throw new Error(`ai-catalog: no representativeQueries for skill "${s.name}"; add a pair to QUERIES`);
    const type = TYPES[s.type];
    if (!type) throw new Error(`ai-catalog: unknown skill type "${s.type}" for "${s.name}"`);
    return {
      identifier: `urn:air:mooch.agency:skill:${s.name}`,
      displayName: s.name,
      type,
      url: ORIGIN + s.url,
      description: s.description,
      representativeQueries: queries,
    };
  });
  const catalog = { specVersion: '1.0', host: { displayName: 'Mooch', identifier: 'did:web:mooch.agency' }, entries };
  return JSON.stringify(catalog, null, 2) + '\n';
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const want = build(JSON.parse(readFileSync(INDEX, 'utf8')));
  if (process.argv.includes('--check')) {
    let have = '';
    try { have = readFileSync(OUT, 'utf8'); } catch { /* missing counts as stale */ }
    if (have !== want) {
      console.error(`ai-catalog: ${OUT} is stale. Run: node scripts/ai-catalog.mjs`);
      process.exit(1);
    }
    console.log(`ai-catalog: ${OUT} matches ${INDEX}`);
  } else {
    writeFileSync(OUT, want);
    console.log(`ai-catalog: wrote ${OUT}`);
  }
}

// The replies five endpoints send their pages, shared by two suites so they
// cannot drift apart. Not a test file itself: `pnpm test` only runs
// *.test.mjs.
//
//   - scripts/api-*.test.mjs feed each endpoint the upstream side (model
//     deltas, OpenSea or Notion data) and assert it answers exactly the reply
//     here.
//   - e2e/tools.spec.mjs serves the same reply to the page and asserts the
//     page renders it.
//
// So when an endpoint changes what it sends, its unit test fails until this
// file changes, and the smoke tests then show whether the page still copes.
// (audit has no unit tests yet; its smoke fakes are still written by hand.)

// --- /api/rewrite (paulgraham.html): one SSE stream over fetch -------------
export const rewrite = {
  // What the model streams...
  deltas: ['Startups ', 'win big.'],
  // ...and what the endpoint streams the page for it.
  stream: 'data: "Startups "\n\ndata: "win big."\n\nevent: done\ndata: end\n\n',
  // The 429 body; the page shows it as the reason.
  rateLimited: 'Slow down a moment, then try again.',
};

// --- /api/say-less (say-less.html): two arms over one EventSource ----------
export const sayLess = {
  question: 'Why is the sky blue?',
  // What each arm's model streams...
  deltas: { default: ['A long plain answer, ', 'padded out.'], sayless: ['Short.'] },
  // ...and the data events the endpoint sends for them. On the wire the two
  // arms interleave in whatever order their streams arrive (the page keys on
  // `arm`), so the unit test compares each arm's events in order and the
  // smoke test serves one valid interleaving: this one.
  events: [
    { arm: 'default', delta: 'A long plain answer, ' },
    { arm: 'default', delta: 'padded out.' },
    { arm: 'default', done: true, words: 6 },
    { arm: 'sayless', delta: 'Short.' },
    { arm: 'sayless', done: true, words: 1 },
  ],
};

// --- /api/creditcards-stats (creditcards.html): JSON, edge-cached ----------
export const creditcardsStats = {
  // OpenSea's two replies, trimmed to the fields the endpoint reads...
  collection: { total_supply: 80000, pricing_currencies: { listing_currency: { usd_price: '3000' } } },
  stats: { total: { floor_price: 0.0123, num_owners: 11111 } },
  // ...and the endpoint's reply for them, less `updatedAt` (the time of the
  // call). floorUsd is 0.0123 x 3000, rounded.
  reply: { floorEth: 0.0123, floorUsd: 37, supply: 80000, owners: 11111 },
  outage: { status: 502, body: { error: 'Stats unavailable.' } },
};

// --- /api/copy-count (state.js on the prompt pages): JSON, Notion-backed ---
export const copyCount = {
  slug: 'deslop',
  // The count Notion holds: GET answers { count }, POST { count: count + 1 }.
  count: 42,
  outage: { status: 502, body: { error: 'Copy count unavailable.' } },
};

// --- /api/axbeat-lead (axbeat.html): JSON, Notion-backed -------------------
// A reply that depends on the address carries that address, so the unit test
// sends it and the smoke test types it: the page is shown exactly what the
// endpoint answers for what a visitor entered.
export const axbeatLead = {
  // An address every check passes.
  email: 'dev@base.org',
  // A stored row: the lead id is built from the page's idempotency key.
  sent: (key) => ({ ok: true, leadId: `axb_${key}` }),
  // The addresses the endpoint turns away, one per check, in the order it
  // runs them. The page must key its copy on `error`, which is "email" for
  // all three; `reason` only names the check, for analytics. Keying on
  // reason first sent every one of these to the "didn't send on our end"
  // fallback, telling the visitor our side broke when their address did.
  rejected: {
    // Passes the page's own check (text either side of an @) but not the
    // endpoint's: a local part may not start with a dot.
    syntax: { email: '.dev@base.org', status: 400, body: { ok: false, error: 'email', reason: 'syntax' } },
    // Not a whole domain. Must not fall through to the blocklist's answer.
    domain: { email: 'dev@base', status: 400, body: { ok: false, error: 'email', reason: 'domain' } },
    // On Mailchecker's disposable-address list.
    blocklist: { email: 'dev@mailinator.com', status: 400, body: { ok: false, error: 'email', reason: 'blocklist' } },
    // A domain that takes no mail. The unit test fakes the DNS lookup to say
    // so for this domain alone; nothing ever resolves it.
    mx: { email: 'dev@no-mail.invalid', status: 400, body: { ok: false, error: 'email', reason: 'mx' } },
  },
  // Our side failing on an address that passed: Notion refused the write.
  storeFailure: { status: 502, body: { ok: false, error: 'store' } },
  // The same on a preview deployment, which holds no keys on purpose.
  previewFailure: { status: 502, body: { ok: false, error: 'store', reason: 'preview' } },
  // Over the per-IP cap of five a minute.
  rateLimited: { status: 429, body: { ok: false, error: 'rate' } },
  // Over the cap for one email domain, or for the whole day.
  dailyLimited: { status: 429, body: { ok: false, error: 'rate', reason: 'daily' } },
};

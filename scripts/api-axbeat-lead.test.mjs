// Tests for api/axbeat-lead.js, AXBeat's report request. They pin exactly
// what the endpoint answers for each address it stores or turns away, using
// the shared replies in scripts/api-replies.mjs that e2e/tools.spec.mjs serves
// the page. The page picks its copy from those bodies, so a change to what
// the endpoint sends fails here first and then shows in the smoke tests.
//
// Notion and the MX lookup are faked through module.exports.deps; nothing
// touches the network or DNS. Admission (method, origin, idempotent retry)
// is pinned in api-guard.test.mjs.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fakeReq, fakeRes, nextIp, forbidNetwork } from './api-fakes.mjs';
import { axbeatLead as REPLY } from './api-replies.mjs';

forbidNetwork();

delete process.env.AXBEAT_LEADS_KILL;
process.env.NOTION_TOKEN = 'test-token';

const { default: handler } = await import('../api/axbeat-lead.js');
const { deps } = handler;
const originals = { ...deps };

// The one domain the faked MX lookup says takes no mail: the shared mx
// rejection's. Every other domain passes, so no test needs real DNS.
const NO_MAIL = REPLY.rejected.mx.email.split('@')[1];

// Every row Notion was asked to create in the current test.
let created;
// Every alert email the handler asked to send in the current test.
let alerts;
beforeEach(() => {
  created = [];
  alerts = [];
  deps.sendAlert = async (msg) => { alerts.push(msg); return true; };
  deps.hasMailExchanger = async (domain) => domain !== NO_MAIL;
  deps.findLeadByAuditId = async () => null;
  deps.notion = async (_path, _method, body) => {
    created.push(body);
    return { id: 'page-1' };
  };
});
afterEach(() => { Object.assign(deps, originals); });

// The endpoint requires the board's own Origin.
const SITE = { origin: 'https://mooch.agency', host: 'mooch.agency' };
const KEY = 'unit-key-0001';

async function post(email, { ip = nextIp(), chain } = {}) {
  const res = fakeRes();
  const body = { email, idempotency_key: KEY };
  if (chain !== undefined) body.chain = chain;
  await handler(fakeReq({ ip, headers: SITE, body }), res);
  return res;
}

// The shared address is reused below, and each pass through the checks
// counts toward the endpoint's per-domain cap of 10 a day: these tests
// spend 9 of them. A new test that stores more should use its own domain.

test('an address every check passes is stored, and the reply carries its lead id', async () => {
  const res = await post(REPLY.email);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, REPLY.sent(KEY));
  assert.equal(created.length, 1);
  assert.equal(created[0].properties.Email.email, REPLY.email);
  // ...and emailed to us, carrying the lead itself.
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].subject, `AXBeat lead: ${REPLY.email}`);
  assert.match(alerts[0].text, new RegExp(`Email: ${REPLY.email}`));
  assert.match(alerts[0].text, /Notion: saved/);
});

for (const [reason, r] of Object.entries(REPLY.rejected)) {
  test(`a ${reason} rejection answers error "email" and stores nothing`, async () => {
    const res = await post(r.email);
    assert.equal(res.statusCode, r.status);
    assert.deepEqual(res.body, r.body);
    assert.equal(created.length, 0);
    assert.equal(alerts.length, 0);
  });
}

test("the opened row's chain names the alert and the Notion row", async () => {
  const res = await post('dev@chain-a.example', { chain: 'ADI Chain' });
  assert.equal(res.statusCode, 200);
  assert.equal(alerts[0].subject, 'AXBeat lead: ADI Chain, dev@chain-a.example');
  assert.match(alerts[0].text, /Chain: ADI Chain/);
  assert.equal(created[0].properties['Coverage note'].rich_text[0].text.content, 'AXBeat: ADI Chain report request');
});

test('a chain label that is not a plain name is dropped, and the lead still lands', async () => {
  const res = await post('dev@chain-b.example', { chain: '<script>x</script>' });
  assert.equal(res.statusCode, 200);
  assert.equal(alerts[0].subject, 'AXBeat lead: dev@chain-b.example');
  assert.match(alerts[0].text, /Chain: not given/);
  assert.equal(created[0].properties['Coverage note'].rich_text[0].text.content, 'AXBeat: full report request');
});

test('a Notion refusal still emails the lead, flagged NOT SAVED, and the visitor hears sent', async (t) => {
  t.mock.method(console, 'error', () => {});
  deps.notion = async () => { throw new Error('API token is invalid.'); };
  const res = await post(REPLY.email);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, REPLY.sent(KEY));
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].subject, /NOT SAVED/);
  assert.match(alerts[0].text, /API token is invalid/);
});

test('an alert failure on its own does not fail a lead Notion saved', async (t) => {
  t.mock.method(console, 'error', () => {});
  deps.sendAlert = async () => { throw new Error('Resend 401'); };
  const res = await post(REPLY.email);
  assert.equal(res.statusCode, 200);
  assert.equal(created.length, 1);
});

test('a Notion refusal with no alert either answers the store failure', async (t) => {
  // The handler logs the refusal; keep it out of the test output.
  t.mock.method(console, 'error', () => {});
  deps.notion = async () => { throw new Error('Notion said no'); };
  deps.sendAlert = async () => { throw new Error('Resend down'); };
  const res = await post(REPLY.email);
  assert.equal(res.statusCode, REPLY.storeFailure.status);
  assert.deepEqual(res.body, REPLY.storeFailure.body);
});

test('a sixth good request in a minute from one IP answers the rate reply', async () => {
  const ip = nextIp();
  for (let i = 0; i < 5; i++) assert.equal((await post(REPLY.email, { ip })).statusCode, 200);
  const res = await post(REPLY.email, { ip });
  assert.equal(res.statusCode, REPLY.rateLimited.status);
  assert.deepEqual(res.body, REPLY.rateLimited.body);
  assert.equal(created.length, 5);
});

test('a preview deployment says it is one when neither store takes the lead', async (t) => {
  t.mock.method(console, 'error', () => {});
  deps.notion = async () => { throw new Error('NOTION_TOKEN is not set'); };
  deps.sendAlert = async () => { throw new Error('RESEND_API_KEY not set'); };
  process.env.VERCEL_ENV = 'preview';
  t.after(() => { delete process.env.VERCEL_ENV; });
  const res = await post('dev@preview-test.xyz');
  assert.equal(res.statusCode, REPLY.previewFailure.status);
  assert.deepEqual(res.body, REPLY.previewFailure.body);
});

test('an eleventh request in a day for one domain answers the daily reply', async () => {
  let res;
  for (let i = 0; i < 11; i++) res = await post(`dev${i}@daily-cap-test.xyz`);
  assert.equal(created.length, 10);
  assert.equal(res.statusCode, REPLY.dailyLimited.status);
  assert.deepEqual(res.body, REPLY.dailyLimited.body);
});

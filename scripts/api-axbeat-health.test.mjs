// Tests for api/axbeat-health.js, the daily cron that checks the AXBeat lead
// form can still save a lead. Notion, Resend and the alert are faked through
// module.exports.deps; nothing touches the network.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fakeReq, fakeRes, forbidNetwork } from './api-fakes.mjs';

forbidNetwork();

process.env.CRON_SECRET = 'cron-test';
process.env.LEADS_ALERT_TO = 'alerts@example.com';

const { default: handler } = await import('../api/axbeat-health.js');
const { deps } = handler;
const originals = { ...deps };

let alerts;
beforeEach(() => {
  alerts = [];
  deps.notion = async () => ({ object: 'data_source' });
  deps.resendKeyOk = async () => true;
  deps.sendAlert = async (msg) => { alerts.push(msg); return true; };
});
afterEach(() => { Object.assign(deps, originals); });

async function run(auth = 'Bearer cron-test') {
  const res = fakeRes();
  await handler(fakeReq({ method: 'GET', headers: auth ? { authorization: auth } : {} }), res);
  return res;
}

test('refuses a caller without the cron secret, and checks nothing', async () => {
  let called = false;
  deps.notion = async () => { called = true; };
  assert.equal((await run(null)).statusCode, 401);
  assert.equal((await run('Bearer wrong')).statusCode, 401);
  assert.equal(called, false);
});

test('a healthy day answers 200 and sends nothing', async () => {
  const res = await run();
  assert.equal(res.statusCode, 200);
  assert.equal(alerts.length, 0);
});

test('a dead Notion token emails us and answers 500', async (t) => {
  t.mock.method(console, 'error', () => {});
  deps.notion = async () => { throw new Error('API token is invalid.'); };
  const res = await run();
  assert.equal(res.statusCode, 500);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].subject, 'AXBeat lead form is broken');
  assert.match(alerts[0].text, /Notion: cannot read Inbound Audit Leads \(API token is invalid\.\)/);
});

test('a dead Resend key is reported, and still answers 500 when the email cannot go', async (t) => {
  t.mock.method(console, 'error', () => {});
  deps.resendKeyOk = async () => false;
  deps.sendAlert = async () => { throw new Error('Resend 401'); };
  const res = await run();
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.alerted, false);
});

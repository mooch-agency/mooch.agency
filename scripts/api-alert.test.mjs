// Tests for api/_alert.js: the Resend call and the key check, with fetch faked.

import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.RESEND_API_KEY = 're_test';
process.env.LEADS_ALERT_TO = 'a@example.com, b@example.com';

const { sendAlert, resendKeyOk } = (await import('../api/_alert.js')).default;

const reply = (status, body) => async () => new Response(JSON.stringify(body), { status });

test('sendAlert posts plain text to every recipient', async () => {
  let sent;
  const fetchImpl = async (url, init) => { sent = { url, body: JSON.parse(init.body) }; return new Response('{"id":"x"}'); };
  assert.equal(await sendAlert({ subject: 's', text: 't' }, { fetchImpl }), true);
  assert.equal(sent.url, 'https://api.resend.com/emails');
  assert.deepEqual(sent.body.to, ['a@example.com', 'b@example.com']);
  assert.equal(sent.body.text, 't');
});

test('sendAlert throws on a Resend refusal', async () => {
  await assert.rejects(sendAlert({ subject: 's', text: 't' }, { fetchImpl: reply(403, { name: 'invalid_api_key' }) }), /Resend 403/);
});

test('resendKeyOk: full-access and live sending-only keys pass, anything else fails', async () => {
  assert.equal(await resendKeyOk({ fetchImpl: reply(200, { data: [] }) }), true);
  assert.equal(await resendKeyOk({ fetchImpl: reply(401, { name: 'restricted_api_key' }) }), true);
  assert.equal(await resendKeyOk({ fetchImpl: reply(401, { name: 'validation_error', message: 'API key is invalid' }) }), false);
  assert.equal(await resendKeyOk({ fetchImpl: reply(403, { name: 'restricted_api_key' }) }), false);
});

// Browser smoke tests for the pages that call an endpoint: does the page's
// own script still send the request, render the reply, and recover from a
// refusal? The HTML validator and axe never run a page's script, so a broken
// handler or a renamed element ships green without these.
//
// No network and no functions: the static site is served as files (as
// Vercel serves it, clean URLs), every request leaving localhost is
// aborted, and each /api/ call is answered by the test that expects it.
// For rewrite, say-less, creditcards-stats, copy-count and axbeat-lead the
// reply comes from scripts/api-replies.mjs, which those endpoints' unit tests
// assert they really send, so a change to what an endpoint sends shows up
// here. The audit fakes are hand-written from the endpoint code (no unit
// tests to share with yet) and can drift. Every happy path asserts its route
// was hit, so a page that silently stopped calling the API cannot pass.

// window: the get-the-prompt suite's addInitScript and evaluate callbacks run
// in the page, not in Node.
/* global window */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// As a namespace: the paulgraham block has its own rewrite() helper, which
// would shadow a bare `rewrite` import.
import * as REPLIES from '../scripts/api-replies.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test.beforeEach(async ({ context }) => {
  // Fonts, analytics and anything else off-site: never fetched.
  await context.route((url) => url.hostname !== 'localhost', (route) => route.abort());
  // An /api/ call no test answered fails like a dead network. Page routes
  // registered by a test take precedence over these context routes.
  await context.route('**/api/**', (route) => route.abort('failed'));
});

// Counts the requests a route answers, so a test can prove the page called.
// Awaited before navigation, so the route is in place when the page asks.
async function answer(page, pattern, reply) {
  const hits = [];
  await page.route(pattern, async (route) => {
    hits.push(route.request());
    const r = typeof reply === 'function' ? reply(route.request(), hits.length) : reply;
    await route.fulfill(r);
  });
  return hits;
}

const json = (obj, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(obj),
});
const sse = (events) => ({
  status: 200,
  contentType: 'text/event-stream; charset=utf-8',
  body: events.join(''),
});
const text = (body, status) => ({ status, contentType: 'text/plain', body });

// The baked number a page ships with, read from the file on disk, so a
// failure test can say "unchanged" without hard-coding today's bake.
function baked(file, re) {
  const m = fs.readFileSync(path.join(root, file), 'utf8').match(re);
  if (!m) throw new Error(`no baked value for ${re} in ${file}`);
  return m[1];
}

// --- /say-less: two arms over one EventSource (api/say-less.js) --------------

test.describe('say-less', () => {
  test.beforeEach(async ({ page }) => {
    // The adoption dialog opens on a second ask; keep it out of the way.
    await page.addInitScript(() => localStorage.setItem('sayless_intercept_done', '1'));
  });

  const answered = sse(REPLIES.sayLess.events.map((e) => `data: ${JSON.stringify(e)}\n\n`));
  const plainText = REPLIES.sayLess.deltas.default.join('');
  const terseText = REPLIES.sayLess.deltas.sayless.join('');

  async function ask(page, q) {
    await page.locator('#q').fill(q);
    await page.locator('#go').click();
  }

  test('an ask streams both answers and states the saving', async ({ page }) => {
    const hits = await answer(page, '**/api/say-less?*', answered);
    await page.goto('/say-less');
    await ask(page, REPLIES.sayLess.question);

    await expect(page.locator('#b')).toContainText(terseText);
    await expect(page.locator('#a')).toContainText(plainText);
    // 6 words against 1, from the shared done events.
    await expect(page.locator('#deltaNote')).toHaveText('83% shorter with Say Less.');
    expect(hits).toHaveLength(1);
    expect(new URL(hits[0].url()).searchParams.get('q')).toBe(REPLIES.sayLess.question);
  });

  test('a refused ask shows the page\'s own error and the next ask works', async ({ page }) => {
    let refuse = true;
    const hits = await answer(page, '**/api/say-less?*', () =>
      refuse ? text('Slow down a moment, then try again.', 429) : answered);
    await page.goto('/say-less');
    await ask(page, 'Why is the sky blue?');

    await expect(page.locator('#deltaNote')).toHaveText(
      'The stream dropped, or the demo hit its rate limit. Try again shortly.');
    await expect(page.locator('#go')).toHaveAttribute('aria-label', 'Ask');

    refuse = false;
    await ask(page, 'And the sea?');
    await expect(page.locator('#deltaNote')).toHaveText('83% shorter with Say Less.');
    expect(hits.length).toBeGreaterThanOrEqual(2);
  });
});

// --- /paulgraham: one SSE stream over fetch (api/rewrite.js) -----------------

test.describe('paulgraham', () => {
  const rewritten = sse([REPLIES.rewrite.stream]);
  const rewrittenText = REPLIES.rewrite.deltas.join('');

  async function rewrite(page) {
    await page.locator('#input').fill('It is frequently asserted that one should start small.');
    await page.locator('#rewrite').click();
  }

  test('a rewrite streams into the output and offers Copy', async ({ page }) => {
    const hits = await answer(page, '**/api/rewrite', rewritten);
    await page.goto('/paulgraham');
    await rewrite(page);

    await expect(page.locator('#output')).toHaveText(rewrittenText);
    await expect(page.locator('#copy')).toBeVisible();
    expect(hits).toHaveLength(1);
    expect(hits[0].method()).toBe('POST');
    expect(hits[0].postDataJSON()).toEqual({ text: 'It is frequently asserted that one should start small.' });
  });

  test('a refused rewrite shows the server\'s reason and the next one works', async ({ page }) => {
    let refuse = true;
    const hits = await answer(page, '**/api/rewrite', () =>
      refuse ? text(REPLIES.rewrite.rateLimited, 429) : rewritten);
    await page.goto('/paulgraham');
    await rewrite(page);

    await expect(page.locator('#err')).toHaveText(REPLIES.rewrite.rateLimited);
    await expect(page.locator('#rewrite')).toHaveText(/^Rewrite/);

    refuse = false;
    await rewrite(page);
    await expect(page.locator('#output')).toHaveText(rewrittenText);
    await expect(page.locator('#err')).toHaveText('');
    expect(hits).toHaveLength(2);
  });
});

// --- /creditcards: live stats nudge the baked ones (api/creditcards-stats.js)

test.describe('creditcards', () => {
  const stat = (page, key) => page.locator(`[data-stat="${key}"]`);

  test('live stats replace the baked numbers', async ({ page }) => {
    const hits = await answer(page, '**/api/creditcards-stats',
      json({ ...REPLIES.creditcardsStats.reply, updatedAt: '2026-12-01T00:00:00Z' }));
    await page.goto('/creditcards');

    // The page's formatting of the shared reply (0.0123, 37, 80000, 11111).

    await expect(stat(page, 'floorEth')).toHaveText('0.0123');
    await expect(stat(page, 'floorUsd')).toHaveText('37');
    await expect(stat(page, 'supply')).toHaveText('80,000');
    await expect(stat(page, 'owners')).toHaveText('11,111');
    expect(hits).toHaveLength(1);
  });

  test('a stats outage leaves the baked numbers in place', async ({ page }) => {
    const hits = await answer(page, '**/api/creditcards-stats',
      json(REPLIES.creditcardsStats.outage.body, REPLIES.creditcardsStats.outage.status));
    await page.goto('/creditcards');
    await expect.poll(() => hits.length).toBe(1);

    for (const key of ['floorEth', 'floorUsd', 'supply', 'owners']) {
      await expect(stat(page, key)).toHaveText(
        baked('creditcards.html', new RegExp(`data-stat="${key}">([^<]+)<`)));
    }
  });
});

// --- /ax-task-test: Mooch's offer page, and AXBeat's quiet line to it ----------

test.describe('ax task test', () => {
  test('the AX line under the board opens the offer page', async ({ page }) => {
    await page.goto('/axbeat');
    await page.getByRole('link', { name: /Talk to us about fixing your AX/ }).click();
    await expect(page).toHaveURL(/\/ax-task-test$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Fix your AX/);
  });

  test('each Book a call button reports where it was clicked', async ({ page }) => {
    await page.addInitScript(() => {
      window.__events = [];
      window.va = (type, e) => window.__events.push(e);
    });
    await page.goto('/ax-task-test');
    // Keep the test on the page: the call link opens cal.eu in a new tab.
    await page.evaluate(() => window.addEventListener('click', (e) => e.preventDefault()));
    const book = page.getByRole('link', { name: /Book a call/ });
    await expect(book).toHaveCount(2);
    await book.first().click();
    await book.last().click();
    const events = await page.evaluate(() =>
      window.__events.filter((e) => e && e.name === 'tasktest_book').map((e) => e.data.from));
    expect(events).toEqual(['hero', 'close']);
  });
});

// --- /axbeat: a row's report form (api/axbeat-lead.js) ------------------------

test.describe('axbeat', () => {
  const R = REPLIES.axbeatLead;
  // /axbeat#base opens Base's row on load (openFromHash), which builds its form.
  const form = (page) => page.locator('form.mail[data-chain="Base"]');
  // What the endpoint answers for a stored row, keyed on what the page sent.
  const sent = (req) => json(R.sent(req.postDataJSON().idempotency_key));

  async function request(page, email) {
    await form(page).locator('input').fill(email);
    await form(page).locator('button').click();
  }

  // The floating report card: never on landing, one ask on screen at a time.
  const card = (page) => page.locator('.rcard');
  const intoBoard = (page) => page.locator('#p-a tr.row').nth(7).evaluate((n) => n.scrollIntoView({ block: 'center', behavior: 'instant' }));

  test('the report card waits for the board, sends a request, and stays gone after', async ({ page }) => {
    const hits = await answer(page, '**/api/axbeat-lead', json({ ok: true }));
    await page.goto('/axbeat');
    await expect(card(page)).toBeHidden();
    await intoBoard(page);
    await expect(card(page)).toBeVisible();
    await card(page).getByRole('button', { name: /Get your report/ }).click();
    const field = card(page).getByLabel('Your work email');
    await expect(field).toBeFocused();
    await field.fill('sam@somechain.xyz');
    await card(page).getByRole('button', { name: /Get your report/ }).click();
    await expect(card(page)).toContainText('On its way to sam@somechain.xyz');
    await page.mouse.wheel(0, 200); // the confirmation stays put until it's closed
    await page.waitForTimeout(700);
    await expect(card(page)).toBeVisible();
    expect(hits).toHaveLength(1);
    expect(hits[0].postDataJSON()).toMatchObject({ email: 'sam@somechain.xyz', chain: '' });
    await page.reload();
    await intoBoard(page);
    await expect(card(page)).toHaveCount(0);
  });

  test('the report card gives way to the form under the board, and closes for good', async ({ page }) => {
    await page.goto('/axbeat');
    await intoBoard(page);
    await expect(card(page)).toBeVisible();
    await page.locator('.askband').scrollIntoViewIfNeeded();
    await expect(card(page)).toBeHidden();
    await intoBoard(page);
    await card(page).getByRole('button', { name: 'Close' }).click();
    await expect(card(page)).toBeHidden();
    await page.reload();
    await intoBoard(page);
    await expect(card(page)).toHaveCount(0);
  });

  test('the form under the board sends a request with no chain, and stays sent on the other view', async ({ page }) => {
    const hits = await answer(page, '**/api/axbeat-lead', json({ ok: true }));
    await page.goto('/axbeat');
    const ask = page.locator('.askband');
    await ask.getByLabel('Your work email').fill('sam@somechain.xyz');
    await ask.getByRole('button', { name: /Get your report/ }).click();
    await expect(ask).toContainText('On its way to sam@somechain.xyz');
    expect(hits).toHaveLength(1);
    expect(hits[0].postDataJSON()).toMatchObject({ email: 'sam@somechain.xyz', chain: '' });
    await page.locator('[data-view="docs"]').click();
    await expect(page.locator('.askband')).toContainText('On its way to sam@somechain.xyz');
  });

  test('a report request is sent and the form becomes the confirmation', async ({ page }) => {
    const hits = await answer(page, '**/api/axbeat-lead', sent);
    await page.goto('/axbeat#base');
    await request(page, R.email);

    await expect(page.locator('.rowcta')).toContainText(`On its way to ${R.email}.`);
    await expect(form(page)).toHaveAttribute('data-state', 'sent');
    expect(hits).toHaveLength(1);
    const body = hits[0].postDataJSON();
    expect(body.email).toBe(R.email);
    expect(body.chain).toBe('Base');
    expect(body.idempotency_key).toMatch(/^[0-9a-f]{32}$/);
  });

  // An address the endpoint turns away is the visitor's to fix, not ours, so
  // it must never get the "didn't send on our end" mailto: that told people
  // our side broke and invited them to email us a bad address.
  const ADDRESS_COPY = {
    syntax: 'Check the part before the @. Something in it isn’t allowed.',
    domain: 'Check the part after the @. “base” isn’t a full domain.',
    blocklist: 'mailinator.com is a throwaway email service. Use your work email.',
    mx: 'no-mail.invalid doesn’t take email. Check the spelling.',
  };
  for (const [reason, r] of Object.entries(R.rejected)) {
    test(`a ${reason} rejection says what is wrong with the address, with no mailto`, async ({ page }) => {
      const hits = await answer(page, '**/api/axbeat-lead', json(r.body, r.status));
      await page.goto('/axbeat#base');
      await request(page, r.email);

      const said = form(page).locator('[data-role=said]');
      await expect(said).toHaveText(ADDRESS_COPY[reason]);
      await expect(said.locator('a')).toHaveCount(0);
      await expect(form(page)).toHaveAttribute('data-state', 'error');
      await expect(form(page).locator('input')).toBeEnabled();
      expect(hits).toHaveLength(1);
    });
  }

  test('a store failure offers the ready-written email and a retry works', async ({ page }) => {
    let fail = true;
    const hits = await answer(page, '**/api/axbeat-lead', (req) =>
      fail ? json(R.storeFailure.body, R.storeFailure.status) : sent(req));
    await page.goto('/axbeat#base');
    await request(page, R.email);

    const said = form(page).locator('[data-role=said]');
    await expect(said).toContainText('Your address is fine, but we couldn’t save your request.');
    await expect(said.locator('a.form-fallback')).toHaveAttribute('href', /^mailto:hey@mooch\.agency\?/);
    await expect(form(page).locator('input')).toBeEnabled();
    await expect(form(page).locator('button')).toBeEnabled();

    fail = false;
    await form(page).locator('button').click();
    await expect(page.locator('.rowcta')).toContainText(`On its way to ${R.email}.`);
    // Same fill, so the retry carries the same idempotency key.
    expect(hits).toHaveLength(2);
    expect(hits[1].postDataJSON().idempotency_key).toBe(hits[0].postDataJSON().idempotency_key);
  });

  test('an address with something missing is named before anything is sent', async ({ page }) => {
    const hits = await answer(page, '**/api/axbeat-lead', sent);
    await page.goto('/axbeat#base');
    for (const [typed, copy] of [
      ['', 'Add your work email first.'],
      ['dev', 'That’s missing an @, like you@yourchain.xyz.'],
      ['@base.org', 'Add your name before the @.'],
      ['dev@', 'Add your domain after the @.'],
      ['de v@base.org', 'There’s a space in that address. Take it out.'],
    ]) {
      await request(page, typed);
      await expect(form(page).locator('[data-role=said]')).toHaveText(copy);
    }
    expect(hits).toHaveLength(0);
  });

  // [what the page gets, what it says, whether it offers the ready-written email]
  const OTHER = {
    'a preview': [json(R.previewFailure.body, R.previewFailure.status), 'This is a preview, so it can’t send requests.', false],
    'the daily limit': [json(R.dailyLimited.body, R.dailyLimited.status), 'We’ve hit today’s limit for requests.', true],
    'a crash': [{ status: 500, contentType: 'text/plain', body: 'oops' }, 'Something broke on our end', true],
  };
  for (const [name, [reply, copy, mail]] of Object.entries(OTHER)) {
    test(`${name} gets its own message`, async ({ page }) => {
      await answer(page, '**/api/axbeat-lead', reply);
      await page.goto('/axbeat#base');
      await request(page, R.email);
      const said = form(page).locator('[data-role=said]');
      await expect(said).toContainText(copy);
      await expect(said.locator('a.form-fallback')).toHaveCount(mail ? 1 : 0);
      await expect(form(page).locator('button')).toBeEnabled();
    });
  }

  test('a lost connection and being offline read differently', async ({ page, context }) => {
    await page.route('**/api/axbeat-lead', (route) => route.abort());
    await page.goto('/axbeat#base');
    await request(page, R.email);
    const said = form(page).locator('[data-role=said]');
    await expect(said).toContainText('We couldn’t reach our server.');
    await context.setOffline(true);
    await form(page).locator('button').click();
    await expect(said).toHaveText('You look offline. Reconnect and try again.');
  });

  test('a 429 holds the form shut for the cooldown, then reopens it', async ({ page }) => {
    await page.clock.install();
    const hits = await answer(page, '**/api/axbeat-lead', json(R.rateLimited.body, R.rateLimited.status));
    await page.goto('/axbeat#base');
    await request(page, R.email);

    await expect(form(page).locator('[data-role=said]')).toHaveText(
      'That’s a few too many at once. Try again in a minute.');
    await expect(form(page).locator('button')).toBeDisabled();
    await page.clock.fastForward('01:01');
    await expect(form(page).locator('button')).toBeEnabled();
    expect(hits).toHaveLength(1);
  });
});

// --- / (homepage): the free audit band (api/audit.js) --------------------------

test.describe('homepage audit', () => {
  const band = (page) => page.locator('#audit');

  async function submit(page, url, email) {
    await band(page).locator('input[name="url"]').fill(url);
    await band(page).locator('.audit-submit').click();
    await expect(band(page)).toHaveAttribute('data-step', 'email');
    await band(page).locator('input[name="email"]').fill(email);
    await band(page).locator('.audit-submit').click();
  }

  test('an audit request is sent and the band confirms it', async ({ page }) => {
    const hits = await answer(page, '**/api/audit', json({ ok: true, auditId: 'a-1' }));
    await page.goto('/');
    await submit(page, 'acme.com', 'jane@acme.co');

    await expect(band(page).locator('.audit-sent')).toBeVisible();
    await expect(band(page).locator('.audit-sent-email')).toHaveText('jane@acme.co');
    expect(hits).toHaveLength(1);
    const sent = hits[0].postDataJSON();
    expect(sent).toMatchObject({ url: 'acme.com', email: 'jane@acme.co' });
    expect(sent.idempotency_key).toMatch(/^[0-9a-f]{32}$/);
  });

  test('a store failure offers the ready-written email and a retry works', async ({ page }) => {
    let fail = true;
    const hits = await answer(page, '**/api/audit', () =>
      fail ? json({ ok: false, error: 'store' }, 500) : json({ ok: true, auditId: 'a-2' }));
    await page.goto('/');
    await submit(page, 'acme.com', 'jane@acme.co');

    const msg = band(page).locator('.audit-msg');
    await expect(msg).toContainText('Something went wrong on our end.');
    await expect(msg.locator('a.form-fallback')).toHaveAttribute('href', /^mailto:hey@mooch\.agency\?/);
    await expect(band(page).locator('.audit-submit')).toBeEnabled();

    fail = false;
    await band(page).locator('.audit-submit').click();
    await expect(band(page).locator('.audit-sent')).toBeVisible();
    expect(hits).toHaveLength(2);
  });
});

// --- the copy counter (state.js, api/copy-count.js) ---------------------------
// Ran on /prompts/deslop until 9 Dec 2026, when the three prompt pages swapped
// their copy buttons for a link to Substack. /say-less is the one page that
// still shows a counter, so the suite moved there unchanged in substance.

test.describe('copy counter', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  const count = (page) => page.locator('.copy-count[data-copy-slug="say-less"]');
  const copyBtn = (page) => page.locator('.install-actions button[data-copy-slug="say-less"]');

  test('the live count loads, and a copy bumps it', async ({ page }) => {
    const n = REPLIES.copyCount.count;
    const reads = await answer(page, '**/api/copy-count?slug=say-less', json({ count: n }));
    const writes = await answer(page, (url) => url.pathname === '/api/copy-count' && !url.search,
      (req) => (req.method() === 'POST' ? json({ count: n + 1 }) : json({}, 405)));
    await page.goto('/say-less');

    await expect(count(page)).toHaveText(`Copied ${n} times`);
    await copyBtn(page).click();
    await expect(copyBtn(page)).toHaveText('Copied');
    await expect(count(page)).toHaveText(`Copied ${n + 1} times`);
    expect(reads).toHaveLength(1);
    expect(writes).toHaveLength(1);
    expect(writes[0].postDataJSON()).toEqual({ slug: 'say-less' });
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^Install the Say Less plugin/);
  });

  test('a counter outage keeps the baked number and copying still works', async ({ page }) => {
    const reads = await answer(page, '**/api/copy-count?slug=say-less',
      json(REPLIES.copyCount.outage.body, REPLIES.copyCount.outage.status));
    const writes = await answer(page, (url) => url.pathname === '/api/copy-count' && !url.search,
      text('Slow down a moment, then try again.', 429));
    await page.goto('/say-less');
    await expect.poll(() => reads.length).toBe(1);

    const bakedLabel = baked('say-less.html', /data-copy-slug="say-less">(Copied [^<]+)</);
    await expect(count(page)).toHaveText(bakedLabel);
    await copyBtn(page).click();
    await expect(copyBtn(page)).toHaveText('Copied');
    await expect.poll(() => writes.length).toBe(1);
    await expect(count(page)).toHaveText(bakedLabel);
    // The button settles back to its label, ready for another go.
    await expect(copyBtn(page)).toHaveText('Copy the prompt');
  });
});

// --- "Get the prompt" on the prompt pages ------------------------------------
// Since 9 Dec 2026 each prompt lives in a Substack post behind a free sign-up.
// The page links there (top bar and the section 04 band; the hero button
// jumps down to the band), prints none of the prompt, and counts the click as
// prompt_get_click with the page's name and where the click came from. The off-site tab is aborted by the
// beforeEach route, so nothing here reaches Substack.

test.describe('get the prompt', () => {
  const PROMPTS = {
    deslop: { post: 'https://moochagency.substack.com/p/deslop-remove-the-red-flags-of-ai', opening: 'You are a writing editor.' },
    soundlikeme: { post: 'https://moochagency.substack.com/p/soundlikeme-make-ai-write-in-your', opening: 'You are a voice analyst and rewriter.' },
    'which-artifact': { post: 'https://moochagency.substack.com/p/which-artifact-find-the-claude-artifacts', opening: 'You help me decide which Claude artifacts to build' },
  };

  for (const [slug, { post, opening }] of Object.entries(PROMPTS)) {
    test(`/prompts/${slug} links to its Substack post and counts the click`, async ({ page, context }) => {
      await page.addInitScript(() => {
        window.__events = [];
        window.va = function () { window.__events.push(Array.from(arguments)); };
      });
      await page.goto(`/prompts/${slug}`);

      const get = page.locator('#prompt ~ .get-prompt a');
      await expect(get).toHaveText(/Get the prompt/);
      await expect(get).toHaveAttribute('href', post);
      await expect(get).toHaveAttribute('target', '_blank');
      await expect(page.locator('#prompt + p')).toHaveText('Free when you subscribe to our newsletter.');
      await expect(page.locator('#prompt-text')).toHaveCount(0);
      expect(await page.locator('main').textContent()).not.toContain(opening);

      // The hero button jumps down to section 04; it opens nothing.
      await expect(page.locator('.hero-get a')).toHaveAttribute('href', '#prompt');
      // The top bar's button goes straight to the post, like section 04's.
      const top = page.locator('.topbar .topbar-get');
      await expect(top).toHaveAttribute('href', post);
      await expect(top).toHaveAttribute('target', '_blank');

      const [tab] = await Promise.all([context.waitForEvent('page'), get.click()]);
      await tab.close();
      const [tab2] = await Promise.all([context.waitForEvent('page'), top.click()]);
      await tab2.close();
      const events = await page.evaluate(() => window.__events.filter((e) => e[0] === 'event').map((e) => e[1]));
      expect(events).toEqual([
        { name: 'prompt_get_click', data: { page: slug, from: 'section' } },
        { name: 'prompt_get_click', data: { page: slug, from: 'topbar' } },
      ]);
    });
  }
});

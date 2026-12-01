// Vercel serverless function: ask a question, get it answered twice, live.
// Same wire contract as this repo's local tool (benchmark/serve_compare.py
// in github.com/gichigi/say-less), so the client is unmodified between the
// two: GET ?q=..., one SSE response, events {arm,delta} while streaming,
// {arm,done,words} on completion, {arm,error} on failure. Two arms run
// concurrently against the Anthropic API and interleave onto one stream,
// which is what makes "both answer at once" true rather than asserted.
//
// This demo is NOT Claude Code: no CLI, no tools, no coding context, just
// the model with or without the style as a system prompt. The page must
// say so; see the honesty note in say-less.html.
//
// Cost controls, same shape as api/rewrite.js: question word cap,
// conservative max_tokens, best-effort per-instance rate limit (halved,
// since one ask is two upstream calls), origin check, kill switch.

const SAYLESS_SYSTEM = require("./_say-less-system.js");
const { startRun, endRun } = require("./_langsmith.js");
const { pickers, pumpSSE } = require("./_stream.js");
const { guard, makeLimiter, refererPolicy } = require("./_guard.js");

const MODEL = process.env.SAYLESS_MODEL || "claude-sonnet-5";
const MAX_TOKENS = 1500;           // headroom over the longest benchmark reply (~330 words)
const WORD_CAP = 200;              // a real question, not an essay pasted in
const RATE_PER_MIN = 4;            // two Anthropic calls per ask; half rewrite.js's 8/min
const RATE_PER_DAY = 30;
const PING_EVERY_MS = 2000;        // idle keep-alive; also surfaces a closed tab quickly
const ALLOWED_HOSTS = ["mooch.agency", "localhost", "127.0.0.1"];

// Admission (method, kill switch, origin, per-IP rate caps) goes through
// api/_guard.js, one door shared by every function here; quota is committed
// only once the question has validated, so a 400 or 413 no longer burns it.
const limiter = makeLimiter({ perMin: RATE_PER_MIN, perDay: RATE_PER_DAY });

const ADMIT = {
  methods: ["GET"],
  killEnv: "SAYLESS_DISABLED",
  // Non-browser clients aren't the cost threat; the caps are. A missing
  // header passes, a present one must match.
  origin: refererPolicy({
    hosts: ALLOWED_HOSTS,
    suffixes: [".mooch.agency", ".vercel.app"], // previews included
  }),
  limiter,
  reply: {
    method: (res) => { res.statusCode = 405; res.end("Method not allowed"); },
    kill: (res) => { res.statusCode = 503; res.end("The demo is paused. Back shortly."); },
    origin: (res) => { res.statusCode = 403; res.end("Forbidden"); },
    rate: (res) => { res.statusCode = 429; res.end("Slow down a moment, then try again."); },
  },
};

// Test seam, same pattern as api/deslop.js: production uses exactly this, and
// scripts/api-say-less.test.mjs swaps it to fake both arms with no network.
// A wrapper rather than the bare global so fetch is looked up per call, as
// it always was. LangSmith tracing (api/_langsmith.js) is not behind it: it
// only runs when LANGSMITH_API_KEY is set, which the tests unset.
const deps = {
  fetch: (url, init) => fetch(url, init),
};

// Matches web/say-less.html's countWords exactly: every whitespace-run
// token containing a letter or digit, code included. Same rule the
// benchmark and the local tool use, so this page can't quietly drift from
// the published numbers.
function totalWords(text) {
  return String(text || "").split(/\s+/).filter((w) => /[0-9A-Za-z]/.test(w)).length;
}

// Hostname only. Enough to separate HN from search from direct, without
// retaining whatever a referring site happened to put in its query string.
function refererHost(referer) {
  if (!referer) return null;
  try { return new URL(referer).hostname; } catch { return null; }
}

async function streamArm(arm, system, question, write, signal) {
  const body = {
    model: MODEL,
    max_tokens: MAX_TOKENS,
    stream: true,
    messages: [{ role: "user", content: question }],
  };
  if (system) body.system = system;

  // The pump owns the lifecycle: abort on the caller's signal, mid-stream
  // provider errors surfaced instead of falling through to "done", a
  // truncated answer flagged, and its own timeout so one hung arm cannot
  // hold the whole response to the platform kill.
  let full = "";
  const result = await pumpSSE({
    url: "https://api.anthropic.com/v1/messages",
    headers: {
      "content-type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body,
    signal,
    onToken: (tok) => {
      full += tok;
      write({ arm, delta: tok });
    },
    ...pickers.claude,
    fetchImpl: deps.fetch,
  });

  const words = totalWords(full);
  switch (result.outcome) {
    case "unreachable":
      write({ arm, error: "Upstream unreachable." });
      return { error: "Upstream unreachable." };
    case "http_error":
      console.error("anthropic error", arm, result.status, (result.detail || "").slice(0, 500));
      write({ arm, error: "Answer failed. Try again." });
      return { error: "http " + result.status };
    case "upstream_error": {
      const msg = result.error || "Answer failed. Try again.";
      write({ arm, error: msg });
      return { error: msg, text: full, words };
    }
    case "timeout":
      write({ arm, error: "Answer timed out. Try again." });
      return { error: "timeout", text: full, words };
    case "aborted":
      // Client gone: write() is already a no-op. Recorded for the trace.
      return { error: "aborted", text: full, words };
    case "interrupted":
      write({ arm, error: "Stream interrupted." });
      return { error: "Stream interrupted.", text: full, words };
  }

  const evt = { arm, done: true, words };
  // A capped answer is not a clean one; say so rather than pass it off. The
  // page ignores fields it does not read, so this is additive on the wire.
  if (result.truncated || !result.sawStop) evt.truncated = true;
  write(evt);
  // Returned so the handler can close the LangSmith trace with both answers
  // side by side; the client already has everything it needs from write().
  return { text: full, words };
}

module.exports = async function handler(req, res) {
  const admit = guard(req, res, ADMIT);
  if (!admit) return;
  if (admit.rateLimited) return admit.replyRate();

  let q = (req.query && req.query.q) ||
    new URL(req.url, "http://internal").searchParams.get("q") || "";
  if (Array.isArray(q)) q = q[0] || ""; // repeated ?q= params
  const prompt = String(q).trim();
  if (!prompt) {
    res.statusCode = 400;
    return res.end("Missing q.");
  }
  if (prompt.length > 1200) { // matches the page's own input maxlength
    res.statusCode = 413;
    return res.end("Question too long.");
  }
  const words = prompt.split(/\s+/).filter(Boolean).length;
  if (words > WORD_CAP) {
    res.statusCode = 413;
    return res.end(`Keep it under ${WORD_CAP} words. That was ${words}.`);
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    res.statusCode = 500;
    return res.end("Server missing API key.");
  }

  // Validated and configured: this ask now costs quota, and only now.
  admit.commitRate();

  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  if (res.flushHeaders) res.flushHeaders();

  let closed = false;
  // armsDone separates the two reasons this connection can close. The client
  // calls es.close() the instant both arms settle, so req 'close' fires on
  // every successful run too: without this flag, a completed run and a
  // walked-away visitor look identical, and everything would be recorded as
  // abandoned. Only a close that arrives while the answers are still
  // streaming is a real abandonment.
  let armsDone = false;
  let abandoned = false;
  // A closed connection has to cancel the upstream Anthropic calls, not just
  // stop writing to a dead response: without this, Stop (or a closed tab)
  // still runs both replies to completion server-side, and Anthropic still
  // bills for tokens generated after nobody is listening.
  const controller = new AbortController();
  req.on("close", () => {
    closed = true;
    if (!armsDone) abandoned = true;
    controller.abort();
  });

  function write(obj) {
    if (closed) return;
    try { res.write(`data: ${JSON.stringify(obj)}\n\n`); } catch { closed = true; }
  }

  // Same idle-ping purpose as serve_compare.py: a dead tab surfaces as a
  // write failure within a couple of seconds instead of at the next delta.
  const ping = setInterval(() => {
    if (closed) return;
    try { res.write(": ping\n\n"); } catch { closed = true; }
  }, PING_EVERY_MS);

  // Opened before either arm starts, so a question is recorded even if the
  // visitor closes the tab mid-stream. Hostname only, never the full referer:
  // that is all we need to tell HN traffic from the rest, and a full referer
  // URL can carry a session token or an email hash in its query string from
  // whatever site linked here. No IP and no user agent either.
  const runId = startRun(prompt, {
    model: MODEL,
    prompt_words: words,
    country: req.headers["x-vercel-ip-country"] || null,
    referrer_host: refererHost(req.headers.referer),
  });

  const [def, say] = await Promise.all([
    streamArm("default", null, prompt, write, controller.signal),
    streamArm("sayless", SAYLESS_SYSTEM, prompt, write, controller.signal),
  ]);
  armsDone = true;

  clearInterval(ping);

  // pct_shorter is the page's own headline metric, stored per run so the 71%
  // claim can be re-derived from real questions, not just the benchmark. An
  // arm that errored mid-stream still carries a word count, for the partial
  // text it managed, so both arms have to be clean before the ratio means
  // anything: otherwise a truncated 50-word answer against a complete 19-word
  // one records a confident, entirely fictional 62%.
  const comparable = !def.error && !say.error && def.words > 0 && say.words > 0;
  // Awaited, unlike the opening call: once res.end() runs this invocation can
  // be frozen, and an un-awaited PATCH would die with it, leaving the run
  // open with a question and no answers. Bounded by the client's own timeout.
  await endRun(runId, {
    default: def,
    sayless: say,
    pct_shorter: comparable ? Math.round((1 - say.words / def.words) * 100) : null,
    abandoned,
  });

  try { res.end(); } catch {}
};

module.exports.deps = deps;

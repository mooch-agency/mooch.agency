// Vercel serverless function: Search for Agents.
//
//   GET /.well-known/search?q=<query>   (rewritten here by vercel.json)
//
// Answers in Markdown: the pages of mooch.agency that match, best first, each
// with its address and a short excerpt. No query answers with instructions
// instead of an empty list. This is the check Cloudflare's agent-readiness
// scan added on 7 Dec 2026 ("Search for Agents"): a page advertises the
// endpoint in <meta name="agent:endpoint">, and the endpoint must return
// Markdown results rather than a web page. AXBeat scores it, so we pass it.
//
// It searches the committed Markdown copies in md/ (scripts/markdown-pages.mjs),
// the same words an agent gets from any page, so there is no second index to
// keep in step. Plain term counting is enough for a site of about 20 pages.

const fs = require("node:fs");
const path = require("node:path");
const { guard, makeLimiter } = require("./_guard.js");

const ORIGIN = "https://mooch.agency";
const MD_DIR = path.join(__dirname, "..", "md");
const MAX_RESULTS = 10;
const MAX_QUERY = 200;

// Open to any origin on purpose: agents call this from anywhere, with no
// Origin or Referer. The per-IP cap only stops a casual loop; the work per
// request is a scan of about 20 small files. SEARCH_KILL=1 pauses it, same
// convention as the other endpoints.
const ADMIT = {
  methods: ["GET", "HEAD"],
  killEnv: "SEARCH_KILL",
  limiter: makeLimiter({ perMin: 60, perDay: 2000 }),
  reply: {
    method: (res) => { res.statusCode = 405; res.setHeader("Allow", "GET, HEAD"); res.end("Method not allowed"); },
    kill: (res) => { res.statusCode = 503; res.end("Search is paused. Back shortly."); },
    origin: (res) => { res.statusCode = 403; res.end("Forbidden"); },
    rate: (res) => { res.statusCode = 429; res.end("Slow down a moment, then try again."); },
  },
};

let cache = null;

// [{ url, title, text }] from md/**.md. The file's path is its page's path:
// md/index.md is the homepage, md/prompts/deslop.md is /prompts/deslop.
function loadPages(dir = MD_DIR, prefix = "") {
  if (cache && dir === MD_DIR) return cache;
  const pages = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      pages.push(...loadPages(path.join(dir, entry.name), `${prefix}${entry.name}/`));
      continue;
    }
    if (!entry.name.endsWith(".md")) continue;
    const slug = prefix + entry.name.replace(/\.md$/, "");
    const raw = fs.readFileSync(path.join(dir, entry.name), "utf8");
    const text = raw.replace(/<!--[\s\S]*?-->/g, "").trim();
    const heading = text.match(/^#\s+(.+)$/m);
    const title = heading ? heading[1].replace(/[*_`]/g, "").trim() : slug;
    pages.push({ url: slug === "index" ? `${ORIGIN}/` : `${ORIGIN}/${slug}`, title, text });
  }
  if (dir === MD_DIR) cache = pages;
  return pages;
}

const terms = (q) => q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 1);

function count(haystack, term) {
  let n = 0;
  for (let i = haystack.indexOf(term); i !== -1; i = haystack.indexOf(term, i + term.length)) n += 1;
  return n;
}

// One line of context around the first hit, links and emphasis flattened.
function excerpt(text, ts) {
  const flat = text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[#>*_`]/g, "").replace(/\s+/g, " ");
  const lower = flat.toLowerCase();
  const at = Math.min(...ts.map((t) => lower.indexOf(t)).filter((i) => i >= 0));
  const start = Math.max(0, (Number.isFinite(at) ? at : 0) - 80);
  return (start > 0 ? "…" : "") + flat.slice(start, start + 240).trim() + "…";
}

function search(q, pages = loadPages()) {
  const ts = terms(q);
  if (!ts.length) return [];
  return pages
    .map((p) => {
      const title = p.title.toLowerCase();
      const body = p.text.toLowerCase();
      let score = 0;
      for (const t of ts) score += count(title, t) * 5 + count(body, t);
      return { ...p, score };
    })
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score || a.url.localeCompare(b.url))
    .slice(0, MAX_RESULTS)
    .map((p) => ({ url: p.url, title: p.title, excerpt: excerpt(p.text, ts) }));
}

const INSTRUCTIONS = [
  `> Scope: every page of mooch.agency (case studies, prompts, tools and the AXBeat board). Each page is also served as Markdown: request it with \`Accept: text/markdown\`.`,
  `> Use: GET ${ORIGIN}/.well-known/search?q={query}`,
].join("\n");

// The query as shown back in the heading. It is caller-controlled text going
// into a document an agent will read, so it stays on one line and loses the
// characters that would make it Markdown (links, headings, emphasis, HTML):
// a shared ?q= URL must not be able to add instructions or links to our page.
function echo(q) {
  return q.replace(/\s+/g, " ").replace(/[[\]()<>`*_#\\|"!]/g, "").trim().slice(0, 100);
}

function render(q, results) {
  if (!q) return `# Search mooch.agency\n\n${INSTRUCTIONS}\n\nNo query given. Add \`?q=\` and some words.\n`;
  const head = `# Search results for: "${echo(q)}"\n\n${INSTRUCTIONS}\n\n`;
  if (!results.length) return `${head}No results on mooch.agency.\n`;
  return head + results.map((r, i) => `${i + 1}. [${r.title}](${r.url})\n   ${r.excerpt}`).join("\n") + "\n";
}

module.exports = function handler(req, res) {
  const admit = guard(req, res, ADMIT);
  if (!admit) return;
  if (admit.rateLimited) return admit.replyRate();
  admit.commitRate();
  const raw = req.query && typeof req.query.q === "string" ? req.query.q : "";
  const q = raw.trim().slice(0, MAX_QUERY);
  res.statusCode = 200;
  res.setHeader("Content-Type", "text/markdown; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=300");
  res.setHeader("X-Robots-Tag", "noindex");
  res.end(req.method === "HEAD" ? undefined : render(q, search(q)));
};

module.exports.search = search;
module.exports.render = render;
module.exports.loadPages = loadPages;

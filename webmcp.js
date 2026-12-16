// webmcp.js: WebMCP tools for agents working in a browser tab.
//
// Registers three read-only tools through the WebMCP imperative API
// (document.modelContext.registerTool), so an agent driving this tab can
// search the site, read any page as Markdown and open a page, instead of
// scraping the DOM. WebMCP is one of the 18 agent-readiness checks AXBeat
// scores, and the scanner looks for tools registered on page load.
//
// Everything goes through endpoints the site already serves to agents: the
// Search for Agents endpoint (api/search.js) and the Markdown copy of each page
// (middleware.js). Same origin only, so the CSP needs nothing new. Browsers
// without WebMCP skip all of it silently; nothing here touches the page.
(function () {
  'use strict';
  var mc = document.modelContext || (navigator && navigator.modelContext);
  if (!mc || typeof mc.registerTool !== 'function') return;

  // A same-origin path from whatever the agent passed: "/axbeat",
  // "axbeat" or "https://mooch.agency/axbeat". Anything off-site is refused.
  function sitePath(input) {
    var raw = String((input && input.path) || '/').trim();
    var url;
    try { url = new URL(raw.charAt(0) === '/' || /^https?:/i.test(raw) ? raw : '/' + raw, location.origin); }
    catch (e) { return null; }
    return url.origin === location.origin ? url.pathname : null;
  }

  function markdown(url) {
    return fetch(url, { headers: { Accept: 'text/markdown' } }).then(function (r) {
      if (!r.ok) return 'Request failed: ' + r.status + ' for ' + url;
      return r.text();
    });
  }

  var pathSchema = {
    type: 'object',
    properties: { path: { type: 'string', description: 'A page on this site, e.g. "/axbeat" or "/prompts/deslop".' } },
    required: ['path'],
  };

  var tools = [
    {
      name: 'mooch.search',
      description: 'Search mooch.agency: case studies, prompts, tools and the AXBeat board. Returns Markdown with titles, links and excerpts.',
      inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Words to search for.' } }, required: ['query'] },
      annotations: { readOnlyHint: true },
      execute: function (input) {
        return markdown('/.well-known/search?q=' + encodeURIComponent(String((input && input.query) || '')));
      },
    },
    {
      name: 'mooch.read-page',
      description: 'Read a page of mooch.agency as Markdown: the same words as the page, without the layout.',
      inputSchema: pathSchema,
      annotations: { readOnlyHint: true },
      execute: function (input) {
        var p = sitePath(input);
        return p ? markdown(p) : Promise.resolve('Only pages on ' + location.host + ' can be read.');
      },
    },
    {
      name: 'mooch.open-page',
      description: 'Open a page of mooch.agency in this tab.',
      inputSchema: pathSchema,
      execute: function (input) {
        var p = sitePath(input);
        if (!p) return Promise.resolve('Only pages on ' + location.host + ' can be opened.');
        location.assign(p);
        return Promise.resolve('Opening ' + p);
      },
    },
  ];

  tools.forEach(function (tool) {
    try {
      var done = mc.registerTool(tool);
      if (done && typeof done.catch === 'function') done.catch(function () {});
    } catch (e) { /* a tool the browser refuses never breaks the page */ }
  });
})();

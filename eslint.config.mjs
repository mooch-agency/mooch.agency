// ESLint for the hand-written JS: the serverless functions (api/), the
// routing middleware, the browser scripts every page loads, and the build
// and test scripts. None of it is typed, so this is the cheapest net for an
// undefined name, a shadowed import or a dead variable before it ships.
//
// Base: @eslint/js recommended, with each area told the truth about its
// runtime (CommonJS on Node, ESM on Node, or a classic browser script), so
// no-undef means something.

import js from '@eslint/js';
import globals from 'globals';

export default [
  {
    // Vendored or generated, not ours to lint: the card renderer is a copy
    // of the private mooch-cards repo (CLAUDE.md), md/ is written by
    // scripts/markdown-pages.mjs, .well-known/ holds vendored skills, and the
    // rest are tool output.
    ignores: [
      'mooch-cards/**',
      'md/**',
      '.well-known/**',
      'pg-rewriter/**',
      'axbeat-logos/**',
      'audit/scripts/runs/**',
      'audit/report/out/**',
      '.scratch/**',
      '.claude/**',
      '.vercel/**',
      '.lighthouseci/**',
      'out/**',
      'test-results/**',
      'playwright-report/**',
    ],
  },

  js.configs.recommended,

  {
    rules: {
      // An empty catch is this codebase's spelling of "best effort": a
      // res.write() to a client that may have gone, a log file that may not
      // exist, a browser.close() on the way out. Every other empty block
      // still fails.
      'no-empty': ['error', { allowEmptyCatch: true }],
      // An unused catch binding is harmless, and the classic browser scripts
      // (state.js, form-state.js, analytics.js) keep `catch (e)` on purpose
      // to match their ES5 style. Unused variables and arguments still fail.
      'no-unused-vars': ['error', { caughtErrors: 'none' }],
      // Same-scope use before declaration only: a function or an outer
      // variable used before its line is fine at runtime. This is the bug
      // that took /api/rewrite down for three weeks (a local const named
      // like the import it shadowed, read in its temporal dead zone).
      'no-use-before-define': ['error', { functions: false, classes: false, variables: false }],
    },
  },

  // Serverless functions: CommonJS on Vercel's Node runtime.
  {
    files: ['api/**/*.js'],
    languageOptions: { sourceType: 'commonjs', globals: { ...globals.node } },
  },

  // Routing middleware and every Node script, test and config: ESM on Node.
  {
    files: ['middleware.js', '**/*.mjs'],
    languageOptions: { sourceType: 'module', globals: { ...globals.node } },
  },

  // The audit runner's page.evaluate() callbacks run inside the browser it
  // drives, so these two files also see the page's own globals.
  {
    files: ['audit/scripts/capture.mjs', 'audit/scripts/run-pipeline.mjs'],
    languageOptions: { globals: { document: 'readonly', window: 'readonly' } },
  },

  // Page scripts: classic browser scripts. state.js and form-state.js also
  // assign module.exports when it exists, so the unit tests can require them.
  {
    files: ['*.js'],
    ignores: ['middleware.js'],
    languageOptions: {
      sourceType: 'script',
      globals: { ...globals.browser, module: 'readonly' },
    },
  },
];

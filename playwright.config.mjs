// Browser smoke tests (e2e/), run by `pnpm smoke` and CI's smoke job.
//
// Desktop Chrome only, on purpose: these check that each tool page's script
// still talks to its endpoint and recovers from a refusal, which does not
// vary by viewport. channel: 'chrome' uses the Chrome already installed
// (GitHub's ubuntu image ships one), so neither CI nor a laptop downloads a
// browser.

import { defineConfig } from '@playwright/test';

const PORT = 3001; // a11y-perf serves on 3000; keep clear of it and of `vercel dev`

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  // A stray test.only must never shrink CI's run to one test.
  forbidOnly: !!process.env.CI,
  // One retry in CI absorbs a cold-start hiccup; locally a flake should show.
  retries: process.env.CI ? 1 : 0,
  // Two workers: the runner has four cores, and a laptop running other
  // suites has little to spare.
  workers: 2,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    channel: 'chrome',
    viewport: { width: 1280, height: 800 },
    // The site's .reveal entrance starts content at opacity 0; reduced
    // motion renders it settled, as a11y-perf's axe run does.
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
  },
  // Served as plain files with clean URLs, the way Vercel serves the site.
  // -n: serve copies its address to the clipboard by default; don't.
  webServer: {
    command: `pnpm dlx serve@14 -n -l ${PORT} .`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});

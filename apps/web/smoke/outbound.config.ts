/**
 * Outbound v2 — real-click Playwright specs (P3 CA4) on the LOCAL Outbound v2 stack only (scripts/ov2/stack.sh):
 * the builder's own `next dev` (:3200–3206) → the API on :8095 → nexus_ov2_test, seeded from the canvas FIXTURES.
 *
 * The global setup refuses to start unless the base URL is a builder port on localhost, the Outbound seed is there and
 * the smoke seed's nonce comes back through the UI; then it saves the owner and the no-permission sessions.
 * Specs import `test` from ./outbound/_fixtures/test (console-error and off-Mac request fences, theme, sizes).
 *
 *   stack.sh reseed
 *   OUTBOUND_BASE_URL=http://localhost:3202 npx playwright test -c smoke/outbound.config.ts
 */
import { defineConfig, devices } from '@playwright/test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { outboundBaseUrl, storageStatePath } from './outbound/_fixtures/env'

const base = outboundBaseUrl()

export default defineConfig({
  testDir: './outbound',
  testMatch: '*.spec.ts',
  grep: /@outbound/,
  // One worker: every spec writes to the one seeded database (hold, snooze, buy, pick); two at once would race.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  forbidOnly: true,
  reporter: 'list',
  globalSetup: './outbound/_fixtures/global-setup.ts',
  outputDir: join(tmpdir(), `nexus-ov2-results-${new URL(base).port}`),
  use: {
    baseURL: base,
    storageState: storageStatePath('owner', base),
    viewport: { width: 1440, height: 900 },
    actionTimeout: 15_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'outbound', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
})

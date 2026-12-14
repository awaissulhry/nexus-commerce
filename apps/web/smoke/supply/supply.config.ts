/**
 * FBA v3 lane F — real-click Playwright specs for the supply status parts on their pages (smoke/supply/**, ruling L9),
 * on the LOCAL stack only. It reuses the Outbound v2 harness: the same builder ports, the same fence (the smoke seed's
 * nonce must come back through the UI) and the same saved sessions.
 *
 *   OUTBOUND_BASE_URL=http://localhost:3202 npx playwright test -c smoke/supply/supply.config.ts
 */
import { defineConfig, devices } from '@playwright/test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { outboundBaseUrl, storageStatePath } from '../outbound/_fixtures/env'

const base = outboundBaseUrl()

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  grep: /@supply/,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  forbidOnly: true,
  reporter: 'list',
  globalSetup: '../outbound/_fixtures/global-setup.ts',
  outputDir: join(tmpdir(), `nexus-supply-results-${new URL(base).port}`),
  use: {
    baseURL: base,
    storageState: storageStatePath('owner', base),
    viewport: { width: 1440, height: 900 },
    actionTimeout: 15_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'supply', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
})

/**
 * FBA v3 lane F — real-click Playwright specs for the supply status parts on the ISR pages (smoke/supply/**, ruling
 * L9), on the LOCAL ISR v2 stack only (scripts/isr2/stack.sh, API :8096). It reuses the ISR harness (smoke/_area): the
 * lane ports, the page lock, the fence (the smoke seed's nonce must come back through the UI) and the saved sessions.
 *
 *   zsh scripts/isr2/stack.sh reseed stock
 *   ISR2_BASE_URL=http://localhost:3214 zsh scripts/isr2/stack.sh e2e --tree <worktree> --page stock -c smoke/supply/supply.config.ts
 */
import { defineConfig, devices } from '@playwright/test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isr2BaseUrl, storageStatePath } from '../_area/env'

const base = isr2BaseUrl()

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
  globalSetup: '../_area/global-setup.ts',
  outputDir: join(tmpdir(), `nexus-isr2-supply-results-${new URL(base).port}`),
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

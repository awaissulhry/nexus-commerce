/**
 * ISR v2 — Replenishment real-click Playwright specs on the LOCAL ISR v2 stack only (scripts/isr2/stack.sh): the lane's own
 * `next dev` (:3210–3216) → the API on :8096 → nexus_isr2_test, seeded by scripts/isr2/seed-*.mts.
 *
 * The shared global setup (smoke/_area) refuses to start unless the base URL is a lane port on localhost, the run holds
 * the replenishment lock, the seed is there and the smoke seed's nonce comes back through the UI; then it saves the owner and
 * the no-permission sessions. Specs import `test` from ../_area/test (console-error and off-Mac fences, theme, sizes).
 *
 *   zsh scripts/isr2/stack.sh reseed replenishment
 *   ISR2_BASE_URL=http://localhost:3213 zsh scripts/isr2/stack.sh e2e --tree <worktree> --page replenishment -c smoke/replenishment.config.ts
 */
import { defineConfig, devices } from '@playwright/test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isr2BaseUrl, storageStatePath } from './_area/env'

const base = isr2BaseUrl()

export default defineConfig({
  testDir: './replenishment',
  testMatch: '*.spec.ts',
  grep: /@replenishment/,
  // One worker: every spec writes to the one seeded database; two at once would race.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  forbidOnly: true,
  reporter: 'list',
  globalSetup: './_area/global-setup.ts',
  outputDir: join(tmpdir(), `nexus-isr2-replenishment-results-${new URL(base).port}`),
  use: {
    baseURL: base,
    storageState: storageStatePath('owner', base),
    viewport: { width: 1440, height: 900 },
    actionTimeout: 15_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'replenishment', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
})

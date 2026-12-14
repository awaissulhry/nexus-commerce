/**
 * FBA automation (visual pass B5b) — the cron's switch: off unless NEXUS_ENABLE_FBA_AUTOMATION_CRON=1, then one clustered
 * schedule every 15 minutes recorded as CronRun 'fba-automation'. (The tick itself — run time in Rome, summer time, once a
 * day per rule — is held by services/fba-automation/run.service.vitest.test.ts.)
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

vi.mock('../services/fba-automation/run.service.js', () => ({ fbaAutomationTick: vi.fn(async () => 'ok') }))

import { registeredCronModules, stopScheduledTasks } from '../lib/cron/clustered.js'
import { FBA_AUTOMATION_SCHEDULE, fbaAutomationCronEnabled, startFbaAutomationCron, stopFbaAutomationCron } from './fba-automation.job.js'

afterEach(async () => { stopFbaAutomationCron(); await stopScheduledTasks(); vi.unstubAllEnvs() })

describe('fba-automation cron', () => {
  it('is off unless the env says 1', () => {
    expect(fbaAutomationCronEnabled({})).toBe(false)
    expect(fbaAutomationCronEnabled({ NEXUS_ENABLE_FBA_AUTOMATION_CRON: 'true' })).toBe(false)
    vi.stubEnv('NEXUS_ENABLE_FBA_AUTOMATION_CRON', '')
    expect(startFbaAutomationCron()).toBe(false)
    expect(registeredCronModules()).toEqual([])
  })

  it('with 1: one clustered schedule every 15 minutes, recorded as fba-automation', () => {
    vi.stubEnv('NEXUS_ENABLE_FBA_AUTOMATION_CRON', '1')
    expect(startFbaAutomationCron()).toBe(true)
    expect(registeredCronModules()).toEqual(['jobs/fba-automation.job'])
    expect(FBA_AUTOMATION_SCHEDULE).toBe('*/15 * * * *')
    const source = readFileSync(fileURLToPath(new URL('./fba-automation.job.ts', import.meta.url)), 'utf8')
    expect(source).toContain("recordCronRun('fba-automation'")
    expect(source).toContain("from '../lib/cron/clustered.js'")
  })
})

/** Publish on a day — the clock: one tick a minute through the clustered cron, also when the switch is off (then the look only asks). */
import { afterEach, expect, it, vi } from 'vitest'

const seen = vi.hoisted(() => ({ schedule: vi.fn(), stop: vi.fn(), look: vi.fn(async () => ({ due: 2, sent: 1, asked: 1, again: 0, followed: 0 })), runs: [] as unknown[] }))
vi.mock('../lib/cron/clustered.js', () => ({ default: { schedule: seen.schedule.mockImplementation((_expression: string, _work: () => Promise<void>) => ({ stop: seen.stop })) } }))
vi.mock('../utils/cron-observability.js', () => ({ recordCronRun: async (name: string, work: () => Promise<string>) => { seen.runs.push([name, await work()]) } }))
vi.mock('../services/publish-plan/run.service.js', () => ({ runPlannedPublishTick: seen.look }))

import { startPlannedPublishCron, stopPlannedPublishCron } from './planned-publish.job.js'

afterEach(() => { stopPlannedPublishCron(); delete process.env.NEXUS_ENABLE_PLANNED_PUBLISH; seen.schedule.mockClear(); seen.runs.length = 0 })

it.each([undefined, '0', '1'])('looks each minute with NEXUS_ENABLE_PLANNED_PUBLISH=%s, once however often it is started', async value => {
  if (value !== undefined) process.env.NEXUS_ENABLE_PLANNED_PUBLISH = value
  startPlannedPublishCron(); startPlannedPublishCron()
  expect(seen.schedule).toHaveBeenCalledTimes(1)
  expect(seen.schedule.mock.calls[0][0]).toBe('* * * * *')
  await seen.schedule.mock.calls[0][1]()
  expect(seen.runs).toEqual([['planned-publish', 'due=2 sent=1 asked=1 again=0 followed=0']])
})

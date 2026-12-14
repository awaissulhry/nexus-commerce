import { describe, expect, it } from 'vitest'
import { TRACKING_PUSHBACK_DEFAULT_SCHEDULE, trackingPushbackNextRunAt, trackingPushbackSchedule } from './tracking-pushback-schedule.js'

describe('tracking pushback schedule', () => {
  it('every 2 minutes by default; the next even minute', () => {
    expect(trackingPushbackSchedule({})).toBe(TRACKING_PUSHBACK_DEFAULT_SCHEDULE)
    const next = trackingPushbackNextRunAt(new Date('2026-12-14T09:35:20Z'), {})
    expect(next?.toISOString()).toBe('2026-12-14T09:36:00.000Z')
  })
  it('follows NEXUS_TRACKING_PUSHBACK_SCHEDULE', () => {
    const next = trackingPushbackNextRunAt(new Date('2026-12-14T09:35:20Z'), { NEXUS_TRACKING_PUSHBACK_SCHEDULE: '*/10 * * * *' })
    expect(next?.toISOString()).toBe('2026-12-14T09:40:00.000Z')
  })
  it('null when the cron is off or the schedule does not parse', () => {
    expect(trackingPushbackNextRunAt(new Date(), { NEXUS_ENABLE_TRACKING_PUSHBACK_CRON: '0' })).toBeNull()
    expect(trackingPushbackNextRunAt(new Date(), { NEXUS_TRACKING_PUSHBACK_SCHEDULE: 'not a cron' })).toBeNull()
  })
})

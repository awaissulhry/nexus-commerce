import { expect, it } from 'vitest'
import { waitWords } from './NotTaken'

const now = new Date('2026-12-25T12:00:00Z')
const row = (minutes: number, times: number, next: number | null) => ({ since: new Date(now.getTime() - minutes * 60_000).toISOString(), times, nextTryAt: next === null ? null : new Date(now.getTime() + next * 60_000).toISOString() })

it('an order that Nexus could not read says how long it waits, how often it was read, and when Nexus asks again', () => {
  expect(waitWords(row(0, 1, 2), now)).toBe('New · Nexus asks again in 2 min')
  expect(waitWords(row(200, 4, 130), now)).toBe('Waits 3 h · read 4 times · Nexus asks again in 2 h')
  expect(waitWords(row(200, 4, -1), now)).toBe('Waits 3 h · read 4 times · Nexus asks again in a moment')
  expect(waitWords(row(60 * 72, 1, null), now)).toBe('Waits 3 days')
})

import { describe, expect, it } from 'vitest'
import { EVENT_CATALOGUE } from '../events/catalogue'
import { QUIET_ASK_DELAY_MS, quietAskWaitMs } from './quiet'

/** The small PR after session 2's PR 3 ("the customer's yes after a price"): one mail for all the changes of one sitting. */
const AT = '2026-12-17T10:00:00.000Z'
const later = (ms: number) => new Date(Date.parse(AT) + ms)
const event = (type: string, quiet?: boolean) => ({ type, occurredAt: AT, payload: { requestId: 'r', ...(quiet === undefined ? {} : { quiet }) } })

describe('a quiet ask waits ten minutes, every other ask leaves at once', () => {
  it('waits the rest of the ten minutes, counted from the ask, never more and never less than none', () => {
    for (const type of ['approval_request.asked', 'partner_task.opened']) {
      expect(quietAskWaitMs(event(type, true), later(0))).toBe(QUIET_ASK_DELAY_MS)
      expect(quietAskWaitMs(event(type, true), later(240_000))).toBe(360_000)
      expect(quietAskWaitMs(event(type, true), later(QUIET_ASK_DELAY_MS + 1))).toBe(0)
      expect(quietAskWaitMs(event(type, true), later(-5_000))).toBe(QUIET_ASK_DELAY_MS)
      expect(quietAskWaitMs({ ...event(type, true), occurredAt: 'never' }, later(0))).toBe(QUIET_ASK_DELAY_MS)
    }
  })

  it('an ask that is not quiet, a reminder and any other event do not wait', () => {
    expect(quietAskWaitMs(event('approval_request.asked'), later(0))).toBe(0)
    expect(quietAskWaitMs(event('partner_task.opened', false), later(0))).toBe(0)
    expect(quietAskWaitMs(event('partner_task.reminded', true), later(0))).toBe(0)
    expect(quietAskWaitMs({ type: 'partner_task.opened', occurredAt: AT, payload: null }, later(0))).toBe(0)
  })

  it('is a flag of the two events, and no screen hears of it live', () => {
    for (const type of ['approval_request.asked', 'partner_task.opened']) {
      const definition = EVENT_CATALOGUE.get(type, 1)!
      expect(JSON.stringify(definition.live)).not.toContain('quiet')
    }
  })
})

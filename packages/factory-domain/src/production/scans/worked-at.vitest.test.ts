import { describe, expect, it } from 'vitest'
import { LONGEST_AWAY_MS, workedAtOf } from './worked-at'

const at = (time: string) => new Date(`2027-01-11T${time}Z`)
const sent = (occurredAt: string | null, sentAt: string | null, over: { receivedAt?: string; lastSkewSeconds?: number | null } = {}) =>
  workedAtOf({ occurredAt: occurredAt ? at(occurredAt) : null, sentAt: sentAt ? at(sentAt) : null, receivedAt: at(over.receivedAt ?? '10:00:00'), lastSkewSeconds: over.lastSkewSeconds === undefined ? 0 : over.lastSkewSeconds })

describe('when queued work was done', () => {
  it('as long before the send as the tablet says, by the clock of the server', () => {
    expect(sent('09:40:00', '10:00:00')).toEqual(at('09:40:00'))
    // Its clock is two minutes behind, now as before: put right.
    expect(sent('09:38:00', '09:58:00', { lastSkewSeconds: 121 })).toEqual(at('09:40:00'))
  })
  it('a wrong clock is not believed', () => {
    expect(sent('09:20:00', '09:50:00')).toBeNull()
    expect(sent('10:20:00', '10:50:00')).toBeNull()
  })
  it('nor one that was set since the office last heard of it', () => {
    expect(sent('09:40:00', '10:00:00', { lastSkewSeconds: 3600 })).toBeNull()
    expect(sent('09:40:00', '10:00:00', { lastSkewSeconds: 3 })).toEqual(at('09:40:00'))
    // Nobody ever heard of its clock before that work: a new tablet may have been set right by the network a moment ago.
    expect(sent('09:40:00', '10:00:00', { lastSkewSeconds: null })).toBeNull()
  })
  it('no time, a time after the send, or one of long ago says nothing', () => {
    expect(sent(null, '10:00:00')).toBeNull()
    expect(sent('09:40:00', null)).toBeNull()
    expect(sent('10:00:01', '10:00:00')).toBeNull()
    expect(sent('10:00:00', '10:00:00')).toBeNull()
    expect(workedAtOf({ occurredAt: new Date(at('10:00:00').getTime() - LONGEST_AWAY_MS - 1), sentAt: at('10:00:00'), receivedAt: at('10:00:00'), lastSkewSeconds: 0 })).toBeNull()
  })
})

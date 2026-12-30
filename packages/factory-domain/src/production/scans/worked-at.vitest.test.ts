import { describe, expect, it } from 'vitest'
import { LONGEST_AWAY_MS, workedAtOf, type HeardEvent } from './worked-at'

const at = (time: string) => new Date(`2027-01-11T${time}Z`)
const heardAt = (serverTime: string, skewSeconds: number | null, over: Partial<HeardEvent> = {}): HeardEvent => ({ serverTime: at(serverTime), skewSeconds, seq: 1, deviceTime: null, ...over })
const RIGHT = [heardAt('08:00:00', 0)]
const sent = (occurredAt: string | null, sentAt: string | null, heard: readonly HeardEvent[] = RIGHT, pressed: Parameters<typeof workedAtOf>[2] = []) =>
  workedAtOf({ occurredAt: occurredAt ? at(occurredAt) : null, sentAt: sentAt ? at(sentAt) : null, receivedAt: at('10:00:00'), seq: 10 }, heard, pressed)

describe('when queued work was done', () => {
  it('as long before the send as the tablet says, by the clock of the server', () => {
    expect(sent('09:40:00', '10:00:00')).toEqual(at('09:40:00'))
    // Its clock is two minutes behind, now as before: put right.
    expect(sent('09:38:00', '09:58:00', [heardAt('08:00:00', 121)])).toEqual(at('09:40:00'))
  })
  it('a wrong clock is not believed', () => {
    expect(sent('09:20:00', '09:50:00')).toBeNull()
    expect(sent('10:20:00', '10:50:00')).toBeNull()
  })
  it('nor one that was set: before that work, or in the time since, as far as the office heard of it', () => {
    expect(sent('09:40:00', '10:00:00', [heardAt('08:00:00', 3600)])).toBeNull()
    // Pressed at 09:40 by a clock that said 08:40; at 09:41 the office heard that it is an hour slow; then it was put right.
    expect(sent('08:40:00', '10:00:00', [...RIGHT, heardAt('09:41:00', 3600)])).toBeNull()
    // Wrong long ago and put right since: what was heard before the last time says nothing any more.
    expect(sent('09:40:00', '10:00:00', [heardAt('07:00:00', 3600), ...RIGHT, heardAt('09:50:00', 3)])).toEqual(at('09:40:00'))
  })
  it('nor when nobody ever heard of its clock before that work', () => {
    expect(sent('09:40:00', '10:00:00', [])).toBeNull()
    expect(sent('09:40:00', '10:00:00', [heardAt('08:00:00', null), heardAt('09:50:00', 0)])).toBeNull()
  })
  it('nor when something pressed before it says a later time: the clock went back between the two', () => {
    expect(sent('08:40:00', '10:00:00', RIGHT, [{ seq: 9, occurredAt: at('09:30:00') }])).toBeNull()
    expect(sent('08:40:00', '10:00:00', [...RIGHT, heardAt('09:35:00', 0, { seq: 9, deviceTime: at('09:30:00') })])).toBeNull()
    // An hour fast at 08:40, right again and heard at 08:50: what was pressed in between says nothing about work after that.
    expect(sent('09:10:00', '10:00:00', [heardAt('08:40:00', -3600, { seq: 8, deviceTime: at('09:40:00') }), heardAt('08:50:00', 0, { seq: 9, deviceTime: at('08:49:00') })])).toEqual(at('09:10:00'))
    // Pressed after it, or a moment apart: in order.
    expect(sent('08:40:00', '10:00:00', RIGHT, [{ seq: 11, occurredAt: at('09:30:00') }, { seq: 9, occurredAt: at('08:42:00') }])).toEqual(at('08:40:00'))
  })
  it('no time, a time after the send, or one of long ago says nothing', () => {
    expect(sent(null, '10:00:00')).toBeNull()
    expect(sent('09:40:00', null)).toBeNull()
    expect(sent('10:00:01', '10:00:00')).toBeNull()
    expect(sent('10:00:00', '10:00:00')).toBeNull()
    expect(workedAtOf({ occurredAt: new Date(at('10:00:00').getTime() - LONGEST_AWAY_MS - 1), sentAt: at('10:00:00'), receivedAt: at('10:00:00'), seq: 1 }, [heardAt('00:00:00', 0)])).toBeNull()
  })
})

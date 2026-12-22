import { describe, expect, it } from 'vitest'
import { lockPlaceOf, lockWordsOf, mustRing, nextRingAt, officeHoursOf, officeIsQuiet, phoneReadiness, rangOf, RING, ringKindOf, ringsNow, type AlarmFacts } from './phone-ring'

/** How a call for help rings on a phone that sleeps: when, how often, until when, and the words of the lock screen. */

const T = Date.parse('2026-12-22T10:00:00.000Z')
const at = (seconds: number) => new Date(T + seconds * 1000)
const hurt = (over: Partial<Parameters<typeof mustRing>[0]> = {}) => ({ code: 'SAFETY', status: 'SENT', pressedAt: at(0), comingAt: null, ...over })

describe('must it ring', () => {
  it('a waiting call rings; "I am coming" makes it quiet; solved or taken back it is over', () => {
    for (const status of ['SENT', 'SEEN']) expect(mustRing(hurt({ status }), at(500))).toEqual({ now: true, wakesAt: null, nobodyThere: false })
    expect(mustRing(hurt({ status: 'ON_THE_WAY', comingAt: at(20) }), at(30))).toEqual({ now: false, wakesAt: at(140), nobodyThere: false })
    for (const status of ['SOLVED', 'CANCELLED']) expect(mustRing(hurt({ status, comingAt: at(20) }), at(900)).now).toBe(false)
  })

  it('a person hurt: two minutes after "I am coming" without another word it rings again; any other call stays quiet', () => {
    expect(mustRing(hurt({ status: 'ON_THE_WAY', comingAt: at(20) }), at(139)).now).toBe(false)
    expect(mustRing(hurt({ status: 'ON_THE_WAY', comingAt: at(20) }), at(140))).toEqual({ now: true, wakesAt: null, nobodyThere: true })
    expect(mustRing(hurt({ code: 'MACHINE', status: 'ON_THE_WAY', comingAt: at(20) }), at(9_000))).toEqual({ now: false, wakesAt: null, nobodyThere: false })
  })
})

describe('does it ring at this moment', () => {
  const call = (code: string, over: Partial<Parameters<typeof ringsNow>[0]> = {}) => ({ code, pressedAt: at(0), arrivedAt: at(0), escalatedAt: null, ...over })
  const rang = (over: Partial<AlarmFacts> = {}): AlarmFacts => ({ rounds: 1, lastRoundAt: at(1), nextRoundAt: at(11), endedAt: null, ...over })
  it('the first time at once; the same moment asked again is no second ring; then when its next ring is due', () => {
    expect(ringsNow(call('SAFETY'), null, at(1))).toBe(true)
    expect(ringsNow(call('SAFETY'), rang(), at(2))).toBe(false)
    expect(ringsNow(call('SAFETY'), rang(), at(11))).toBe(true)
    expect(ringsNow(call('MACHINE'), rang({ nextRoundAt: null }), at(5_000))).toBe(false)
  })
  it('a new press, a silence that is over, and nobody came in its minutes ring once more', () => {
    expect(ringsNow(call('SAFETY', { pressedAt: at(100) }), rang({ nextRoundAt: null }), at(101))).toBe(true)
    expect(ringsNow(call('SAFETY'), rang({ endedAt: at(20), nextRoundAt: null }), at(30))).toBe(true)
    expect(ringsNow(call('MACHINE', { escalatedAt: at(600) }), rang({ nextRoundAt: null }), at(601))).toBe(true)
    expect(ringsNow(call('MACHINE', { escalatedAt: at(600) }), rang({ lastRoundAt: at(601), nextRoundAt: null }), at(700))).toBe(false)
  })
  it('a question waits on the screen until nobody took it in its minutes; a call that is old by now never starts to ring', () => {
    expect(ringKindOf('ASK_LOGO')).toBe('QUIET')
    expect(ringsNow(call('ASK_LOGO'), null, at(1))).toBe(false)
    expect(ringsNow(call('ASK_LOGO', { escalatedAt: at(600) }), null, at(601))).toBe(true)
    expect(ringsNow(call('SAFETY'), null, at(601))).toBe(false)
  })
})

it('a person hurt: every ten seconds for two minutes, then every half minute, ten minutes in all; any other call never by itself', () => {
  // As it runs: the clock looks every 5 seconds, and each ring takes a moment.
  const rings = [0]
  let next = nextRingAt('HURT', at(0), at(0.4))
  for (let look = 5; look <= 900; look += RING.tickSeconds) {
    const now = at(look + 0.1)
    if (next === null || next.getTime() > now.getTime()) continue
    rings.push(look)
    next = nextRingAt('HURT', at(0), now)
  }
  const gaps = rings.slice(1).map((ring, index) => ring - rings[index]!)
  expect(gaps.slice(0, 12)).toEqual(Array.from({ length: 12 }, () => 10))
  expect(new Set(gaps.slice(12))).toEqual(new Set([30]))
  expect(rings.at(-1)! * 1000).toBeLessThanOrEqual(RING.forMs)
  expect(rings).toHaveLength(1 + 12 + 16)
  expect(nextRingAt('ONCE', at(0), at(0))).toBeNull()
})

describe('the lock screen', () => {
  const said = (over: Partial<Parameters<typeof lockWordsOf>[0]> = {}) => lockWordsOf({ code: 'SAFETY', kind: 'OTHER', says: 'RING', escalated: false, nobodyThere: false, place: 'Stitching', ...over }, 'en')
  it('says the kind and the place; who comes only as "someone"', () => {
    expect(said()).toEqual({ title: 'Someone is hurt', body: 'Stitching' })
    expect(said({ code: 'MACHINE', kind: 'MACHINE', escalated: true })).toEqual({ title: 'A machine needs you', body: 'Stitching · Nobody came yet' })
    expect(said({ nobodyThere: true, escalated: true }).body).toBe('Stitching · Nobody is there yet')
    expect(said({ place: null }).body).toBe('Open to see where')
    expect(said({ says: 'COMING' })).toEqual({ title: 'Someone is coming', body: 'Someone is hurt · Stitching' })
    expect(said({ says: 'OVER', place: null })).toEqual({ title: 'It is over', body: 'Someone is hurt' })
  })
  it('says a place only when the factory itself has it: never words that somebody typed, never a basket', () => {
    expect(lockPlaceOf('NEAR', 'stitching ', ['Stitching'])).toBe('stitching ')
    expect(lockPlaceOf('NEAR', 'next to Seed Red, Brand Alpha table', ['Stitching'])).toBeNull()
    expect(lockPlaceOf('BASKET', 'B-0431', ['B-0431'])).toBeNull()
    expect(lockPlaceOf('STATION', 'SEW-01 · Sewing 1', [])).toBe('SEW-01 · Sewing 1')
    expect(lockPlaceOf('UNKNOWN', null, [])).toBeNull()
  })
})

it('the office is left alone at night, by its own clock, and on a day it does not work', () => {
  const zone = 'Asia/Karachi'
  expect(officeIsQuiet(new Date('2026-12-22T10:00:00Z'), zone, true)).toBe(false)
  expect(officeIsQuiet(new Date('2026-12-22T15:30:00Z'), zone, true)).toBe(true)
  expect(officeIsQuiet(new Date('2026-12-22T01:30:00Z'), zone, true)).toBe(true)
  expect(officeIsQuiet(new Date('2026-12-22T02:00:00Z'), zone, true)).toBe(false)
  expect(officeIsQuiet(new Date('2026-12-22T10:00:00Z'), zone, false)).toBe(true)
  // The company keeps its own hours: they win. A night shift is the floor's.
  const shift = (start: string, end: string) => ({ start: new Date(`2026-12-22T${start}:00Z`), end: new Date(end.length > 5 ? end : `2026-12-22T${end}:00Z`) })
  const dayEnd = new Date('2026-12-22T19:00:00Z')
  const hours = officeHoursOf([shift('03:30', '08:00'), shift('08:30', '12:30'), shift('17:00', '2026-12-23T01:00:00Z')], dayEnd)
  expect(hours).toEqual(shift('03:30', '12:30'))
  expect(officeIsQuiet(new Date('2026-12-22T03:00:00Z'), zone, true, hours)).toBe(true)
  expect(officeIsQuiet(new Date('2026-12-22T08:15:00Z'), zone, true, hours)).toBe(false)
  expect(officeIsQuiet(new Date('2026-12-22T12:30:00Z'), zone, true, hours)).toBe(true)
  expect(officeHoursOf([shift('17:00', '2026-12-23T01:00:00Z')], dayEnd)).toBeNull()
})

it('a ring counts as sent when a push service took it, as shown when the phone said so; none of both: nobody was reached', () => {
  expect(rangOf([{ lastSentAt: at(1), shownAt: null }, { lastSentAt: at(1), shownAt: at(2) }, { lastSentAt: null, shownAt: null }])).toEqual({ sent: 2, shown: 1, nobody: false })
  expect(rangOf([{ lastSentAt: null, shownAt: null }])).toEqual({ sent: 0, shown: 0, nobody: true })
  expect(rangOf([])).toEqual({ sent: 0, shown: 0, nobody: true })
})

it('a phone is ready only when it said itself that it showed a ring; else the office reads why not', () => {
  const alarm = { state: 'ON' as const, workerId: 'w', lastSentAt: at(1), lastFailedAt: null, lastShownAt: at(2) }
  const now = at(60)
  expect(phoneReadiness(alarm, 'w', at(50), now)).toBe('READY')
  expect(phoneReadiness({ ...alarm, lastShownAt: null }, 'w', at(50), now)).toBe('UNPROVEN')
  expect(phoneReadiness({ ...alarm, lastFailedAt: at(9) }, 'w', at(50), now)).toBe('NOT_REACHED')
  expect(phoneReadiness({ ...alarm, state: 'BLOCKED' }, 'w', at(50), now)).toBe('BLOCKED')
  expect(phoneReadiness(alarm, 'somebody else', at(50), now)).toBe('NEVER')
  expect(phoneReadiness(null, 'w', null, now)).toBe('NEVER')
  expect(phoneReadiness(alarm, 'w', at(-3 * 86_400), now)).toBe('NOT_SEEN')
})

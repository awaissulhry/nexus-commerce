import { describe, expect, it } from 'vitest'
import { inailQuestion, theOneHurt, type HurtPerson } from './owed'
import type { IncidentSeverity } from './rules'

const who = (over: Partial<HurtPerson> = {}): HurtPerson => ({ ours: true, fatal: 'NONE', days: false, none: false, ...over })
const visitor = who({ ours: false })
const asks = (severity: IncidentSeverity | null, ...hurt: HurtPerson[]) => inailQuestion({ kind: 'INJURY', severity, hurt })

describe('what an accident still owes INAIL', () => {
  it('asks nothing while nobody said how serious it is, of a small injury, and of what hurt nobody', () => {
    for (const severity of [null, 'NONE', 'FIRST_AID'] as const) expect(asks(severity, who())).toBeNull()
    expect(inailQuestion({ kind: 'NEAR_MISS', severity: 'LOST_DAYS', hurt: [] })).toBeNull()
  })

  it('lost days: one truthful answer for each hurt person of ours; none is an answer', () => {
    expect(asks('LOST_DAYS')).toBe('NOBODY')
    expect(asks('LOST_DAYS', visitor)).toBeNull()
    expect(asks('LOST_DAYS', who(), who({ days: true }))).toBe('DAYS')
    // One stays at home, the other has a scratch.
    expect(asks('LOST_DAYS', who({ none: true }), who({ days: true }))).toBeNull()
  })

  it('fatal: whose report it is, until it stands; then the others are asked too', () => {
    expect(asks('FATAL')).toBe('NOBODY')
    expect(asks('FATAL', who(), who())).toBe('WHOSE')
    expect(asks('FATAL', who({ fatal: 'RUNS' }), who())).toBe('DAYS')
    expect(asks('FATAL', who({ fatal: 'RUNS' }), who({ days: true }))).toBeNull()
  })

  it('a sent report of a fatal accident does not end it: the normal one is asked, until it is written or not needed', () => {
    expect(asks('FATAL', who({ fatal: 'SENT' }))).toBe('NORMAL')
    expect(asks('FATAL', who({ fatal: 'SENT', days: true }))).toBeNull()
    expect(asks('FATAL', who({ fatal: 'SENT', none: true }))).toBeNull()
    // The living first: their hours are not running yet.
    expect(asks('FATAL', who({ fatal: 'SENT' }), who())).toBe('DAYS')
  })

  it('a driver from outside dies and our worker has a bruise: the worker is asked, and their answer ends it', () => {
    expect(asks('FATAL', visitor, who())).toBe('WHOSE')
    expect(asks('FATAL', visitor, who({ none: true }))).toBeNull()
    expect(asks('FATAL', visitor)).toBeNull()
    // Nobody from outside and nobody of ours: then it was not fatal, and somebody must say so.
    expect(asks('FATAL', who({ none: true }))).toBe('WHOSE')
  })

  it('the report starts by itself only where one person is hurt in all, and one of ours', () => {
    const [one, two] = [who(), who()]
    expect(theOneHurt([one])).toBe(one)
    for (const hurt of [[], [one, two], [visitor], [visitor, one]]) expect(theOneHurt(hurt)).toBeNull()
  })
})

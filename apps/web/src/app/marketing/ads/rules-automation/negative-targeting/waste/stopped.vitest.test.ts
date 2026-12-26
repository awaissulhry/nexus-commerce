import { describe, expect, it } from 'vitest'
import { stopped } from './fixtures'
import { byDay, endHeld, endItem, endKind, howSaid, mayKeep, mayLoose, newestFirst, savedOf, savedParts, savedSum, stopActs, stopCounts, stopState, stoppedOf } from './stopped'
import type { StoppedRow } from './wasteTypes'

const of = (over: Partial<StoppedRow> = {}, block: string | null = null) => stoppedOf(stopped(over), block)
const keyword = (over: Partial<StoppedRow> = {}) => of({ id: 'kw:1', kind: 'KEYWORD', state: 'KEPT_PAUSED', keptPaused: { by: { id: 'u', name: 'You' }, at: '2026-11-01T10:00:00Z', until: null, reason: null }, actions: { turnOn: { allowed: true, why: '' }, removeNegative: { allowed: false, why: '' }, release: { allowed: true, why: '' } }, ...over })

describe('what is stopped', () => {
  it('a day that nobody knows stands at the end, both ways', () => {
    const list = ['2026-12-01', null, '2026-10-01', '2026-11-01'], turned = (down: boolean) => [...list].sort((a, b) => (down ? -1 : 1) * byDay(a, b, down))
    // The grid turns the answer round for "newest first": what nobody knows stays last in both.
    expect(turned(true)).toEqual(['2026-12-01', '2026-11-01', '2026-10-01', null])
    expect(turned(false)).toEqual(['2026-10-01', '2026-11-01', '2026-12-01', null])
    expect([of({ id: 'neg:a', since: null }), of({ id: 'neg:b', since: '2026-10-01T00:00:00Z' }), of({ id: 'neg:c', since: '2026-12-01T00:00:00Z' })].sort(newestFirst).map((r) => r.id)).toEqual(['neg:c', 'neg:b', 'neg:a'])
  })
  it('each list counts its own', () => {
    expect(stopCounts([of(), of({ id: 'neg:2', state: 'NOT_AT_AMAZON' }), of({ id: 'neg:3', stillServesIn: 2 }), keyword(), keyword({ id: 'kw:2', state: 'TURNED_ON_ELSEWHERE' })])).toEqual({ all: 5, blocked: 2, paused: 1, on: 1, still: 1, notthere: 1 })
  })
  it('says how and for how long', () => {
    expect(howSaid(of({ match: 'PHRASE', level: 'CAMPAIGN' }).s)).toEqual({ a: 'Blocked, phrase', b: 'whole campaign' })
    expect(howSaid(keyword().s)).toEqual({ a: 'Paused', b: 'always' })
    expect(stopState(keyword({ keptPaused: { by: { id: 'u', name: 'You' }, at: '', until: '2027-01-08', reason: null } })).word).toBe('Paused to 8 Jan')
    expect(stopState(of({ stillServesIn: 1 }))).toMatchObject({ word: 'Runs elsewhere', tone: 'warning' })
  })
})

describe('what it saved', () => {
  it('about how much, and in words why not', () => {
    expect(savedOf(of().s)).toMatchObject({ cents: 3500, tone: 'good' })
    expect(savedOf(of({ effect: { ...stopped().effect!, verdict: 'TOO_EARLY', savedCents: null } }).s).word).toBe('Too early')
    expect(savedOf(of({ effect: null, since: null }).s)).toMatchObject({ word: 'Not known', cents: null })
    expect(savedOf(of({ effect: { ...stopped().effect!, savedCents: undefined } }).s).word).toBe('Hidden')
    expect(savedOf(of({ state: 'NOT_AT_AMAZON' }).s).word).toBe('Nothing')
    expect(savedOf(of({ effect: { ...stopped().effect!, savedCents: -100 } }).s).tone).toBe('warn')
  })
  it('the parts of the sum add up to it', () => {
    const p = savedParts(of().s)!
    expect(p).toEqual({ perDay: 100, days: 37, after: 200, saved: 3500 })
    expect(p.perDay * p.days - p.after).toBe(p.saved)
  })
  it('only what is known is added, each currency alone', () => {
    expect(savedSum([of(), of({ id: 'neg:2', effect: null })])).toContain('35')
    expect(savedSum([of({ effect: null })])).toBeNull()
    expect(savedSum([])).toBe('')
  })
})

describe('the way back', () => {
  it('a keyword goes on, a block opens, one that Amazon never had leaves Nexus', () => {
    expect([endKind(keyword().s), endKind(of().s), endKind(of({ state: 'NOT_AT_AMAZON' }).s)]).toEqual(['on', 'unblock', 'clean'])
    expect([endItem(keyword().s).action, endItem(of().s).action]).toEqual(['TURN_ON', 'REMOVE_NEGATIVE'])
  })
  it('Harvest and the Brain keep their blocks, with the reason', () => {
    const no = { turnOn: { allowed: false, why: '' }, removeNegative: { allowed: false, why: 'Harvest keeps this negative.' }, release: { allowed: false, why: '' } }
    expect(endHeld(of({ owner: { kind: 'HARVEST', name: 'Harvest', id: null }, actions: no }).s)).toContain('Harvest keeps this block')
    expect(stopActs(of({ owner: { kind: 'BRAIN', name: 'Brain', id: 'brain' }, actions: no }), null)[0]).toMatchObject({ kind: 'unblock', held: 'The Brain keeps this block' })
  })
  it('on again outside Nexus: pause again; keeping and letting go only fit a keyword', () => {
    expect(stopActs(keyword({ state: 'TURNED_ON_ELSEWHERE' }), null)).toEqual([{ kind: 'again', label: 'Pause again', held: null }])
    expect([mayKeep(keyword().s), mayKeep(of().s), mayLoose(keyword().s), mayLoose(of().s)]).toEqual([true, false, true, false])
    expect(stopActs(of({}, 'Reading only'), null)[0]!.kind).toBe('accounts')
  })
})

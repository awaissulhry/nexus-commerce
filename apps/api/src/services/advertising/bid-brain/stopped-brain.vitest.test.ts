/**
 * A person has stopped the Brain, or its writes do not arrive: what it had lowered comes back to the bid from BEFORE, whoever looks first. The look every
 * quarter of an hour reads no ad numbers; the full one does, and then the goal would like another bid. All values are made up.
 */
import { describe, expect, it, vi } from 'vitest'
import { decide, ownBefore, ownOfStep, type Decision, type TargetFacts } from './decide.js'
import type { Lane } from './recipe.js'

vi.mock('../../../db.js', () => ({ default: {} }))
const { bidSetBy, planHeldOf } = await import('./load.js')
const { endOfFloor, isExactWrite } = await import('./live-writer.js')
const { endsWhileStopped, storedDecision, whileStopped } = await import('./shadow.js')

const ev = (clicks: number, orders: number, salesCents: number, costCents: number) => ({ clicks, orders, salesCents, costCents })
/** The goal bid is about 16 cents (the rates of plan-hour-ceiling.vitest.test.ts), and of three times the sales about 49. */
const chain = (times: number) => [{ level: 'target' as const, evidence: ev(1, 0, 0, 30) }, { level: 'product' as const, evidence: ev(2300, 20 * times, 162_300 * times, 69_000) }, { level: 'market' as const, evidence: ev(9000, 90 * times, 720_000 * times, 270_000) }]
const OWN = 40, HOUR = 24
const lanes = (cents: number): Lane[] => [{ lane: 'TOP_OF_SEARCH', planPct: 100, maxCpcCents: cents, baseCeilingCents: cents, dynamic: 1 }]
const facts = (currentCents: number, over: Partial<TargetFacts> = {}): TargetFacts => ({
  targetId: 'kw-1', currentCents, dataDay: '2026-10-01', chain: [], listPriceCents: 8990, parentCpcRatio: 0.88,
  goal: { target: { kind: 'ACOS', pct: 20 }, band: { loPct: 18, hiPct: 28 }, phase: 'PROFIT' }, limits: { maxBidCents: 80, maxChangePct: 25 }, ...over,
})
/** Which look comes first: the small one, or a full one whose goal would like a higher or a lower bid. */
const LOOKS = { 'a small look': [], 'a full look that would like more': chain(3), 'a full look that would like less': chain(1) } as const
const looks = Object.entries(LOOKS).map(([name, c]) => [name, [...c]] as const)
/** Where the bid stands when the reason for it is over. */
const LOW: Record<string, Partial<TargetFacts> & { at: number }> = {
  'an hour of the plan had it at 24': { at: HOUR, planHeld: { cents: HOUR, fromCents: OWN, beforeCents: OWN } },
  'a sold-out product had it at 2': { at: 2, restore: { layer: 'stock', heldCents: 2, beforeCents: OWN, foundCents: OWN } },
  'a low hour had it at 3': { at: 3, restore: { layer: 'min_bid_hour', heldCents: 3, beforeCents: OWN, foundCents: OWN } },
  'it was sold out in an hour that had it at 24': { at: 2, restore: { layer: 'stock', heldCents: 2, beforeCents: OWN, foundCents: HOUR } },
}
/** One look of a stopped Brain: what it sends, and what it keeps for the next look. */
const look = (f: TargetFacts) => {
  const d = endsWhileStopped(decide(f), f), sent = d.action === 'write' ? endOfFloor(d, ownBefore(f)) : null
  const stored = whileStopped(storedDecision(d, sent ? { sent: 'queued', outboundQueueId: 'q', actionLogId: 'l', ...(sent.bidCents !== d.bidCents ? { heldAt: { cents: sent.bidCents, why: 'stopped' } } : {}) } : { sent: 'deferred', why: 'stopped' }, ownBefore(f)), f)
  return { sends: sent?.bidCents ?? null, stored }
}
const next = (d: Decision, at: number) => planHeldOf(new Map([['kw-1', { action: d.action, layer: d.layer, currentCents: d.currentCents, decidedCents: d.bidCents, beforeHour: d.beforeHour ?? null, createdAt: new Date(), lastStep: null }]])).get('kw-1') ?? { cents: at, fromCents: at, beforeCents: at }

describe('the Brain is stopped, and the reason for the low bid is over', () => {
  it.each(Object.keys(LOW).flatMap((w) => looks.map(([l, c]) => [w, l, c] as const)))('🔴 %s, and %s comes first: the bid from before goes out', (where, _look, c) => {
    const { at, ...low } = LOW[where]!
    expect(look(facts(at, { ...low, chain: c })).sends).toBe(OWN)
  })
  it.each(looks)('🔴 the hour still has it at 24, and %s comes: nothing goes out, and its own bid is not forgotten', (_look, c) => {
    const f = facts(HOUR, { chain: c, lanes: lanes(HOUR), planHeld: { cents: HOUR, fromCents: OWN, beforeCents: OWN } }), a = look(f)
    expect(a.sends).toBeNull()
    expect(look(facts(HOUR, { planHeld: next(a.stored, HOUR) })).sends).toBe(OWN)
  })
  it.each(looks)('nothing holds the bid low, and %s comes: nothing goes out, also not for an hour that begins', (_look, c) => {
    for (const hour of [{}, { lanes: lanes(HOUR) }]) {
      const a = look(facts(OWN, { chain: c, ...hour })); expect(a.sends).toBeNull()
      expect(ownBefore(facts(OWN, { planHeld: next(a.stored, OWN) }))).toBeNull() // its own bid is the one that stands
    }
  })
  it.each(looks)('🔴 sold out is over, but the stock is still small (%s): it goes up as far as the small stock allows, not to stay at 2 cents', (_look, c) => {
    const { sends } = look(facts(2, { chain: c, restore: { layer: 'stock', heldCents: 2, beforeCents: OWN, foundCents: OWN }, overrides: { stock: { coverFactor: 0.5, by: 'a test' } as never } }))
    expect(sends).toBe(OWN / 2)
  })
  it('🔴 sold out is over in a low hour of 3 cents: up to those 3', () => {
    expect(look(facts(2, { restore: { layer: 'stock', heldCents: 2, beforeCents: OWN, foundCents: OWN }, overrides: { minBidHour: { floorCents: 3 } } })).sends).toBe(3)
  })
  it('sold out still: nothing goes out', () => {
    for (const c of Object.values(LOOKS)) expect(look(facts(2, { chain: [...c], restore: { layer: 'stock', heldCents: 2, beforeCents: OWN, foundCents: OWN }, overrides: { stock: { notBuyable: true, stopBidCents: 2, by: 'a test' } as never } })).sends).toBeNull()
  })
  it('the bid from before is not known: nothing goes out', () => { expect(look(facts(2, { restore: { layer: 'stock', heldCents: 2, beforeCents: null } })).sends).toBeNull() })
})

it('🔴 nobody has stopped it: from one very low bid to another at once, but a small stock lets it up in steps', () => {
  const up = (layer: Decision['layer'], bidCents: number) => isExactWrite({ layer, currentCents: 2, bidCents })
  expect([up('min_bid_hour', 3), up('stop', 4), up('stock', 3)]).toEqual([true, true, true])
  expect([up('stock', 32), up('phase', 8), up('stop', 8), up('stop', 5)]).toEqual([false, false, false, false])
})

describe('a bid that went up and did not arrive', () => {
  const lost = { action: 'write', mode: 'LIVE', sent: 'queued', failedLater: true }
  it('🔴 the way back from a floor that had found the 24 of an hour: the bid from before is still its own', () => {
    expect(bidSetBy({ ...lost, layer: 'restore', currentCents: 3, decidedCents: OWN, restoreBefore: HOUR, ownBefore: OWN })).toBe(OWN)
    expect(bidSetBy({ ...lost, layer: 'restore', currentCents: 3, decidedCents: 52, restoreBefore: OWN, ownBefore: OWN })).toBe(OWN)
    expect(bidSetBy({ ...lost, layer: 'restore', currentCents: 3, decidedCents: 52, restoreBefore: OWN })).toBe(OWN) // a row of the release before
  })
  it('🔴 a write up that went only a step of its way: the step is nobody\'s own bid', () => {
    const step = (over: object) => ownOfStep({ layer: 'goal', wish: 52, went: 30, before: OWN, ...over })
    expect([step({}), step({ wish: 36 }), step({ layer: 'limit', wish: 36 })]).toEqual([OWN, 36, 36]) // never above the bid from before; a lower wish is its own by now
    expect([step({ went: null }), step({ before: null }), step({ wish: 30 }), step({ layer: 'stock' }), step({ layer: 'restore' })]).toEqual([null, null, null, null, null])
    const row = { action: 'write', mode: 'LIVE', sent: 'queued', layer: 'goal', currentCents: HOUR, decidedCents: 52 }
    expect([bidSetBy({ ...row, went: 30, ownBefore: OWN }), bidSetBy({ ...row, went: 30 }), bidSetBy({ ...row, ownBefore: OWN })]).toEqual([OWN, 30, 52])
  })
  it('🔴 only the bid that stood may go now (the dial asks first): the higher one of its own waits, and is not forgotten', () => {
    const f = facts(2, { restore: { layer: 'stock', heldCents: 2, beforeCents: OWN, foundCents: HOUR } }), d = decide(f)
    expect([d.bidCents, d.restoreBeforeCents]).toEqual([OWN, HOUR])
    expect(storedDecision(d, { sent: 'queued', outboundQueueId: 'q', actionLogId: 'l', heldAt: { cents: HOUR, why: 'the dial' } }, ownBefore(f))).toMatchObject({ bidCents: HOUR, beforeHour: OWN })
  })
})

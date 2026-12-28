/** Nexus Brain in words. Every name and number is made up. */
import { describe, expect, it } from 'vitest'
import type { AdsBrainPartNow, AdsBrainProduct } from '@nexus/shared/ads-brain'
import { ALL_PARTS, aloneOf, closedOf, everyStops, heldAlone, heldWords, othersWords, otherStop, ownStop, PART, reachedBy, rowOf, startBody, startEveryBody, stepBody, stopBody, type Part } from './brainWords'

const now = (over: Partial<AdsBrainPartNow> = {}): AdsBrainPartNow => ({ step: 'WATCH', does: 'WATCH', held: null, stop: null, by: null, at: null, may: ['OFF', 'WATCH', 'ASK', 'AUTO'], ...over })
const product = (parts: Partial<Record<Part, AdsBrainPartNow>> = {}, over: Partial<AdsBrainProduct> = {}): AdsBrainProduct => ({ id: 'lamp|IT', productId: 'lamp', market: 'IT', name: 'Desk lamp', sku: 'L', imageUrl: null, enrolled: true, campaigns: 3, live: 0, shared: 0, waiting: 0, parts: { ...(Object.fromEntries(ALL_PARTS.map((p) => [p, now()])) as AdsBrainProduct['parts']), ...parts }, ...over })
const auto = now({ step: 'AUTO', does: 'AUTO' }), stop = { by: 'Kim', at: '2026-01-01', why: null, market: null, everywhere: true }

describe('what works alone', () => {
  it('counts every part, also the ones that stand only in the window', () => { expect(aloneOf([product({ budgets: auto, portfolioCap: auto, biddingStrategy: auto })]).map((r) => r.part)).toEqual(['budgets', 'portfolioCap', 'biddingStrategy']) })
  it('a part that is held does not work alone, and is not forgotten', () => {
    const p = [product({ budgets: now({ step: 'AUTO', does: 'WATCH', held: 'stopped', stop }), state: auto })]
    expect([aloneOf(p).map((r) => r.part), heldAlone(p).map((r) => [r.part, heldWords(r.now)])]).toEqual([['state'], [['budgets', 'Stopped for every product']]])
  })
})
describe('the steps', () => {
  it('a step the server does not take is closed with its reason', () => { expect(closedOf('hours', now({ may: ['OFF', 'WATCH', 'ASK'] }), 'AUTO')).toBe(PART.hours.why); expect(closedOf('budgets', now(), 'AUTO')).toBeNull() })
  it('the bidding type may only get less here', () => { expect([closedOf('biddingStrategy', now(), 'ASK'), closedOf('biddingStrategy', auto, 'WATCH')]).toEqual([PART.biddingStrategy.why, null]) })
})
describe('what is sent', () => {
  const r = rowOf(product({ budgets: auto }), 'budgets')
  it('one product, one market, one part', () => {
    expect(stepBody(r, 'ASK')).toMatchObject({ op: 'set-level', productId: 'lamp', market: 'IT', lever: 'budgets', level: 'PROPOSE', approve: true })
    expect(stopBody(r)).toMatchObject({ op: 'kill', productId: 'lamp', market: 'IT', lever: 'budgets' })
  })
  it('🔴 a line starts only its own product: a stop for every product has no start there', () => {
    const own = now({ held: 'stopped', stop: { ...stop, everywhere: false, market: 'IT' } }), every = now({ held: 'stopped', stop })
    expect([ownStop(own), ownStop(every), startBody(rowOf(product({ budgets: every }), 'budgets'))]).toMatchObject([true, false, { op: 'end', lever: 'budgets', productId: 'lamp', market: 'IT' }])
  })
  it('🔴 a stop for every product names all it reaches, who works alone first, and is sent for a market or for all', () => {
    const held = (step: 'AUTO' | 'WATCH', everywhere = true) => now({ step, held: 'stopped', stop: { ...stop, everywhere } }), of = (id: string, market: string, n: AdsBrainPartNow) => product({ budgets: n }, { id: `${id}|${market}`, productId: id, market, name: id })
    const all = [of('cup', 'IT', held('WATCH')), of('lamp', 'IT', held('AUTO')), of('vase', 'DE', held('AUTO')), of('mat', 'IT', held('AUTO', false)), of('pan', 'IT', now())], [one, two] = everyStops([{ ...stop, part: 'budgets' }, { ...stop, part: 'budgets', market: 'IT' }])
    expect([reachedBy(all, one!).map((x) => [x.product.name, x.now.step]), reachedBy(all, two!).map((x) => x.product.name)]).toEqual([[['lamp', 'AUTO'], ['vase', 'AUTO'], ['cup', 'WATCH']], ['lamp', 'cup']])
    // 🔴 Two stops hold Italy: with one of them ticked it stays stopped there; with both it starts. Germany has only the first.
    const [it, de] = [rowOf(all[1]!, 'budgets'), rowOf(all[2]!, 'budgets')], both = [one!, two!], ticked = (...s: string[]) => new Set(s)
    expect([otherStop(it, one!, both, ticked(one!.id))?.id, otherStop(it, one!, both, ticked(one!.id, two!.id)), otherStop(de, one!, both, ticked(one!.id))]).toEqual([two!.id, null, null])
    expect([startEveryBody(one!), startEveryBody(two!)]).toEqual([{ op: 'end', lever: 'budgets', why: expect.any(String), approve: true }, { op: 'end', lever: 'budgets', market: 'IT', why: expect.any(String), approve: true }])
  })
})

describe('who else sets the bids of a campaign', () => {
  it('three names, then how many more', () => { expect(othersWords([])).toBeNull(); expect(othersWords(['A', 'B', 'C'])).toBe('A, B, C'); expect(othersWords(['A', 'B', 'C', 'D', 'E'])).toBe('A, B, C and 2 more') })
})

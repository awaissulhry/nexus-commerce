/** Nexus Brain in words. Every name and number is made up. */
import { describe, expect, it } from 'vitest'
import type { AdsBrainPartNow, AdsBrainProduct } from '@nexus/shared/ads-brain'
import { ALL_PARTS, aloneOf, closedOf, heldAlone, heldWords, PART, rowOf, startBody, stepBody, stopBody, type Part } from './brainWords'

const now = (over: Partial<AdsBrainPartNow> = {}): AdsBrainPartNow => ({ step: 'WATCH', does: 'WATCH', held: null, stop: null, by: null, at: null, may: ['OFF', 'WATCH', 'ASK', 'AUTO'], ...over })
const product = (parts: Partial<Record<Part, AdsBrainPartNow>> = {}, over: Partial<AdsBrainProduct> = {}): AdsBrainProduct => ({ id: 'lamp|IT', productId: 'lamp', market: 'IT', name: 'Desk lamp', sku: 'L', imageUrl: null, enrolled: true, campaigns: 3, live: 0, shared: 0, waiting: 0, parts: { ...(Object.fromEntries(ALL_PARTS.map((p) => [p, now()])) as AdsBrainProduct['parts']), ...parts }, ...over })
const auto = now({ step: 'AUTO', does: 'AUTO' }), stop = { by: 'Kim', at: '2026-01-01', why: null, market: null, everywhere: true }

describe('what works alone', () => {
  it('counts every part, also the ones that stand only in the window', () => { expect(aloneOf([product({ budgets: auto, portfolioCap: auto, biddingStrategy: auto })]).map((r) => r.part)).toEqual(['budgets', 'portfolioCap', 'biddingStrategy']) })
  it('a part that is held does not work alone, and is not forgotten', () => {
    const p = [product({ budgets: now({ step: 'AUTO', does: 'WATCH', held: 'stopped', stop }), state: auto })]
    expect([aloneOf(p).map((r) => r.part), heldAlone(p).map((r) => [r.part, heldWords(r.now)])]).toEqual([['state'], [['budgets', 'Stopped']]])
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
  it('the way back of a stop ends the stop that holds: of every product, or of this one', () => {
    const { productId: _, ...every } = startBody({ ...r, now: now({ stop }) }) as Record<string, unknown>
    expect([every.lever, 'productId' in startBody({ ...r, now: now({ stop }) }), startBody({ ...r, now: now({ stop: { ...stop, everywhere: false, market: 'IT' } }) })]).toMatchObject(['budgets', false, { productId: 'lamp', market: 'IT' }])
  })
})

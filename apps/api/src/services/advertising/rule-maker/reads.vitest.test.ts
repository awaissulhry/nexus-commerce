import { describe, expect, it } from 'vitest'
import { maybeTranslateAdsRule } from '../ads-rule-adapter.service.js'
import { matchOf } from './places.js'
import { asWritten, missesOf, readChecks, readsOf } from './reads.js'
import { kindOfDraft } from './try.js'

const conditions = [
  { conditions: [{ metric: 'ACOS', op: 'gt', value: '35', scope: 'ros' }, { metric: 'Clicks', op: 'gte', value: '10' }], action: { op: 'decPct', value: '30', placeTarget: 'ros' } },
  { conditions: [{ metric: 'Sales', op: 'eq', value: '0' }], action: { op: 'set', value: '0', placeTarget: 'pdp' } },
]
const blocks = maybeTranslateAdsRule({ id: 'x', actions: [{ type: 'placement', campaigns: [] }], conditions })!.blocks!
const parts = readChecks(conditions, blocks)

describe('what the test of a rule says about numbers', () => {
  it('reads each check where the rule itself reads it, in the units of the page', () => {
    expect(parts.map((p) => p.map((c) => [c.key, c.leaf.field]))).toEqual([[['ros:ACOS', 'placement.ros.acos'], ['Clicks', 'campaign.clicks']], [['Sales', 'campaign.salesCents']]])
    expect(readsOf({ campaign: { clicks: 12, salesCents: 0 }, placement: { ros: { acos: 0.41237 } } }, parts)).toEqual({ 'ros:ACOS': 41.237, Clicks: 12, Sales: 0 })
    // No number is null, never 0.
    expect(readsOf({ campaign: { clicks: 12 }, placement: { ros: {} } }, parts)).toEqual({ 'ros:ACOS': null, Clicks: 12, Sales: null })
    expect([asWritten('adTarget.bidCents', 45), asWritten('campaign.budgetUtilization', 1.2), asWritten('adTarget.roas', 4.1), asWritten('adTarget.sovPct', 0.0123), asWritten('x', undefined)]).toEqual([0.45, 120, 4.1, 1.23, null])
  })

  it('counts by the first check that stops each one, and tells "no number" from "does not fit"', () => {
    const at = (acos: number | undefined, clicks: number) => ({ campaign: { clicks, salesCents: 500 }, placement: { ros: { ...(acos == null ? {} : { acos }) } } })
    expect(missesOf([at(0.1, 50), at(0.2, 50), at(undefined, 50), at(0.9, 3)], parts)).toEqual([
      { key: 'ros:ACOS', metric: 'ACOS', scope: 'ros', op: 'gt', value: '35', none: 1, no: 2 },
      { key: 'Clicks', metric: 'Clicks', scope: null, op: 'gte', value: '10', none: 0, no: 1 },
    ])
  })

  it('knows the kind of a draft by the name a stored rule carries', () => {
    expect(kindOfDraft([{ type: 'keyword-tracker' }])).toBe('keyword-tracker')
    expect([kindOfDraft([{ type: 'bid_down' }]), kindOfDraft([]), kindOfDraft(null)]).toEqual([null, null, null])
  })

  it('one word for the keywords of an ad group', () => {
    expect(matchOf(new Map([['exact', 4]]), false)).toBe('exact')
    expect(matchOf(new Map([['exact', 4], ['broad', 1]]), false)).toBe('mixed')
    expect([matchOf(new Map(), false), matchOf(new Map([['product', 2]]), true)]).toEqual(['none', 'auto'])
  })
})

/** Quality check › "Claim to supplier": which pieces go into a claim, one claim for each shipment, the body and the answer in words. */
import { describe, expect, it } from 'vitest'
import { claimBody, claimDone, claimGroups, claimHeld, claimPlan, claimRefusal, claimTitle, leftOutWords, setClaimTake } from './claimModel'
import { claimedAmongPassed, claimedAmongScrapped, claimedWords, planOf, qcRowOf, scrapClaim, type QueueItem } from './qcModel'

const row = (id: string, ship: string, held: number, over: { claimed?: number; supplier?: string | null; cost?: number | null; failed?: number } = {}) => qcRowOf({
  itemId: id, sku: id.toUpperCase(), quantityExpected: 20, quantityReceived: 20, quantityHeld: held, quantityFailed: over.failed ?? 0, photoUrls: [],
  product: { title: `Jacket ${id}`, variant: null, thumbnailUrl: null }, heldSince: null, unitCostCents: over.cost === undefined ? 1000 : over.cost,
  claimed: { held: over.claimed ?? 0, failed: 0, passed: 0, problems: [] },
  shipment: { id: ship, type: over.supplier === null ? 'MANUFACTURING' : 'SUPPLIER', status: 'RECEIVING', reference: `REF-${ship}`, supplier: over.supplier === null ? null : { id: 's', name: over.supplier ?? 'Riders Gear' }, currencyCode: 'EUR' },
} as QueueItem, null)

const a = row('a', 's1', 5, { claimed: 3 }), b = row('b', 's1', 2, { cost: null }), c = row('c', 's2', 4, { supplier: 'Moto Textil' }), own = row('own', 's3', 1, { supplier: null }), done = row('done', 's1', 2, { claimed: 2 })

describe('what can be claimed', () => {
  it('🔴 only pieces that stand in no claim, one claim for each shipment, the count the screen saw goes along', () => {
    const plan = claimPlan([a, b, c, own, done], 'HELD')
    expect(plan.map((l) => [l.row.id, l.take, l.seen])).toEqual([['a', 2, 5], ['b', 2, 2], ['c', 4, 4]])
    const groups = claimGroups(plan)
    expect(groups.map((g) => [g.supplier, g.title, g.units, g.money])).toEqual([['Riders Gear', 'REF-s1', 4, '€20.00 + 1 line not priced'], ['Moto Textil', 'REF-s2', 4, '€40.00']])
    expect(claimTitle(groups)).toBe('Claim 8 pieces in 2 claims')
    expect(claimTitle(groups.slice(1))).toBe('Claim 4 pieces from the supplier')
    expect(claimBody(setClaimTake(plan, 'b', 'HELD', 0), 'HELD', ' Seam open ')).toEqual({ reason: 'Seam open', lines: [
      { shipmentId: 's1', itemId: 'a', from: 'HELD', quantity: 2, expectedQuantity: 5 }, { shipmentId: 's2', itemId: 'c', from: 'HELD', quantity: 4, expectedQuantity: 4 },
    ] })
    // Never more than the free pieces, whatever is typed.
    expect(setClaimTake(plan, 'a', 'HELD', '9')[0].take).toBe(2)
    expect(leftOutWords([a, b, c, own, done], 'HELD')).toBe('Left out: 5 pieces stand in a claim already; OWN: no supplier on the shipment.')
    expect(leftOutWords([b, c], 'HELD')).toBeNull()
  })
  it('the button says why it is held', () => {
    expect([claimHeld([a], 'HELD'), claimHeld([done], 'HELD'), claimHeld([own], 'HELD')]).toEqual([null, 'All these pieces stand in a claim already', 'No supplier stands on these shipments: there is nobody to claim from'])
  })
  it('🔴 a scrap takes claimed pieces first and asks for the rest only; a pass takes the unclaimed ones first', () => {
    expect([claimedAmongScrapped(a, 'HELD', 2), claimedAmongScrapped(a, 'HELD', 5), claimedAmongPassed(a, 'HELD', 2), claimedAmongPassed(a, 'HELD', 4)]).toEqual([2, 3, 0, 2])
    expect(scrapClaim(planOf([a, c], 'HELD'), 'HELD')).toEqual({ claimed: 3, fresh: 6, cents: 6000, unpriced: 0 })
    expect([claimedWords(a, 'HELD'), claimedWords(c, 'HELD')]).toEqual(['3 claimed', null])
  })
})

describe('the answer in words', () => {
  const made = { shipmentId: 's1', discrepancyId: 'd', supplier: 'Riders Gear', shipment: 'REF-s1', lines: 2, units: 5 }
  it('made, partly made, refused, no answer', () => {
    expect(claimDone({ claims: [made] })).toBe('1 claim made. Riders Gear, REF-s1: 5 pieces.')
    expect(claimDone({ claims: [] })).toBeNull()
    expect(claimRefusal(200, { claims: [made], refused: [{ shipmentId: 's2', code: 'COUNT_MOVED', error: 'REF-s2: the count changed meanwhile.' }] })).toEqual({ title: '1 shipment without a claim', text: 'REF-s2: the count changed meanwhile.', reload: true })
    expect(claimRefusal(409, { refused: [{ shipmentId: 's2', code: 'NO_SUPPLIER', error: 'REF-s2 has no supplier.' }] })).toMatchObject({ title: 'Nothing was claimed', reload: false })
    expect(claimRefusal(null, null).text).toContain('each claim is made once')
  })
})

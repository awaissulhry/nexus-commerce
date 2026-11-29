import { describe, expect, it } from 'vitest'
import { priceFrom } from '../pricelists/pricelists'
import { agreedOrListPrice, UNIT_PRICE_SOURCES, type AgreedOrListPriceAsk } from './agreed-or-list-price'

/**
 * owr-b-2 step 2.4: the ONE price function's stub. Its body is today's list chain (priceFrom), unchanged; owr-s4-1 replaces the
 * body (agreed first, then the offer, the list as the fallback) and adds its own cases. What stays true after owr-s4-1 is pinned
 * here: with no agreed or offered price, the answer IS today's list price — one price source, never a second.
 */

const chain = [
  { listId: 'P1', versionId: 'p1v1', entries: [{ styleId: 'JKT', colourwayId: null, unitPrice: '420.000000' }, { styleId: 'JKT', colourwayId: 'RED', unitPrice: '430.000000' }] },
  { listId: 'BASE', versionId: 'b1', entries: [{ styleId: 'JKT', colourwayId: null, unitPrice: '450' }, { styleId: 'JKT2', colourwayId: null, unitPrice: '410' }] },
]
const ask = (styleId: string, colourwayId: string, more: Partial<AgreedOrListPriceAsk> = {}): AgreedOrListPriceAsk => ({
  partyId: 'party-rossi-moto-club',
  styleId,
  colourwayId,
  materialValueId: null,
  orderQuantity: 12,
  day: '2027-03-01',
  ...more,
})

describe('agreedOrListPrice — the one price function (stub: today\'s list chain)', () => {
  it('names its sources: agreed, offered, list', () => {
    expect(UNIT_PRICE_SOURCES).toEqual(['AGREED', 'OFFER', 'LIST'])
  })

  it('with no agreed price, answers today\'s list price — the colourway\'s own, else the style\'s, else the list it falls back to', () => {
    expect(agreedOrListPrice(ask('JKT', 'RED'), { listChain: chain, agreed: [] })).toEqual({ unitPrice: '430', source: 'LIST', list: { unitPrice: '430', listId: 'P1', versionId: 'p1v1', colourwayPrice: true, depth: 0 } })
    expect(agreedOrListPrice(ask('JKT', 'BLK'), { listChain: chain, agreed: [] })).toMatchObject({ unitPrice: '420', source: 'LIST', list: { colourwayPrice: false, depth: 0 } })
    expect(agreedOrListPrice(ask('JKT2', 'BLK'), { listChain: chain, agreed: [] })).toMatchObject({ unitPrice: '410', source: 'LIST', list: { listId: 'BASE', depth: 1 } })
  })

  it('is one price source: its LIST answer equals priceFrom for every style and colourway, whatever the leather, quantity or day', () => {
    const variants: readonly Partial<AgreedOrListPriceAsk>[] = [{}, { materialValueId: 'leather-cow-1-2mm' }, { orderQuantity: 1 }, { day: '2026-12-31' }]
    for (const [styleId, colourwayId] of [['JKT', 'RED'], ['JKT', 'BLK'], ['JKT2', 'BLK'], ['NONE', 'BLK']] as const) {
      for (const more of variants) {
        const answer = agreedOrListPrice(ask(styleId, colourwayId, more), { listChain: chain, agreed: [] })
        expect(answer?.list ?? null, `${styleId} ${colourwayId}`).toEqual(priceFrom(chain, styleId, colourwayId))
        expect(answer?.unitPrice ?? null).toBe(priceFrom(chain, styleId, colourwayId)?.unitPrice ?? null)
      }
    }
  })

  it('answers null when nothing prices it ("no agreed price yet": a price holder sets it)', () => {
    expect(agreedOrListPrice(ask('NONE', 'BLK'), { listChain: chain, agreed: [] })).toBeNull()
    expect(agreedOrListPrice(ask('JKT', 'RED'), { listChain: [], agreed: [] })).toBeNull()
  })
})

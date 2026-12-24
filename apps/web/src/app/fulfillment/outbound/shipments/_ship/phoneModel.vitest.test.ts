/**
 * Outbound › Shipments on a phone (board O18LabelToBuyPhone): the card's grey line, its button per tab, the first five
 * cards and "Show n more", and the tabs with Select.
 */
import { describe, expect, it } from 'vitest'
import { CARD_SORT_CHOICES, PHONE_FIRST, cardAction, cardCarrierLine, cardLineWords, cardSortOf, cardsShown, phoneBulkTabs, phoneTicks, shipSortOf } from './phoneModel'
import type { RateRead } from './shipmentsModel'

const READ: RateRead = { state: 'read', rate: { id: 's1', priceEur: 6.2, carrier: 'GLS', serviceName: 'GLS Business Parcel 0-2 kg', source: 'SENDCLOUD' } }

describe('cardCarrierLine', () => {
  it('Label to buy: carrier · service · rate €6.20 (no tracking yet)', () => {
    expect(cardCarrierLine({ carrier: 'Sendcloud', service: 'GLS Business Parcel 0-2 kg' }, null, 'label_to_buy', READ))
      .toBe('Sendcloud · GLS Business Parcel 0-2 kg · rate €6.20')
  })
  it('no rate read yet, or none: no rate words', () => {
    expect(cardCarrierLine({ carrier: 'Sendcloud', service: 'GLS' }, null, 'label_to_buy', { state: 'reading' })).toBe('Sendcloud · GLS')
    expect(cardCarrierLine({ carrier: 'Sendcloud', service: 'GLS' }, null, 'label_to_buy', { state: 'none', reason: 'x' })).toBe('Sendcloud · GLS')
  })
  it('a manual carrier with no service is just "Manual carrier"', () => {
    expect(cardCarrierLine({ carrier: 'Manual carrier', service: '' }, null, 'label_to_buy')).toBe('Manual carrier')
  })
  it('other tabs: the tracking number, never the rate; none (Trash with no label) → no placeholder words', () => {
    expect(cardCarrierLine({ carrier: 'Sendcloud', service: 'GLS' }, '91204401094', 'in_transit', READ)).toBe('Sendcloud · GLS · 91204401094')
    expect(cardCarrierLine({ carrier: 'Sendcloud', service: 'GLS' }, null, 'exceptions')).toBe('Sendcloud · GLS')
    expect(cardCarrierLine({ carrier: 'Sendcloud', service: 'GLS' }, '', 'trash')).toBe('Sendcloud · GLS')
  })
})

describe('cardLineWords (phone boards O18p, O34p)', () => {
  it('title with the variant, the SKU and "× qty" apart, the other lines counted; no line → null', () => {
    const glove = { sku: 'XAVIA-GLV-RED-S', title: 'XAVIA Summer Gloves', variant: 'Red · S', qty: 1, image: null }
    expect(cardLineWords([glove])).toEqual({ title: 'XAVIA Summer Gloves · Red · S', sku: 'XAVIA-GLV-RED-S', qty: '× 1', more: 0, image: null })
    expect(cardLineWords([{ ...glove, title: null, variant: ' ' }, glove])).toMatchObject({ title: 'XAVIA-GLV-RED-S', more: 1 })
    expect(cardLineWords([])).toBeNull()
  })
})

describe('cardAction', () => {
  it('Label to buy: Buy label; a manual carrier Enter tracking, then Mark shipped', () => {
    expect(cardAction({ carrierCode: 'SENDCLOUD', orderId: 'o1' }, 'label_to_buy', false)).toBe('buy')
    expect(cardAction({ carrierCode: 'MANUAL', orderId: 'o1' }, 'label_to_buy', false)).toBe('track')
    // Saved a moment ago, or days ago: the page said "Enter tracking" again after a reload, as if it were lost.
    expect(cardAction({ carrierCode: 'MANUAL', orderId: 'o1' }, 'label_to_buy', true)).toBe('ship')
    expect(cardAction({ carrierCode: 'MANUAL', orderId: 'o1', trackingNumber: 'TEST123' }, 'label_to_buy', false)).toBe('ship')
  })
  it('Label printed: Mark shipped; every other tab: Open (none without an order)', () => {
    expect(cardAction({ carrierCode: 'SENDCLOUD', orderId: 'o1' }, 'label_printed', false)).toBe('ship')
    for (const tab of ['in_transit', 'delivered', 'exceptions', 'trash'] as const) {
      expect(cardAction({ carrierCode: 'SENDCLOUD', orderId: 'o1' }, tab, false)).toBe('open')
      expect(cardAction({ carrierCode: 'SENDCLOUD', orderId: null }, tab, false)).toBeNull()
    }
  })
})

describe('cardsShown', () => {
  it('five cards, then "Show n more"; all after the press; no button at five or fewer', () => {
    expect(PHONE_FIRST).toBe(5)
    expect(cardsShown(13, false)).toEqual({ take: 5, more: 'Show 8 more' })
    expect(cardsShown(13, true)).toEqual({ take: 13, more: null })
    expect(cardsShown(5, false)).toEqual({ take: 5, more: null })
    expect(cardsShown(0, false)).toEqual({ take: 0, more: null })
  })
})

describe('phoneTicks', () => {
  const all = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
  const shown = all.slice(0, 5)
  it('select-all on the five shown ticks all seven; again unticks all seven', () => {
    expect(phoneTicks([], shown, shown, all)).toEqual(all)
    expect(phoneTicks(['c'], shown, shown, all)).toEqual(all)
    expect(phoneTicks(all, ['f', 'g'], shown, all)).toEqual([])
  })
  it('one card ticked or unticked stays one; no cut → the list’s own answer', () => {
    expect(phoneTicks([], ['a'], shown, all)).toEqual(['a'])
    expect(phoneTicks(['a', 'b'], ['b'], shown, all)).toEqual(['b'])
    expect(phoneTicks([], ['a', 'b'], ['a', 'b'], ['a', 'b'])).toEqual(['a', 'b'])
  })
})

describe('phoneBulkTabs', () => {
  it('Select on Label to buy, Label printed, Exceptions and Trash only', () => {
    expect(['label_to_buy', 'label_printed', 'in_transit', 'delivered', 'exceptions', 'trash'].filter((t) => phoneBulkTabs(t as never)))
      .toEqual(['label_to_buy', 'label_printed', 'exceptions', 'trash'])
  })
})

describe("the cards' sort", () => {
  it('offers exactly Newest first / Oldest first, in that order', () => {
    expect(CARD_SORT_CHOICES.map((c) => c.label)).toEqual(['Newest first', 'Oldest first'])
  })
  it('round-trips the page sort through the control value', () => {
    expect(shipSortOf(cardSortOf('newest'))).toBe('newest')
    expect(shipSortOf(cardSortOf('oldest'))).toBe('oldest')
    expect(shipSortOf(CARD_SORT_CHOICES[1].sort)).toBe('oldest')
    expect(shipSortOf(null)).toBe('newest')
  })
})

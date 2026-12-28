/**
 * Outbound › Pack station — server markup of the parts the page draws (Node, no DOM; boards O15PackStation,
 * O16SplitMeasureCustoms): the Item cell, the Split move control, the Scan log, the Label card and the Customs card.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement('a', { href, ...rest }, children as never),
}))

const { CustomsCard, ItemIdentity, LabelCard, MoveControl, PackEndView, ScanLog } = await import('./PackStationParts')
type CustomsPreflight = import('./packModel').CustomsPreflight

const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim()
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el)
const ITEM = { id: 'l2', sku: 'AIREON-VEST-YEL-L', quantity: 2, productId: 'p2', title: 'AIREON Hi-Vis Vest', variant: 'Yellow · L', thumbnailUrl: null }
const noop = () => undefined

describe('lines', () => {
  it('Item: the SKU on the title row, "Title · Variant" under it', () => {
    const out = html(createElement(ItemIdentity, { item: ITEM }))
    expect(out).toMatch(/class="nds-cell-sku[ "]/)
    expect(text(out)).toContain('AIREON-VEST-YEL-L AIREON Hi-Vis Vest · Yellow · L')
  })

  it('Move: − n + of N, each end held with its reason (never plain disabled)', () => {
    const out = html(createElement(MoveControl, { item: ITEM, move: 0, onStep: noop }))
    expect(out).toContain('aria-label="One less of AIREON-VEST-YEL-L"')
    expect(out).toContain('aria-description="Nothing of this line moves yet"')
    expect(out).not.toContain(' disabled=""')
    expect(text(out)).toContain('0 of 2')
  })
})

describe('Scan log', () => {
  it('says it lives on this screen only; empty → Nothing scanned yet', () => {
    expect(text(html(createElement(ScanLog, { log: [] })))).toBe('Scan log On this screen only: Nexus does not store it yet Nothing scanned yet.')
  })

  it('shows the newest six', () => {
    const log = Array.from({ length: 8 }, (_, i) => `14:0${i} SKU ${i}`)
    const out = html(createElement(ScanLog, { log }))
    expect(out.match(/<li/g)).toHaveLength(6)
    expect(out).toContain('14:00 SKU 0')
    expect(out).not.toContain('14:07 SKU 7')
  })
})

describe('Label card', () => {
  const rate = { state: 'ok' as const, rate: { id: 's', priceEur: 5.92, carrier: 'Poste Italiane', serviceName: 'Poste Italiane Crono', serviceCode: 'c', source: 'AMAZON_BUY_SHIPPING', matched: 'SERVICE' as const } }

  it('free: the price on the button and in the head, the line under it', () => {
    const out = text(html(createElement(LabelCard, { rate, readAt: new Date(new Date().setHours(14, 2, 0, 0)), compare: null, printHeld: null, packHeld: null, onPrint: noop, onPack: noop })))
    expect(out).toBe('Label Chosen by the shipping rule · rate read today 14:02 €5.92 Poste Italiane Crono Amazon Buy Shipping Pack + print label · €5.92 One click packs, buys this label for €5.92 and opens the PDF; then the next parcel opens. Mark packed only')
  })

  it('held: the reason on the button and under it; Mark packed only held too', () => {
    const out = html(createElement(LabelCard, { rate, readAt: null, compare: null, printHeld: '1 unit to scan first', packHeld: '1 unit to scan first', onPrint: noop, onPack: noop }))
    expect(out.match(/aria-disabled="true"/g)).toHaveLength(2)
    expect(out.match(/aria-description="1 unit to scan first"/g)).toHaveLength(2)
    expect(text(out)).toContain('Pack + print label · €5.92 1 unit to scan first')
  })
})

describe('Customs card', () => {
  const customs: CustomsPreflight = {
    destinationCountry: 'CH', isInternational: true, currency: 'EUR', totalValue: 263.9, ready: false, issues: [],
    lines: [
      { sku: 'GALE-JKT-BLK-L', productId: 'pj', quantity: 1, totalValue: 189, hsCode: '6201.40', originCountry: 'PK' },
      { sku: 'MOSS-BAG-GRN-12', productId: 'pb', quantity: 1, totalValue: 74.9, hsCode: null, originCountry: 'CN' },
    ],
  }

  it('lines, Action needed, and the product to add the HS code on', () => {
    const out = html(createElement(CustomsCard, { customs }))
    expect(text(out)).toContain('Customs Destination CH · Total €263.90 Action needed')
    expect(text(out)).toContain('GALE-JKT-BLK-L HS 6201.40 Origin PK ×1 · €189.00')
    expect(text(out)).toContain('MOSS-BAG-GRN-12 HS code missing Origin CN ×1 · €74.90')
    expect(out).toContain('href="/products/pb"')
    expect(text(out)).toContain('Opens Product in Nexus')
  })

  it('ready: no held words', () => {
    const out = text(html(createElement(CustomsCard, { customs: { ...customs, ready: true } })))
    expect(out).toContain('Ready')
    expect(out).not.toContain('The label is held')
  })
})

describe('the end after Pack + print label (O15b)', () => {
  const ROW = { id: 'p2', orderRef: '#4466', channel: 'SHOPIFY', market: null, customer: 'Léa Rochat', units: 2 } as import('./packHomeModel').PackRow
  const base = {
    parcelRef: '305-7712004-6620138', stay: false, onOpenNext: noop, onStay: noop, onReprint: noop, onPackHome: noop,
    tryAgain: { word: 'Try again · €5.92', held: null, onPress: noop }, onOtherRate: noop, onLabelToBuy: noop, onOpenOrder: noop,
  }
  const bought = { kind: 'bought' as const, service: 'Poste Italiane Crono', via: 'Amazon Buy Shipping', paid: '€5.92', tracking: 'PQ0420139857IT', labelUrl: null }

  it('bought: head, Next parcel, opening in 3 s, Open now · Stay here · Reprint · Pack home', () => {
    const out = text(html(createElement(PackEndView, { ...base, end: bought, next: { state: 'found', row: ROW } })))
    expect(out).toBe('Packed, label printed 305-7712004-6620138 · Poste Italiane Crono via Amazon Buy Shipping · €5.92 · tracking PQ0420139857IT Next parcel Order #4466 For Shopify · Léa Rochat · 2 units Open the next parcel now Stay here Reprint label Pack home Opening it in 3 seconds…')
  })

  it('stayed: no Stay here, says it stays', () => {
    const out = text(html(createElement(PackEndView, { ...base, stay: true, end: bought, next: { state: 'found', row: ROW } })))
    expect(out).not.toContain('Stay here')
    expect(out).toContain('Staying on this parcel.')
  })

  it('nothing else picked: says so, Open now held with the reason', () => {
    const markup = html(createElement(PackEndView, { ...base, end: bought, next: { state: 'none' } }))
    expect(text(markup)).toContain('Nothing else is picked: no parcel opens by itself.')
    expect(markup).toContain('aria-description="Nothing else is picked"')
    expect(text(markup)).not.toContain('Next parcel')
  })

  it('refused: the carrier words; Try again · € · Choose another rate · Leave it in Label to buy', () => {
    const out = text(html(createElement(PackEndView, { ...base, end: { kind: 'refused', title: 't', body: 'Amazon Buy Shipping answered: "x." No money was spent.', rereadRate: false }, next: { state: 'reading' } })))
    expect(out).toBe('Packed, but the label was not bought Amazon Buy Shipping answered: "x." No money was spent. Try again · €5.92 Choose another rate Leave it in Label to buy')
  })
})

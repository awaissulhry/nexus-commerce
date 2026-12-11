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

const { CustomsCard, ItemIdentity, LabelCard, MoveControl, ScanLog } = await import('./PackStationParts')
type CustomsPreflight = import('./packModel').CustomsPreflight

const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el)
const ITEM = { id: 'l2', sku: 'AIREON-VEST-YEL-L', quantity: 2, productId: 'p2', title: 'AIREON Hi-Vis Vest', variant: 'Yellow · L', thumbnailUrl: null }
const noop = () => undefined

describe('lines', () => {
  it('Item: the SKU on the title row, "Title · Variant" under it', () => {
    const out = html(createElement(ItemIdentity, { item: ITEM }))
    expect(out).toContain('class="nds-cell-sku"')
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
    const out = text(html(createElement(LabelCard, { rate, readAt: new Date(2026, 11, 8, 14, 2), compare: null, printHeld: null, packHeld: null, onPrint: noop, onPack: noop })))
    expect(out).toBe('Label Chosen by the shipping rule · rate read 14:02 €5.92 Poste Italiane Crono Amazon Buy Shipping Pack + print label · €5.92 One click packs, buys this label for €5.92 and opens the PDF. Mark packed only')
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

/**
 * FBA v3 X08 — the supply status on the Inbound window's lines: which lines are urgent, the Urgent line's sentence,
 * the pop-over's next step and the pill's name.
 */
import { describe, expect, it } from 'vitest'
import type { SupplyStatus } from '@nexus/shared/supply-status'
import { supplySample } from '@/design-system/viz/supply/supplySamples'
import { andList, isUrgent, lineSupplyNext, lineSupplyRows, pillCover, pillName, urgentLines, supplyStoryHref, urgentView } from './linesSupplyModel'
import type { WindowLine } from './windowModel'

const line = (sku: string, q: Partial<WindowLine> = {}): WindowLine => ({
  id: `line-${sku}`, sku, productId: `prod-${sku}`, quantityExpected: 10, quantityReceived: 10, quantityHeld: 0, quantityFailed: 0, quantityScrapped: 0, ...q,
})

const OUT_BOTH = supplySample({ sku: 'GALE-JKT-BLK-M', own: { level: 'OUT', units: 0, coverDays: 0 }, fba: { level: 'CRITICAL', units: 11, coverDays: 4 } })
const CRIT_OWN_L = supplySample({ sku: 'GALE-JKT-BLK-L', own: { level: 'CRITICAL', units: 5, coverDays: 4 } })
const CRIT_OWN_G = supplySample({ sku: 'XAVIA-GLV-RED-L', own: { level: 'CRITICAL', units: 5, coverDays: 4 } })
const LOW = supplySample({ sku: 'GALE-JKT-BLK-S', own: { level: 'LOW', units: 9, coverDays: 7 } })
const OK = supplySample({ sku: 'AIREON-HLM-WHT-58', own: { level: 'OK', units: 40, coverDays: 40 } })

const BY_SKU = new Map<string, SupplyStatus>([OUT_BOTH, CRIT_OWN_L, CRIT_OWN_G, LOW, OK].map((s) => [s.sku, s]))
const statusOf = (l: WindowLine) => BY_SKU.get(l.sku) ?? null

// Board X08's shipment: M has 3 held, L 2 held + 1 failed and 2 not here, the gloves are all in.
const LINES: WindowLine[] = [
  line('GALE-JKT-BLK-S', { quantityExpected: 8, quantityReceived: 8 }),
  line('GALE-JKT-BLK-M', { quantityExpected: 12, quantityReceived: 12, quantityHeld: 3 }),
  line('GALE-JKT-BLK-L', { quantityExpected: 12, quantityReceived: 10, quantityHeld: 2, quantityFailed: 1 }),
  line('XAVIA-GLV-RED-L', { quantityExpected: 10, quantityReceived: 10 }),
  line('AIREON-HLM-WHT-58'),
]

describe('lineSupplyRows', () => {
  it('one single row per line with a product; a line with none is left out', () => {
    const rows = lineSupplyRows([line('A'), line('B', { productId: null })])
    expect(rows).toEqual([{ id: 'line-A', kind: 'single', productId: 'prod-A', sku: 'A', sizes: 0, shared: null, tags: [] }])
  })
})

describe('urgent lines', () => {
  it('only Out and Critical are urgent', () => {
    expect(['OUT', 'CRITICAL', 'LOW', 'OK', 'OVER'].map((l) => isUrgent(l as never))).toEqual([true, true, false, false, false])
  })

  it('Out first, then by SKU, once per SKU', () => {
    const twice = [...LINES, line('GALE-JKT-BLK-M', { id: 'second-M' })]
    expect(urgentLines(twice, statusOf).map((u) => u.line.sku)).toEqual(['GALE-JKT-BLK-M', 'GALE-JKT-BLK-L', 'XAVIA-GLV-RED-L'])
  })

  it('andList', () => {
    expect([andList([]), andList(['A']), andList(['A', 'B']), andList(['A', 'B', 'C'])]).toEqual(['', 'A', 'A and B', 'A, B and C'])
  })
})

describe('urgentView', () => {
  it('none when no line is Out or Critical (nor before the statuses are read)', () => {
    expect(urgentView([line('GALE-JKT-BLK-S'), line('AIREON-HLM-WHT-58')], statusOf)).toBeNull()
    expect(urgentView(LINES, () => null)).toBeNull()
  })

  it("board X08: names the SKUs by level and lane, and what receiving them fixes", () => {
    const v = urgentView(LINES, statusOf)!
    expect(v.title).toBe('Urgent · 3 SKUs on this shipment are out or critical')
    expect(v.skus).toEqual(['GALE-JKT-BLK-M', 'GALE-JKT-BLK-L', 'XAVIA-GLV-RED-L'])
    expect(v.sentence).toBe(
      'GALE-JKT-BLK-M (Out · own + Amazon), GALE-JKT-BLK-L and XAVIA-GLV-RED-L (Critical · own). '
      + 'Decide their quality check first: the 6 units waiting there go into stock as soon as they pass. '
      + 'Then receive the 2 units not here yet as soon as they arrive. '
      + 'Outbound re-checks their sends to Amazon on receipt.',
    )
  })

  it('one SKU, all of it in stock already, own only', () => {
    const v = urgentView([line('XAVIA-GLV-RED-L')], statusOf)!
    expect(v.title).toBe('Urgent · 1 SKU on this shipment is out or critical')
    expect(v.sentence).toBe('XAVIA-GLV-RED-L (Critical · own). Their units on this shipment are in stock already: the rest must come on another order.')
  })

  it('a shipment that cannot receive any more does not ask to receive', () => {
    const v = urgentView([line('GALE-JKT-BLK-L', { quantityReceived: 8 })], statusOf, false)!
    expect(v.sentence).not.toContain('receive the')
  })
})

describe('lineSupplyNext', () => {
  it('the line holds the fix: decide its held units first', () => {
    expect(lineSupplyNext(LINES[1], OUT_BOTH)).toEqual({
      words: 'Decide the 3 here first',
      detail: `(the line's "Decide 3"): each unit that passes goes into stock at once. Outbound can then send to Amazon.`,
    })
  })
  it('units not here yet: receive them', () => {
    expect(lineSupplyNext(line('GALE-JKT-BLK-S', { quantityReceived: 6 }), LOW)?.words).toBe('Receive the 4 not here yet')
  })
  it("nothing on the line, or not at risk: the card's own next step", () => {
    expect(lineSupplyNext(LINES[3], CRIT_OWN_G)).toBeNull()
    expect(lineSupplyNext(line('AIREON-HLM-WHT-58', { quantityHeld: 2 }), OK)).toBeNull()
  })
})

describe('the pill', () => {
  it('level + cover, and a name that says what it opens', () => {
    expect(pillCover(OUT_BOTH)).toMatch(/^own 0/)
    expect(pillName('GALE-JKT-BLK-M', OUT_BOTH)).toBe(`Supply status of GALE-JKT-BLK-M: Out, ${pillCover(OUT_BOTH)}. Opens its supply card.`)
  })
})

describe('the supply story link', () => {
  it('opens the product window of the SKU on its Supply story tab', () => {
    expect(supplyStoryHref('GALE-JKT-BLK-M')).toBe('/fulfillment/stock?product=GALE-JKT-BLK-M&tab=supply')
  })
})

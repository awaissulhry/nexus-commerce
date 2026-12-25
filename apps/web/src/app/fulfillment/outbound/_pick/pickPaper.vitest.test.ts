/** "Print" of the pick list: every row is on the paper, and what is not on it is said on it. */
import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { PickLine } from './pickModel'
import { pickPaper, type PickPaperInput } from './pickPaper'

const { PaperSheet } = await import('./Paper')

const row = (n: number, more: Partial<PickLine> = {}): PickLine => ({
  key: `w|A-${n}|SKU-${n}`, warehouse: 'w', warehouseCode: 'IT-MAIN', bin: `A-${n}`, sku: `SKU-${n}`, title: 'Test jacket', variant: 'Black · M', thumbnailUrl: null,
  quantity: 2, onHand: 9, shipBy: null,
  shipments: [{ shipmentId: `s${n % 17}`, orderId: `o${n}`, orderRef: `TEST-${n % 17}`, channel: 'EBAY', market: null, sub: '', fulfilment: null, prime: false, business: false, quantity: 2, held: false, batch: null } as unknown as PickLine['shipments'][number]],
  ...more,
})
const paper = (more: Partial<PickPaperInput> = {}) => {
  const rows = more.rows ?? Array.from({ length: 34 }, (_, n) => row(n + 1))
  return pickPaper({ tab: 'To pick', all: rows.length, search: '', left: [], printedAt: 'Today 09:00', ...more, rows })
}
const words = (sheet: ReturnType<typeof paper>) => renderToStaticMarkup(createElement(PaperSheet, { sheet }))

describe('the pick list on paper', () => {
  it('34 rows on the list are 34 rows on the paper, under a head that a table repeats on every page', () => {
    const html = words(paper())
    expect(html.match(/<tr/g)).toHaveLength(35)
    expect(html).toMatch(/<thead><tr><th[^>]*>Done<\/th><th[^>]*>Bin<\/th><th[^>]*>SKU<\/th><th[^>]*>Product<\/th><th[^>]*>Qty<\/th><\/tr><\/thead>/)
    for (const n of [1, 11, 12, 34]) expect(html).toContain(`>SKU-${n}<`)
    expect(paper().facts).toContainEqual({ label: 'On this list', value: '34 rows · 68 units · 17 shipments' })
    expect(paper().apart).toBeNull()
  })

  it('a line holds the bin, the SKU, colour and size, how many, and which orders it is for', () => {
    expect(paper({ rows: [row(1, { bin: null })] }).pile).toEqual([{ bin: 'No bin', sku: 'SKU-1', product: 'Test jacket · Black · M', qty: 2, note: 'For TEST-1 ×2' }])
    expect(paper({ rows: [row(1, { onHand: 1 })] }).pile![0].note).toBe('For TEST-1 ×2 · Short 1')
  })

  it('says what the search leaves out, and what the page says beside the list', () => {
    const sheet = paper({ rows: [row(1)], all: 34, search: ' jacket ', left: ['2 parcels wait and are not in this list', null] })
    expect(sheet.facts).toContainEqual({ label: 'Search', value: '“jacket”' })
    expect(sheet.apart).toBe('33 more rows are not on this paper: the search leaves them out. 2 parcels wait and are not in this list.')
    expect(words(sheet)).toContain('33 more rows are not on this paper')
  })

  it('two warehouses are two parts, never one walk', () => {
    const sheet = paper({ rows: [row(1), row(2, { warehouseCode: 'IT-TWO' }), row(3)] })
    expect(sheet.pile).toBeNull()
    expect(sheet.orders!.map((o) => [o.ref, o.sub, o.lines.length])).toEqual([['IT-MAIN', '2 rows', 2], ['IT-TWO', '1 row', 1]])
  })
})

import { describe, expect, it } from 'vitest'
import type { PickLine } from './pickModel'
import { PICK_SCAN_NONE, pickScan, pickScanHits } from './pickScan'

const ship = (orderId: string | null, orderRef: string, quantity = 1, batch: string | null = null) => ({
  shipmentId: `s-${orderRef}`, orderId, orderRef, channel: 'AMAZON', market: 'IT', sub: 'Amazon IT · Giulia Ferri',
  fulfilment: null, prime: false, business: false, batch: batch ? { id: 'b', code: batch } : null, shipBy: null, quantity,
})
const line = (sku: string, bin: string | null, shipments: ReturnType<typeof ship>[]): PickLine => ({
  key: `w·${bin}·${sku}`, warehouse: 'w', warehouseCode: 'IT-MAIN', bin, sku, title: null, variant: null, thumbnailUrl: null,
  quantity: shipments.reduce((n, s) => n + s.quantity, 0), onHand: 5, shipBy: null, shipments,
})
const LINES = [
  line('GALE-JKT-BLK-L', 'A-03-2', [ship('o1', '402-8812345-1102231', 1, 'PL-0912')]),
  line('XAVIA-GLV-RED-S', 'B-01-4', [ship('o1', '402-8812345-1102231', 1, 'PL-0912'), ship('o2', '#4471', 2, 'PL-0912')]),
  line('MOSS-BAG-GRN-12', 'D-01-2', [ship(null, 'no-order', 1)]),
]
const href = (id: string) => `/pick-list?order=${id}`

describe('the pick list scan box', () => {
  it('finds an order by its number, once, opening the order popup', () => {
    expect(pickScanHits('402-88', LINES, href)).toEqual([
      { key: 'o1', name: 'Order 402-8812345-1102231', desc: 'Amazon IT · Giulia Ferri · opens the order', href: '/pick-list?order=o1' },
    ])
  })

  it('finds the orders of a SKU or a bin, with the units and the bin', () => {
    expect(pickScanHits('b-01-4', LINES, href).map((h) => [h.key, h.desc])).toEqual([
      ['o1', 'Has XAVIA-GLV-RED-S × 1 at B-01-4 · opens the order'],
      ['o2', 'Has XAVIA-GLV-RED-S × 2 at B-01-4 · opens the order'],
    ])
  })

  it('finds the orders of a batch; skips a shipment with no order; nothing under 2 characters', () => {
    expect(pickScanHits('PL-09', LINES, href).map((h) => [h.key, h.desc])).toEqual([
      ['o1', 'In batch PL-0912 · opens the order'], ['o2', 'In batch PL-0912 · opens the order'],
    ])
    expect(pickScanHits('MOSS', LINES, href)).toEqual([])
    expect(pickScanHits('4', LINES, href)).toEqual([])
  })

  it('offers "Filter the pick list by …" from 3 characters, which sets the search', async () => {
    let set = ''
    const scope = pickScan({ lines: () => LINES, setQuery: (q) => { set = q }, hrefFor: href })
    expect(scope.none).toBe(PICK_SCAN_NONE)
    expect(scope.filter('ab')).toBeNull()
    const f = scope.filter(' gale ')!
    expect(f.label).toBe('Filter the pick list by “gale”')
    f.run()
    expect(set).toBe('gale')
    expect((await scope.find('#4471', new AbortController().signal)).map((h) => h.key)).toEqual(['o2'])
  })
})

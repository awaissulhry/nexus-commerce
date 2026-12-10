/** Outbound v2 scan box rules (P1 §2d; boards O01 / O02). */
import { describe, expect, it, vi } from 'vitest'
import { QUEUE_SCAN_NONE, SCAN_MAX_HITS, mergeScanHits, orderHit, queueFilterWords, queueScan, shipmentHit, type ScanHit } from './scan'

const hrefFor = (orderId: string, parcel?: string | null) => `/fulfillment/outbound?order=${orderId}${parcel ? `&parcel=${parcel}` : ''}`
const xavia = { id: 'o1', channel: 'AMAZON', marketplace: 'IT', channelOrderId: '402-1234567-7654321', customerName: 'Marco Rossi', items: [{ sku: 'XAVIA-HLM-WHT-M', quantity: 1 }] }
const ebay = { id: 'o2', channel: 'EBAY', marketplace: 'EBAY-GLOBAL', channelOrderId: '13-11902-44610', customerName: 'Carla Esposito', items: [{ sku: 'GALE-JKT-BLK-M', quantity: 2 }] }

describe('hits', () => {
  it('an order-number match: "Order <no>" over channel · buyer · opens the order', () => {
    expect(orderHit('402-12', xavia, hrefFor)).toEqual({
      key: 'o1', name: 'Order 402-1234567-7654321', desc: 'Amazon IT · Marco Rossi · opens the order', href: '/fulfillment/outbound?order=o1',
    })
    expect(orderHit('13-119', ebay, hrefFor).desc).toBe('eBay · Carla Esposito · opens the order')
  })

  it('a SKU match: "Has SKU × qty · opens the order"', () => {
    expect(orderHit('gale-jkt', ebay, hrefFor).desc).toBe('Has GALE-JKT-BLK-M × 2 · opens the order')
  })

  it('a buyer match: channel · buyer (no SKU line)', () => {
    expect(orderHit('carla', ebay, hrefFor).desc).toBe('eBay · Carla Esposito · opens the order')
  })

  it('a parcel: tracking words when the words match its tracking, else channel · buyer; no order → no hit', () => {
    const parcel = { id: 's1', orderId: 'o2', trackingNumber: '00009921447233', order: { channelOrderId: '13-11902-44610', channel: 'EBAY', marketplace: 'EBAY-GLOBAL', customerName: 'Elena Fontana' } }
    expect(shipmentHit('0000992', parcel, hrefFor)).toEqual({
      key: 'o2', name: 'Order 13-11902-44610', desc: 'Tracking 00009921447233 · opens the parcel', href: '/fulfillment/outbound?order=o2&parcel=s1',
    })
    expect(shipmentHit('13-11902', parcel, hrefFor)?.desc).toBe('eBay · Elena Fontana · opens the parcel')
    expect(shipmentHit('13-11902', { ...parcel, trackingNumber: null }, hrefFor)?.desc).toBe('eBay · Elena Fontana · opens the parcel')
    expect(shipmentHit('x', { id: 's2', orderId: 'o3', trackingNumber: null, order: null }, hrefFor)?.desc).toBe('Opens the parcel')
    expect(shipmentHit('x', { id: 's3', orderId: null }, hrefFor)).toBeNull()
  })

  it('merge: orders first, one hit per order, at most 4', () => {
    const h = (key: string, name = key): ScanHit => ({ key, name, desc: '', href: '' })
    expect(mergeScanHits([h('a'), h('b')], [h('a', 'parcel of a'), h('c'), h('d'), h('e')]).map((x) => x.name)).toEqual(['a', 'b', 'c', 'd'])
    expect(SCAN_MAX_HITS).toBe(4)
  })
})

describe('queueScan', () => {
  const answers = (orders: unknown, parcels: unknown) => vi.fn(async (url: string) => {
    if (url.includes('pending-orders')) { if (orders instanceof Error) throw orders; return orders }
    if (parcels instanceof Error) throw parcels
    return parcels
  })

  it('reads both lists with the words, 4 each, and merges them', async () => {
    const fetchJson = answers({ items: [ebay] }, { items: [{ id: 's9', orderId: 'o9', trackingNumber: 'TRK13', order: { channelOrderId: '13-99' } }] })
    const scope = queueScan({ baseUrl: 'http://api', setQuery: vi.fn(), hrefFor, fetchJson })
    const hits = await scope.find('13-1 ', new AbortController().signal)
    expect(fetchJson).toHaveBeenCalledWith('http://api/api/fulfillment/outbound/pending-orders?search=13-1&pageSize=4', expect.anything())
    expect(fetchJson).toHaveBeenCalledWith('http://api/api/fulfillment/shipments/search?q=13-1&limit=4', expect.anything())
    expect(hits.map((x) => x.key)).toEqual(['o2', 'o9'])
  })

  it('one side failing still shows the other; both failing is an error', async () => {
    const one = queueScan({ baseUrl: '', setQuery: vi.fn(), hrefFor, fetchJson: answers(new Error('500'), { items: [{ id: 's1', orderId: 'o1', trackingNumber: 'T' }] }) })
    expect((await one.find('T1', new AbortController().signal)).map((x) => x.key)).toEqual(['o1'])
    const none = queueScan({ baseUrl: '', setQuery: vi.fn(), hrefFor, fetchJson: answers(new Error('500'), new Error('500')) })
    await expect(none.find('T1', new AbortController().signal)).rejects.toThrow('500')
  })

  it('an aborted read answers nothing', async () => {
    const ac = new AbortController()
    const scope = queueScan({ baseUrl: '', setQuery: vi.fn(), hrefFor, fetchJson: vi.fn(async () => { ac.abort(); return { items: [xavia] } }) })
    await expect(scope.find('402', ac.signal)).rejects.toThrow()
  })

  it('"Filter the queue by “q”" from 3 characters; it puts the words in the search', () => {
    const setQuery = vi.fn()
    const scope = queueScan({ baseUrl: '', setQuery, hrefFor })
    expect(scope.filter('13')).toBeNull()
    const f = scope.filter(' GALE ')
    expect(f?.label).toBe('Filter the queue by “GALE”')
    f?.run()
    expect(setQuery).toHaveBeenCalledWith('GALE')
    expect(queueFilterWords('x y')).toBe('Filter the queue by “x y”')
    expect(scope.none).toBe(QUEUE_SCAN_NONE)
    expect(scope.minChars).toBe(2)
  })
})

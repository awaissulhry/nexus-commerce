/** Outbound › Pack station — the end after Pack + print label (board O15bPackPrint): next parcel, auto-next, words. */
import { describe, expect, it } from 'vitest'
import type { PickListAnswer } from '../_pick/pickModel'
import {
  AUTO_NEXT_MS, autoNextStatus, boughtHead, nextFacts, nextParcel, openNextHeld, refusedBody, tryAgainWord, unclearBody,
  type NextRead, type PackEnd,
} from './autoNext'
import type { PackRow } from './packHomeModel'

const shipment = (id: string, createdAt: string, extra: Record<string, unknown> = {}) => ({
  shipmentId: id, orderId: `o-${id}`, orderRef: `#${id}`, orderChannel: 'SHOPIFY', marketplace: null, customerName: 'Léa Rochat',
  items: [{ sku: 'GALE-JKT-BLK-L', productName: 'GALE Touring Jacket', quantity: 2 }], totalUnits: 2, createdAt, ...extra,
})
const answer = (shipments: unknown[]) => ({ warehouses: [{ warehouseId: 'w', code: 'IT-MAIN', shipments }], totals: { shipments: shipments.length } }) as unknown as PickListAnswer

const ROW = { id: 'p2', orderRef: '#4466', channel: 'SHOPIFY', market: null, customer: 'Léa Rochat', units: 2 } as PackRow
const BOUGHT: PackEnd = { kind: 'bought', service: 'Poste Italiane Crono', via: 'Amazon Buy Shipping', paid: '€5.92', tracking: 'PQ0420139857IT', labelUrl: null }
const FOUND: NextRead = { state: 'found', row: ROW }

describe('next parcel (the Picked read Pack home uses)', () => {
  it('the oldest picked parcel, this one and held ones skipped', () => {
    const a = answer([
      shipment('this', '2026-12-08T08:00:00Z'),
      shipment('held', '2026-12-08T08:30:00Z', { held: true }),
      shipment('late', '2026-12-08T10:00:00Z'),
      shipment('early', '2026-12-08T09:00:00Z'),
    ])
    const next = nextParcel(a, 'this')
    expect(next.state === 'found' && next.row.id).toBe('early')
  })

  it('nothing else picked → none', () => {
    expect(nextParcel(answer([shipment('this', '2026-12-08T08:00:00Z')]), 'this')).toEqual({ state: 'none' })
    expect(nextParcel(null, 'this')).toEqual({ state: 'none' })
  })

  it('facts: Order and For', () => {
    expect(nextFacts(ROW)).toEqual([{ label: 'Order', value: '#4466' }, { label: 'For', value: 'Shopify · Léa Rochat · 2 units' }])
    expect(nextFacts({ ...ROW, units: 1, channel: null, customer: null })[1].value).toBe('1 unit')
  })
})

describe('autoNext', () => {
  it('bought + a next parcel → opens in 3 s', () => {
    expect(AUTO_NEXT_MS).toBe(3000)
    expect(autoNextStatus(BOUGHT, FOUND, false)).toEqual({ going: true, words: 'Opening it in 3 seconds…' })
    expect(openNextHeld(FOUND)).toBeNull()
  })

  it('Stay here stops it', () => {
    expect(autoNextStatus(BOUGHT, FOUND, true)).toEqual({ going: false, words: 'Staying on this parcel.' })
  })

  it('a refusal or an unclear answer never opens the next parcel', () => {
    expect(autoNextStatus({ kind: 'refused', title: 't', body: 'b', rereadRate: false }, FOUND, false).going).toBe(false)
    expect(autoNextStatus({ kind: 'unclear', tone: 'danger', title: 't', body: 'b' }, FOUND, false).going).toBe(false)
  })

  it('no next parcel, reading, read failed: says so, opens nothing', () => {
    expect(autoNextStatus(BOUGHT, { state: 'none' }, false)).toEqual({ going: false, words: 'Nothing else is picked: no parcel opens by itself.' })
    expect(autoNextStatus(BOUGHT, { state: 'reading' }, false)).toEqual({ going: false, words: 'Finding the next picked parcel…' })
    expect(autoNextStatus(BOUGHT, { state: 'failed', why: 'You need View inventory.' }, false)).toEqual({ going: false, words: 'The next parcel could not be read: You need View inventory. Choose one on Pack home.' })
    expect(openNextHeld({ state: 'none' })).toBe('Nothing else is picked')
    expect(openNextHeld({ state: 'reading' })).toBe('Finding the next picked parcel…')
    expect(openNextHeld({ state: 'failed', why: 'x' })).toBe('The next parcel could not be read')
  })
})

describe('end words', () => {
  it('bought: "<ref> · <service> via <via> · €5.92 · tracking"', () => {
    expect(boughtHead('305-7712004-6620138', BOUGHT)).toBe('305-7712004-6620138 · Poste Italiane Crono via Amazon Buy Shipping · €5.92 · tracking')
    expect(boughtHead('#1', { ...BOUGHT, paid: null, tracking: null })).toBe('#1 · Poste Italiane Crono via Amazon Buy Shipping')
  })

  it('refused: the carrier\'s words, no money spent, nothing opens', () => {
    expect(refusedBody('Amazon Buy Shipping', 'The ship-from address is missing a phone number.', 'Refused', 'x')).toBe(
      'Amazon Buy Shipping answered: "The ship-from address is missing a phone number." No money was spent. The parcel stays packed; the next parcel does not open by itself.',
    )
    expect(refusedBody('Sendcloud', null, 'The price changed to €6.10: nothing was bought', 'Order #1: check the new price on the row, then buy again.')).toBe(
      'The price changed to €6.10: nothing was bought. Order #1: check the new price on the row, then buy again. No money was spent. The parcel stays packed; the next parcel does not open by itself.',
    )
  })

  it('unclear: its own words, never "no money"', () => {
    const body = unclearBody('The carrier charged for it; it is not recorded on the parcel.')
    expect(body).toBe('The carrier charged for it; it is not recorded on the parcel. The parcel is packed; the next parcel does not open by itself.')
    expect(body).not.toContain('No money')
  })

  it('Try again carries the price', () => {
    expect(tryAgainWord({ state: 'ok', rate: { id: 's', priceEur: 5.92, carrier: 'c', serviceName: 'n', serviceCode: 'x', source: 'AMAZON_BUY_SHIPPING', matched: 'SERVICE' } })).toBe('Try again · €5.92')
    expect(tryAgainWord({ state: 'reading' })).toBe('Try again')
  })
})

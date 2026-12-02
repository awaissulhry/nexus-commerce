import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { backPlaceOf } from '../../../../lib/record-frame/back'
import { shipmentBackOf } from '../model'

/**
 * owr-s3-26 (look R-63; design plan § 5p point 2 "Back goes where you came from", prototype ui.js:306 backWord): the shipment page's Back
 * goes to the page before and says it — an order of this shipment by its number, Ready to ship, the list as before.
 */
const LIST = '/w/SCA/warehouse/shipments'
const HERE = `${LIST}/sh-3`
const ORDERS = [{ id: 'o-2', number: 'SEED-SO-0002' }]
const before = (url: string) => backPlaceOf([url], { prefix: '/w/SCA', here: HERE })

describe('owr-s3-26 R-63 — the shipment band\'s Back', () => {
  it('from the order it carries: the order\'s number, back to the tab it was on', () => {
    expect(shipmentBackOf(before('http://localhost:3400/w/SCA/sales/orders/o-2?tab=shipments'), LIST, ORDERS)).toEqual({ href: '/w/SCA/sales/orders/o-2?tab=shipments', word: { kind: 'order', number: 'SEED-SO-0002' } })
  })
  it('from Ready to ship: that page\'s word; from another order: the band\'s order word', () => {
    expect(shipmentBackOf(before('/w/SCA/warehouse/ready-to-ship'), LIST, ORDERS)).toMatchObject({ href: '/w/SCA/warehouse/ready-to-ship', word: { kind: 'place', place: { kind: 'readyToShip' } } })
    expect(shipmentBackOf(before('/w/SCA/sales/orders/o-9'), LIST, ORDERS)).toMatchObject({ word: { kind: 'place', place: { kind: 'order' } } })
  })
  it('from the shipments list, or nothing before (a link from outside, another company): "Shipments", as before', () => {
    expect(shipmentBackOf(before(`${LIST}?status=PACKED`), LIST, ORDERS)).toEqual({ href: `${LIST}?status=PACKED`, word: { kind: 'list' } })
    expect(shipmentBackOf(null, LIST, ORDERS)).toEqual({ href: LIST, word: { kind: 'list' } })
    expect(shipmentBackOf(before('/w/OTHER/sales/orders/o-2'), LIST, ORDERS)).toEqual({ href: LIST, word: { kind: 'list' } })
  })
  it('the band draws it, before and after the read (no list link fixed in the band any more)', () => {
    const view = readFileSync(new URL('./view/ShipmentRecordView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('useBackPlace({ prefix: model.prefix, here:')
    expect(view.match(/back: backLink/g)?.length).toBe(2)
    expect(view).not.toContain("back: <Link href={listHref}>{t('record.back')}</Link>")
  })
})

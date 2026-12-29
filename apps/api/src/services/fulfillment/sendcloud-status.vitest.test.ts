import { describe, expect, it } from 'vitest'
import { meaningOf } from './sendcloud-status.js'

/** 06-4: the words of Sendcloud count, whatever number they come with; what nobody knows is never silent. */
const move = (id: number | null, message?: string) => { const { trackingCode, shipmentStatus, known } = meaningOf({ id, message }); return [trackingCode, shipmentStatus ?? null, known] }

describe('what a state of Sendcloud means', () => {
  it.each([
    ['Ready to send', 'ANNOUNCED', null], ['Being announced', 'ANNOUNCED', null], ['Announced: not collected', 'INFO', null], ['Announcement failed', 'INFO', null], ['Error collecting', 'INFO', null],
    ['Shipment picked up by driver', 'PICKED_UP', 'SHIPPED'], ['Parcel en route', 'IN_TRANSIT', 'IN_TRANSIT'], ['En route to sorting center', 'IN_TRANSIT', 'IN_TRANSIT'], ['Sorted', 'IN_TRANSIT', 'IN_TRANSIT'], ['Not sorted', 'IN_TRANSIT', 'IN_TRANSIT'], ['At Customs', 'IN_TRANSIT', 'IN_TRANSIT'], ['Delivery delayed', 'IN_TRANSIT', 'IN_TRANSIT'],
    ['Driver en route', 'OUT_FOR_DELIVERY', 'IN_TRANSIT'], ['Awaiting customer pickup', 'INFO', 'IN_TRANSIT'], ['Delivered', 'DELIVERED', 'DELIVERED'], ['Shipment collected by customer', 'DELIVERED', 'DELIVERED'],
    ['Delivery attempt failed', 'DELIVERY_ATTEMPTED', null], ['Unable to deliver', 'EXCEPTION', null], ['Returned to sender', 'RETURNED_TO_SENDER', 'RETURNED'],
    ['Cancellation requested', 'INFO', null], ['Submitting cancellation request', 'INFO', null], ['Cancelled', 'CANCELLED', 'CANCELLED'], ['Cancelled upstream', 'CANCELLED', 'CANCELLED'],
  ])('"%s" with a number that Nexus never saw', (words, code, status) => { expect(move(70_001, words)).toEqual([code, status, true]) })
  it('the numbers we have still count when no words come', () => {
    expect(move(1)).toEqual(['ANNOUNCED', null, true])
    expect(move(3, 'Test scan')).toEqual(['PICKED_UP', 'SHIPPED', true])
    expect(move(3, 'En route to sorting center')).toEqual(['PICKED_UP', 'SHIPPED', true])
    expect(move(11)).toEqual(['DELIVERED', 'DELIVERED', true])
  })
  it('🔴 a changed date, method or address says nothing about where the parcel is, and an exception is trouble: no "shipped" goes to the shop', () => {
    for (const [id, words] of [[62993, 'Delivery method changed'], [62994, 'Delivery date changed'], [62995, 'Delivery address changed']] as const) expect(move(id, words), words).toEqual(['INFO', null, true])
    expect(move(62996, 'Exception')).toEqual(['EXCEPTION', null, true])
    for (const words of ['Data di consegna cambiata', 'Lieferadresse geändert', 'Eccezione']) expect(move(70_005, words), words).toEqual(['INFO', null, false])
    expect(move(70_006, 'Arrived at exchange office')).toEqual(['MOVED_UNKNOWN', 'SHIPPED', false])
  })
  it('a state nobody knows says that the parcel left; an error, a cancel or an empty one does not', () => {
    expect(move(70_002, 'Loaded on the ferry')).toEqual(['MOVED_UNKNOWN', 'SHIPPED', false])
    for (const words of ['Unknown status', 'Errore di ritiro', 'Fehler beim Scan', 'In attesa del corriere', '']) expect(move(70_003, words)).toEqual(['INFO', null, false])
    expect(move(70_004, 'Annullato')).toEqual(['CANCELLED', 'CANCELLED', true])
    expect(meaningOf(null)).toEqual({ trackingCode: 'INFO', known: false })
  })
})

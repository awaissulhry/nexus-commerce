import { describe, expect, it } from 'vitest'
import type { BusinessDate } from '../core/time'
import { latestByParcel, trackingMoveOf } from './labels/tracking'
import { DELIVERY_UNDO, deliveryUndoCheck, deliveryUndoStops, SHIP_UNDO, shipUndoCheck, shipUndoStops, undoLineOf } from './undo'

const day = (value: string) => value as BusinessDate
const shipped = { number: 'SH-26-0042', status: 'SHIPPED', origin: 'NEXUS', invoiced: false, scanned: [], handedOver: false, arrivedAt: null, exited: false }

describe('owr-ov-dundo (BLOCKS D44): "Undo shipped…"', () => {
  it('may be done on any day, made in Nexus, with nothing invoiced, scanned or handed over: a warning passed with a reason, that says an earlier day', () => {
    expect(shipUndoStops(shipped)).toEqual([])
    expect(shipUndoCheck('SH-26-0042')).toEqual({ code: SHIP_UNDO, words: expect.stringMatching(/^Take shipment SH-26-0042 back to packed: .*cost of sales is reversed; the DDT stays live\.$/), said: { en: 'Take shipment SH-26-0042 back to packed: its garments come back into finished goods and the cost of sales is reversed; the DDT stays live.', it: 'La spedizione SH-26-0042 torna a «imballata»: i suoi capi tornano tra i prodotti finiti e il costo del venduto si storna. Il DDT resta valido.' }, overridable: true })
    expect(shipUndoCheck('SH-26-0042', day('2026-12-02')).words).toMatch(/^Take shipment SH-26-0042 back to packed: it left on 2026-12-02; its garments come back/)
  })

  it('stops in words: not shipped, made elsewhere, an invoice on its DDT, a carrier scan, a signed day sheet, arrived at our warehouse, out through customs', () => {
    expect(shipUndoStops({ ...shipped, status: 'DELIVERED' }).map((stop) => stop.words)).toEqual(['Shipment SH-26-0042 is delivered: only a shipment marked shipped is taken back to packed.'])
    expect(shipUndoStops({ ...shipped, origin: 'ELSEWHERE', invoiced: true, scanned: [1, 3], handedOver: true, arrivedAt: 'Seedport warehouse', exited: true }).map((stop) => stop.words)).toEqual([
      'Shipment SH-26-0042 was made elsewhere: it is recorded as it left, never taken back.',
      'An invoice names the DDT of shipment SH-26-0042: discard the draft (or credit the invoice) first.',
      'The carrier has parcel 1, 3 of shipment SH-26-0042 already: the goods left; ask the carrier to bring them back.',
      "Shipment SH-26-0042 is on a day's sheet the driver signed: the goods left.",
      'Shipment SH-26-0042 arrived at Seedport warehouse: the goods are there.',
      'Customs confirmed that shipment SH-26-0042 left the country: the goods left.',
    ])
  })
})

describe('owr-ov-dundo (BLOCKS D47): "Undo delivered / returned…"', () => {
  it('a delivery or a return not received back: a warning passed with a reason', () => {
    expect(deliveryUndoStops({ number: 'SH-1', status: 'DELIVERED', returnReceived: false, ddtMissing: false })).toEqual([])
    expect(deliveryUndoStops({ number: 'SH-1', status: 'RETURNED', returnReceived: false, ddtMissing: false })).toEqual([])
    expect(deliveryUndoCheck('SH-1', 'DELIVERED')).toEqual({ code: DELIVERY_UNDO, words: 'Take shipment SH-1 back to shipped: it is no longer delivered, and its proof of delivery is cleared.', said: { en: 'Take shipment SH-1 back to shipped: it is no longer delivered, and its proof of delivery is cleared.', it: 'La spedizione SH-1 torna a «spedita»: non è più consegnata e la sua prova di consegna si cancella.' }, overridable: true })
    expect(deliveryUndoCheck('SH-1', 'RETURNED').words).toBe('Take shipment SH-1 back to shipped: it is no longer returned.')
  })

  it('stops: the DDT a shipment on its way needs is missing', () => {
    expect(deliveryUndoStops({ number: 'SH-1', status: 'DELIVERED', returnReceived: false, ddtMissing: true })).toEqual(['Shipment SH-1 has no valid DDT, and none is issued once the transport is over: its delivery is not undone.'])
    expect(deliveryUndoStops({ number: 'SH-1', status: 'RETURNED', returnReceived: false, ddtMissing: true })[0]).toMatch(/its return is not undone\.$/)
  })

  it('stops: not delivered or returned; a return already received back into stock', () => {
    expect(deliveryUndoStops({ number: 'SH-1', status: 'SHIPPED', returnReceived: false, ddtMissing: false })).toEqual(['Shipment SH-1 is shipped: only a delivery or a return is undone.'])
    expect(deliveryUndoStops({ number: 'SH-1', status: 'RETURNED', returnReceived: true, ddtMissing: false })).toEqual(['The garments of shipment SH-1 came back into stock: its return is not undone.'])
  })

  it("the office line on the order's thread, in the company's language", () => {
    expect(undoLineOf({ shipment: 'SH-1', what: 'SHIPPED', reason: 'Wrong button' }, 'en')).toBe('SH-1 was taken back to packed (shipped undone). Reason: Wrong button')
    expect(undoLineOf({ shipment: 'SH-1', what: 'DELIVERED', reason: 'Not yet there' }, 'it')).toBe('SH-1 è tornata spedita (consegna annullata). Motivo: Not yet there')
  })
})

describe('owr-ov-dundo (BLOCKS D47, the lead\'s answer 6): the carrier after "Undo delivered"', () => {
  const parcel = { id: 'p1', seq: 1 }
  const at = (iso: string) => new Date(iso)
  const carrier = (status: 'DELIVERED' | 'IN_TRANSIT', iso: string, id: string) => ({ parcelId: 'p1', status, source: 'WEBHOOK' as const, occurredAt: at(iso), externalEventId: id })
  const undone = { parcelId: 'p1', status: 'IN_TRANSIT' as const, source: 'MANUAL' as const, occurredAt: at('2026-12-04T10:00:00Z'), externalEventId: null }
  const moveAfter = (events: Parameters<typeof latestByParcel>[0]) => trackingMoveOf('SHIPPED', [parcel], new Map([...latestByParcel(events)].map(([id, fact]) => [id, fact.status])))

  it("a carrier event older than the undo's manual line never delivers it again; a newer one does", () => {
    expect(moveAfter([carrier('DELIVERED', '2026-12-04T09:00:00Z', 'e1'), undone])).toEqual({ kind: 'none' })
    expect(moveAfter([carrier('DELIVERED', '2026-12-04T09:00:00Z', 'e1'), undone, carrier('DELIVERED', '2026-12-04T09:30:00Z', 'e2')])).toEqual({ kind: 'none' })
    expect(moveAfter([carrier('DELIVERED', '2026-12-04T09:00:00Z', 'e1'), undone, carrier('DELIVERED', '2026-12-04T11:00:00Z', 'e3')])).toEqual({ kind: 'move', to: 'DELIVERED' })
  })
})

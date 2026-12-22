import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { shipment, tracking } from '../_demo/fixtures'
import type { Tracking } from '../api'
import { voidPlan } from '../daily-model'
import { boxEventWords, trackingChip } from '../model'
import { designScreen as recordScreen } from '../record/fixtures'
import { TrackingTab } from '../record/view/TrackingTab'

/**
 * Boxes received one by one on the shipment's record: a box a person received is never the carrier's "Delivered" of the shipment, and its
 * line is said in the reader's language. Made-up data.
 */

type Said = Tracking['parcels'][number]['status']
const read = (statuses: readonly Said[], boxes?: Tracking['boxes']): Pick<Tracking, 'parcels' | 'boxes'> => ({
  parcels: statuses.map((status, index) => ({ parcelId: `p${index + 1}`, seq: index + 1, trackingNumber: `SEEDTRACK${index + 1}`, labelledAt: null, status, lastEventAt: null })),
  ...(boxes ? { boxes } : {}),
})

describe('the chip beside "Shipped"', () => {
  it('the boxes people received, and our warehouse, before the carrier\'s news', () => {
    expect(trackingChip('SHIPPED', read(['IN_TRANSIT', null], { state: 'ON_THE_WAY', received: 1, total: 2 }))?.words).toEqual({ key: 'record.boxesReceived', params: { received: 1, count: 2 } })
    expect(trackingChip('SHIPPED', read([null, null], { state: 'AT_OUR_WAREHOUSE', received: 2, total: 2 }))?.words).toEqual({ key: 'record.atOurWarehouse' })
  })

  it('"Delivered" only when the carrier says it of every parcel', () => {
    expect(trackingChip('SHIPPED', read(['DELIVERED', 'IN_TRANSIT']))?.words.key).toBe('trackingStatus.IN_TRANSIT')
    expect(trackingChip('SHIPPED', read(['DELIVERED', null]))).toBeNull()
    expect(trackingChip('SHIPPED', read(['DELIVERED', 'DELIVERED']))?.words.key).toBe('trackingStatus.DELIVERED')
  })

  it('nothing before the goods left, without news, or when the status says it already', () => {
    expect(trackingChip('PACKED', read(['LABEL_CREATED']))).toBeNull()
    expect(trackingChip('SHIPPED', null)).toBeNull()
    expect(trackingChip('SHIPPED', read([]))).toBeNull()
    expect(trackingChip('DELIVERED', read(['DELIVERED']))).toBeNull()
    expect(trackingChip('DELIVERED', read(['IN_TRANSIT'], { state: 'DELIVERED', received: 1, total: 1 }))).toBeNull()
  })
})

describe('the Tracking card', () => {
  const event = (over: Partial<Tracking['events'][number]>): Tracking['events'][number] => ({ id: 'e1', parcelId: 'p1', seq: 1, status: 'DELIVERED', carrierStatusCode: 'BOX_RECEIVED', description: 'Collo 1 ricevuto', location: null, occurredAt: '2026-12-22T13:02:00.000Z', source: 'MANUAL', ...over })

  it('a receipt by its code; a carrier\'s event with the same word, and a typed status, as before', () => {
    expect(boxEventWords(event({}))?.words).toEqual({ key: 'tracking.box.received', params: { seq: 1 } })
    expect(boxEventWords(event({ carrierStatusCode: 'BOX_RECEIVED_UNDONE' }))?.words.key).toBe('tracking.box.undone')
    expect(boxEventWords(event({ parcelId: null, seq: null, carrierStatusCode: 'ALL_BOXES_RECEIVED' }))?.words.key).toBe('tracking.box.all')
    expect(boxEventWords(event({ source: 'WEBHOOK' }))).toBeNull()
    expect(boxEventWords(event({ carrierStatusCode: null }))).toBeNull()
    for (const locale of ['en', 'it'] as const) for (const key of ['chip', 'received', 'undone', 'all']) expect(CATALOGUE[locale].shipments![`tracking.box.${key}`], `${locale} ${key}`).toBeTruthy()
  })

  it('is read in the reader\'s language, never as the stored text', () => {
    const value = shipment('SHIPPED')
    const model = { ...recordScreen.cases[0]!.model.record, tracking: { value: { ...tracking(value), events: [event({})] }, problem: null } }
    const text = textOf(render(createElement(TrackingTab, { shipment: value, model })))
    expect(text).toContain('Box 1 received')
    expect(text).not.toContain('Collo')
  })

  it('the label of a box a person received is not offered to void', () => {
    const value = { status: 'SHIPPED' as const, parcels: shipment('SHIPPED').parcels.map((parcel) => ({ ...parcel, trackingNumber: `SEEDTRACK${parcel.seq}` })) }
    const parcels = value.parcels.map((parcel) => ({ parcelId: parcel.id, seq: parcel.seq, trackingNumber: parcel.trackingNumber, labelledAt: null, status: null, lastEventAt: null, received: parcel.seq === 1 }))
    expect(voidPlan(value, { parcels }).toVoid.map((parcel) => parcel.seq)).not.toContain(1)
  })
})

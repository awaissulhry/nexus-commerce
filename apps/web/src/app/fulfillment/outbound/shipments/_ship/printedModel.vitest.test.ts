/**
 * Outbound › Shipments — Label printed, In transit, Delivered (printedModel): every answer kind of Mark shipped, Void and
 * Reprint, the bulk result and its Retry set, and the held reasons.
 */
import { describe, expect, it } from 'vitest'
import {
  PRINTED_HELD, SHIP_UNSURE, VOID_MOVED, VOID_UNSURE, bulkShipOutcomes, printedBulkHeld, reprintUrl, reprintWords, shipAnswer,
  shipLine, stepResultWords, voidAnswer, voidKeepsKey, voidKeyName, voidLine, voidOutcome,
} from './printedModel'
import type { ShipRow } from './shipmentsModel'

const row = (over: Partial<ShipRow> = {}): ShipRow => ({
  id: 's1', orderId: 'o1', status: 'LABEL_PRINTED', carrierCode: 'SENDCLOUD', serviceName: 'GLS Business Parcel 0-2 kg', trackingNumber: 'GLS1',
  labelUrl: 'https://label.test/1.pdf', createdAt: '2026-12-09T09:00:00.000Z', items: [{ sku: 'XAVIA-GLV-RED-S', quantity: 1 }],
  order: { id: 'o1', channel: 'AMAZON', marketplace: 'IT', channelOrderId: '402-1' },
  ...over,
})

describe('Mark shipped, one row', () => {
  it('done: the notice names where the tracking goes', () => {
    expect(shipAnswer(200, null, '402-1', 'Amazon IT')).toEqual({ kind: 'done', banner: { tone: 'success', title: '402-1 marked shipped', desc: 'Its tracking goes to Amazon IT.' } })
  })
  it('no answer, a gateway, a bare 500: not sure, held until the next read (never "failed")', () => {
    for (const [status, body] of [[null, null], [502, null], [500, null]] as const) {
      const a = shipAnswer(status, body, '402-1', 'Amazon IT')
      expect(a.kind).toBe('unsure')
      if (a.kind === 'unsure') expect(a.reason).toBe(SHIP_UNSURE)
    }
  })
  it('a definite refusal in the board words (ORDER_CLOSED) or the API words', () => {
    const closed = shipAnswer(409, { code: 'ORDER_CLOSED', error: 'The order is CANCELLED' }, '402-1', 'Amazon IT')
    expect(closed).toMatchObject({ kind: 'refused', banner: { title: 'Order 402-1 is cancelled: its parcel is not marked shipped' } })
    const state = shipAnswer(409, { error: 'A PACKED shipment cannot be marked shipped: print its label first.' }, '402-1', 'Amazon IT')
    expect(state).toMatchObject({ kind: 'refused', reason: 'A PACKED shipment cannot be marked shipped: print its label first.' })
  })
})

describe('Mark shipped, ticked rows (bulk-mark-shipped)', () => {
  const rows = [row(), row({ id: 's2', order: { id: 'o2', channel: 'EBAY', channelOrderId: '23-2' } })]
  it('partial: only the refused ids failed; the rest shipped (or had left already)', () => {
    const out = bulkShipOutcomes(rows, 200, { refused: [{ id: 's2', error: 'This shipment is on hold: release it first.' }] })
    expect(out).toEqual([
      { id: 's1', orderRef: '402-1', kind: 'done' },
      { id: 's2', orderRef: '23-2', kind: 'refused', reason: 'This shipment is on hold: release it first.' },
    ])
  })
  it('no answer: every parcel is not sure; a refusal of the whole call: every parcel failed', () => {
    expect(bulkShipOutcomes(rows, null, null).map((o) => o.kind)).toEqual(['unsure', 'unsure'])
    expect(bulkShipOutcomes(rows, 400, { error: 'Max 200 shipments per call' })).toMatchObject([{ kind: 'refused', reason: 'Max 200 shipments per call' }, { kind: 'refused' }])
  })
  it('the result: x of n, why the rest, Retry for definite refusals only', () => {
    const w = stepResultWords('ship', [
      { id: 'a', orderRef: 'A', kind: 'done' },
      { id: 'b', orderRef: 'B', kind: 'refused', reason: 'on hold' },
      { id: 'c', orderRef: 'C', kind: 'unsure', reason: 'no answer' },
    ])
    expect(w.title).toBe('1 of 3 parcels marked shipped')
    expect(w.subtitle).toBe('1 not marked: nothing changed for it. 1 did not answer: it waits for the next read before anything else.')
    expect(w.rows.map((r) => r.tag.text)).toEqual(['Shipped', 'Failed', 'Not sure'])
    expect(w.retryLabel).toBe('Retry failed (1)')
    expect(w.retryIds).toEqual(['b'])
  })
})

describe('Void', () => {
  it('done: back in Label to buy, refunds by the carrier', () => {
    expect(voidAnswer(200, null, '402-1')).toMatchObject({ kind: 'done', banner: { title: 'Label voided for 402-1' } })
  })
  it('VOIDED_STATE_CHANGED: money moved back — its own kind, never retried, the key kept', () => {
    const body = { code: 'VOIDED_STATE_CHANGED', error: 'The label was voided at Sendcloud, but the shipment moved meanwhile.' }
    const a = voidAnswer(409, body, '402-1')
    expect(a).toMatchObject({ kind: 'moved', reason: VOID_MOVED, banner: { tone: 'danger', action: { kind: 'order' } } })
    expect(voidKeepsKey(409, body)).toBe(true)
    const w = stepResultWords('void', [voidOutcome(row(), a)])
    expect(w.rows[0].tag.text).toBe('Voided, not recorded')
    expect(w.retryLabel).toBeNull()
  })
  it('VOID_STATE_UNKNOWN, no answer, a gateway, a key conflict: not sure, the key kept', () => {
    const cases: Array<[number | null, { code?: string; error?: string } | null]> = [
      [502, { code: 'VOID_STATE_UNKNOWN', error: 'Sendcloud did not answer' }], [null, null], [504, null],
      [409, { error: 'The same request is still running. Try again in a moment.' }],
      [422, { error: 'This Idempotency-Key was already used for a different request.' }],
    ]
    for (const [status, body] of cases) {
      const a = voidAnswer(status, body, '402-1')
      expect(a.kind).toBe('unsure')
      if (a.kind === 'unsure') expect(a.reason).toBe(VOID_UNSURE)
      expect(voidKeepsKey(status, body)).toBe(true)
    }
    expect(voidAnswer(502, { code: 'VOID_STATE_UNKNOWN' }, '402-1').banner.title).toBe('Unknown whether the label was voided')
  })
  it('a definite refusal (CARRIER_REFUSED, VOID_IN_SELLER_CENTRAL, SHIPMENT_STATE): failed, retryable, the key dropped', () => {
    const refused = voidAnswer(502, { code: 'CARRIER_REFUSED', carrier: 'SENDCLOUD', reason: 'Parcel already announced' }, '402-1')
    expect(refused).toMatchObject({ kind: 'refused', banner: { title: 'Sendcloud refused: Parcel already announced', desc: 'Nothing was changed in Nexus.' } })
    expect(voidKeepsKey(502, { code: 'CARRIER_REFUSED' })).toBe(false)
    expect(voidAnswer(409, { code: 'VOID_IN_SELLER_CENTRAL', error: 'Void it in Seller Central' }, '402-1').kind).toBe('refused')
    expect(voidAnswer(409, { code: 'SHIPMENT_STATE' }, '402-1')).toMatchObject({ kind: 'refused', banner: { title: 'This parcel already has a label' } })
  })
  it('the bulk result: partial, each kind with its tag; Retry only the refused', () => {
    const w = stepResultWords('void', [
      { id: 'a', orderRef: 'A', kind: 'done' }, { id: 'b', orderRef: 'B', kind: 'refused', reason: 'Sendcloud refused' },
      { id: 'c', orderRef: 'C', kind: 'unsure' }, { id: 'd', orderRef: 'D', kind: 'moved' },
    ])
    expect(w.title).toBe('1 of 4 labels voided')
    expect(w.subtitle).toContain('1 not voided: its label is kept.')
    expect(w.subtitle).toContain('1 voided at the carrier but not recorded on its parcel')
    expect(w.rows.map((r) => r.tag.text)).toEqual(['Voided', 'Failed', 'Not sure', 'Voided, not recorded'])
    expect(w.retryIds).toEqual(['b'])
  })
  it('one key per parcel AND label: a new label never inherits an old void key', () => {
    expect(voidKeyName(row())).toBe('void-label:s1:GLS1')
    expect(voidKeyName(row({ trackingNumber: 'GLS9' }))).not.toBe(voidKeyName(row()))
  })
  it('the confirm lines', () => {
    expect(voidLine(row())).toBe('402-1 · Sendcloud GLS Business Parcel 0-2 kg · GLS1')
    expect(shipLine(row())).toBe('402-1 · XAVIA-GLV-RED-S × 1')
  })
})

describe('Reprint', () => {
  it('the stored label, or none', () => {
    expect(reprintUrl(200, { labelUrl: 'https://l/1.pdf' })).toBe('https://l/1.pdf')
    expect(reprintUrl(400, { labelUrl: null })).toBeNull()
    expect(reprintUrl(null, null)).toBeNull()
  })
  it('honest about blocked tabs and unreadable labels; never says a label is bought', () => {
    expect(reprintWords(3, 3, 0)).toEqual({ tone: 'success', title: '3 labels opened', desc: 'One tab each. One merged PDF is coming later.' })
    expect(reprintWords(3, 1, 1)).toEqual({ tone: 'warning', title: '1 of 3 labels opened', desc: 'The browser blocked 1 tab: allow pop-ups for Nexus and press Reprint again. 1 label could not be read: open its order. No new label is bought.' })
  })
})

describe('Held reasons on Label printed', () => {
  it('Hold and Move to trash: void the label first; Mark delivered: Coming later', () => {
    expect(PRINTED_HELD.hold).toBe('A parcel with a label cannot be held. Void the label first.')
    expect(PRINTED_HELD.trash).toBe('A parcel with a label never goes to the trash. Void the label first.')
  })
  it('the bulk steps: held while a run runs, for a row not settled, over the caps, Reprint without a label', () => {
    expect(printedBulkHeld([row()], {}, false)).toEqual({ ship: null, void: null, reprint: null })
    expect(printedBulkHeld([row()], {}, true).ship).toBe(PRINTED_HELD.running)
    expect(printedBulkHeld([row()], { s1: VOID_UNSURE }, false).void).toBe(PRINTED_HELD.blocked)
    const many = Array.from({ length: 51 }, (_, i) => row({ id: `s${i}` }))
    expect(printedBulkHeld(many, {}, false)).toMatchObject({ ship: null, void: PRINTED_HELD.voidMax })
    expect(printedBulkHeld([row({ labelUrl: null })], {}, false).reprint).toBe('A ticked parcel has no label to open: untick it')
  })
})

/**
 * Outbound › Shipments — Exceptions and Trash (exceptionsModel): which rows each verb takes and its count, the held
 * reasons, every answer kind of Retry tracking, Release, Restore and Delete (done · refused · unsure), the O22 conflict
 * words, and the order Contact buyer writes about.
 */
import { describe, expect, it } from 'vitest'
import {
  BULK_MAX, CONTACT_NO_ORDER, DELETE_WORDS, contactDraft, EXC_WORDS, TRASH_HELD, canRelease, canRetry, canVoid,
  deleteHeld, excBulk, excKind, excMain, hasLabel, isReturned, releaseAnswer, retryAnswer, trackWords, trashAnswer, trashBulkHeld,
} from './exceptionsModel'
import { PRINTED_HELD, VOID_UNSURE } from './printedModel'
import { exceptionWords, type ShipRow } from './shipmentsModel'

const row = (over: Partial<ShipRow> = {}): ShipRow => ({
  id: 's1', orderId: 'o1', status: 'SHIPPED', carrierCode: 'SENDCLOUD', serviceName: 'GLS Business Parcel 0-2 kg', trackingNumber: 'GLS1',
  createdAt: '2026-12-09T09:00:00.000Z', items: [{ sku: 'GALE-JKT-BLK-M', quantity: 1, title: 'GALE Touring Jacket' }],
  order: { id: 'o1', channel: 'EBAY', marketplace: 'IT', channelOrderId: '13-11901-88730', customerName: 'Carla Esposito' },
  ...over,
})
const failed = (id = 's1', status = 'FAILED') => row({ id, exceptionReason: 'UPLOAD_FAILED', trackingUpload: { id: `u-${id}`, status } })
const printed = (id = 's2') => row({ id, status: 'LABEL_PRINTED', exceptionReason: 'NO_PICKUP_48H', labelUrl: 'https://label.test/1.pdf' })

describe('Exceptions rows (O20)', () => {
  it('the kind of a row: no pickup, upload failed, returned (status or reason), otherwise Track', () => {
    expect(excKind(printed())).toBe('nopickup')
    expect(excKind(failed())).toBe('upload')
    expect(excKind(row({ status: 'RETURNED', exceptionReason: 'RETURNED' }))).toBe('returned')
    expect(excKind(row({ exceptionReason: 'RETURNED_TO_SENDER' }))).toBe('returned')
    for (const reason of ['NO_SCAN_72H', 'DELIVERY_ATTEMPTED', 'EXCEPTION'] as const) expect(excKind(row({ exceptionReason: reason }))).toBe('track')
  })

  it('the problem’s button: words and held reason (a returned parcel has none: Open order instead)', () => {
    expect(excMain(printed())).toEqual({ label: 'Mark shipped', held: null })
    expect(excMain(failed())).toEqual({ label: 'Retry tracking', held: null })
    expect(excMain(row({ exceptionReason: 'UPLOAD_FAILED', trackingPushError: 'refused' }))).toEqual({ label: 'Retry tracking', held: EXC_WORDS.noRetry })
    // L8: PENDING after a refusal, the retry already queued — the screen says so, with the next try's time (never "no failed upload").
    const now = Date.parse('2026-12-11T20:00:00Z')
    const queued = (nextAttemptAt: string | null, status = 'PENDING') => row({ exceptionReason: 'UPLOAD_FAILED', trackingUpload: { id: 'u1', status, lastError: 'eBay refused the carrier name', lastErrorCode: 'CHANNEL_REFUSED', nextAttemptAt } })
    expect(excMain(queued('2026-12-11T20:30:00Z'), now)?.label).toBe('Retry queued')
    expect(excMain(queued('2026-12-11T20:30:00Z'), now)?.held).toMatch(/^Nexus tries again by itself: next try today \d\d:30$/)
    expect(excMain(queued('2026-12-11T19:07:00Z'), now)?.held).toBe('Nexus tries again by itself: the retry is due and goes with the next upload round')
    expect(excMain(queued(null, 'IN_FLIGHT'), now)?.held).toBe('Nexus is sending it again now')
    expect(excMain(row({ exceptionReason: 'UPLOAD_FAILED', trackingUpload: { id: 'u1', status: 'PENDING' } }), now)).toEqual({ label: 'Retry tracking', held: EXC_WORDS.noRetry })
    expect(excMain(row({ exceptionReason: 'NO_SCAN_72H', trackingUrl: 'https://t.test/1' }))).toEqual({ label: 'Track', held: null })
    expect(excMain(row({ exceptionReason: 'NO_SCAN_72H' }))).toEqual({ label: 'Track', held: 'No tracking page is stored for this parcel' })
    expect(excMain(row({ status: 'RETURNED', exceptionReason: 'RETURNED' }))).toBeNull()
  })

  it('which rows a menu item takes: Void a printed label; Retry a FAILED or stopped upload; Release a held parcel; the return a returned one', () => {
    expect(canVoid(printed())).toBe(true)
    expect(canVoid(row())).toBe(false)
    expect(canRetry(failed('a', 'FAILED'))).toBe(true)
    expect(canRetry(failed('a', 'DEAD_LETTER'))).toBe(true)
    expect(canRetry(failed('a', 'PENDING'))).toBe(false)
    expect(canRetry(failed('a', 'SUCCESS'))).toBe(false)
    expect(canRetry(row({ exceptionReason: 'UPLOAD_FAILED', trackingPushError: 'x' }))).toBe(false)
    expect(canRelease(row({ status: 'ON_HOLD' }))).toBe(true)
    expect(canRelease(printed())).toBe(false)
    expect(isReturned(row({ status: 'RETURNED' }))).toBe(true)
    expect(EXC_WORDS.releaseDesc).toBe('Only for held parcels (Ship queue, On hold tab)')
  })

  it('Track: the board’s notice, or the blocked tab said', () => {
    expect(trackWords(row(), true)).toEqual({ tone: 'success', title: 'Opened the tracking page', desc: 'Sendcloud GLS Business Parcel 0-2 kg · GLS1' })
    expect(trackWords(row(), false).tone).toBe('warning')
  })
})

describe('Exceptions ticked: Retry tracking (n) · Void labels (n)', () => {
  it('n counts only the ticked rows each verb takes', () => {
    const b = excBulk([failed('a'), failed('b'), printed('c'), row({ id: 'd' })], {}, false, null)
    expect(b.retry.map((r) => r.id)).toEqual(['a', 'b'])
    expect(b.void.map((r) => r.id)).toEqual(['c'])
    // Printed and never picked up: many can be marked shipped at once (06-19).
    expect([b.ship.map((r) => r.id), b.shipHeld]).toEqual([['c'], null])
    expect(b.retryHeld).toBeNull()
    expect(b.voidHeld).toBeNull()
  })

  it('held with a reason: none of the ticked takes it, no permission, a step running, a row not settled, an unconfirmed void, over the cap', () => {
    const none = excBulk([row()], {}, false, null)
    expect(none.retryHeld).toBe(EXC_WORDS.retryNone)
    expect(none.voidHeld).toBe(EXC_WORDS.voidNone)
    expect(excBulk([failed()], {}, false, 'No permission').retryHeld).toBe('No permission')
    expect(excBulk([printed()], {}, true, null).voidHeld).toBe(PRINTED_HELD.running)
    expect(excBulk([failed('a')], { a: 'Working…' }, false, null).retryHeld).toBe(PRINTED_HELD.blocked)
    expect(excBulk([printed('c')], { c: VOID_UNSURE }, false, null).voidHeld).toBe(VOID_UNSURE)
    // A blocked row that the verb does not take never holds it.
    expect(excBulk([failed('a'), printed('c')], { c: 'Working…' }, false, null).retryHeld).toBeNull()
    expect(excBulk(Array.from({ length: 51 }, (_, i) => printed(`p${i}`)), {}, false, null).voidHeld).toBe(PRINTED_HELD.voidMax)
    expect(excBulk(Array.from({ length: 201 }, (_, i) => failed(`f${i}`)), {}, false, null).retryHeld).toBe(PRINTED_HELD.shipMax)
  })
})

describe('Retry tracking: every answer kind', () => {
  const one = [failed()]
  it('done: the board’s notice for a row and for the ticked rows; skipped rows named', () => {
    expect(retryAnswer(one, { status: 200, body: { requeued: 1, skipped: [] }, conflict: null })).toEqual({
      kind: 'done', banner: { tone: 'success', title: 'Retry queued for 13-11901-88730', desc: 'The paced upload job sends it in the next minutes.' },
    })
    const two = retryAnswer([failed('a'), failed('b'), failed('c')], { status: 200, body: { requeued: 2, skipped: [{ id: 'u-c', reason: 'ALREADY_SENT' }] }, conflict: null })
    expect(two).toEqual({ kind: 'done', banner: { tone: 'success', title: 'Retry queued', desc: '2 tracking uploads go out with the paced job. Skipped 1: already sent.' } })
    expect(retryAnswer([failed('a'), failed('b')], { status: 200, body: { requeued: 1, skipped: [] }, conflict: null }).banner.desc).toBe('1 tracking upload goes out with the paced job.')
  })
  it('refused: nothing queued (with why), a refusal, a reused key', () => {
    expect(retryAnswer(one, { status: 200, body: { requeued: 0, skipped: [{ id: 'u-s1', reason: 'NOT_RETRYABLE_PENDING' }] }, conflict: null })).toEqual({
      kind: 'refused', banner: { tone: 'warning', title: 'No upload was queued again', desc: 'Skipped 1: not failed or stopped.' },
    })
    expect(retryAnswer(one, { status: 403, body: { error: 'Forbidden' }, conflict: null })).toEqual({ kind: 'refused', banner: { tone: 'danger', title: 'The retry was not queued', desc: 'Forbidden' } })
    expect(retryAnswer(one, { status: 422, body: { error: 'This Idempotency-Key was already used for a different request.' }, conflict: 'reused' }).kind).toBe('refused')
  })
  it('unsure: no answer, a gateway, a bare 500, still running — never "failed"', () => {
    expect(retryAnswer(one, null)).toMatchObject({ kind: 'unsure', banner: { title: 'Not sure the retry for 13-11901-88730 was queued' } })
    expect(retryAnswer(one, { status: 502, body: null, conflict: null }).kind).toBe('unsure')
    expect(retryAnswer(one, { status: 500, body: null, conflict: null }).kind).toBe('unsure')
    expect(retryAnswer(one, { status: 409, body: { error: 'The same request is still running.' }, conflict: 'running' })).toMatchObject({ kind: 'unsure', banner: { title: 'Still running' } })
  })
})

describe('Release: every answer kind', () => {
  const held = row({ status: 'ON_HOLD' })
  it('done, skipped (not on hold any more), unsure, refused', () => {
    expect(releaseAnswer(held, 200, { released: 1, skipped: 0 })).toMatchObject({ kind: 'done', banner: { title: '13-11901-88730 released' } })
    expect(releaseAnswer(held, 200, { released: 0, skipped: 1 })).toMatchObject({ kind: 'refused', banner: { title: '13-11901-88730 was not released' } })
    expect(releaseAnswer(held, null, null).kind).toBe('unsure')
    expect(releaseAnswer(held, 400, { error: 'Max 200 shipments per call' })).toMatchObject({ kind: 'refused', banner: { title: 'Max 200 shipments per call' } })
  })
})

describe('Contact buyer (R8: the order page’s draft modal)', () => {
  it('the draft fits the exception (lead ruling 12-11): a failed upload is not a carrier delay; the hint never claims a translation', () => {
    expect(contactDraft(row())).toBe('Hello, your parcel for order 13-11901-88730 (GALE Touring Jacket) is delayed with the carrier. We are checking it now and will write again within one working day. Sorry for the wait.')
    const upload = contactDraft(failed())
    expect(upload).toBe('Hello, your parcel for order 13-11901-88730 (GALE Touring Jacket) has left our warehouse, but its tracking number did not reach eBay yet. We are fixing that now. Its tracking number is GLS1. Sorry for the trouble.')
    expect(upload).not.toMatch(/delayed with the carrier/)
    expect(contactDraft(printed())).toMatch(/the carrier has not collected it yet/)
    expect(contactDraft(row({ status: 'RETURNED', exceptionReason: 'RETURNED' }))).toMatch(/came back to us/)
    expect(contactDraft(row({ exceptionReason: 'RETURNED_TO_SENDER' }))).toMatch(/on its way back to us/)
    expect(contactDraft(row({ exceptionReason: 'DELIVERY_ATTEMPTED' }))).toMatch(/is delayed with the carrier/)
  })
  it('a parcel without an order says why there is nobody to write to', () => {
    expect(CONTACT_NO_ORDER).toBe('This parcel has no order to write about')
  })
})

describe('Trash (O21)', () => {
  const binned = (over: Partial<ShipRow> = {}) => row({ status: 'PACKED', trackingNumber: null, deletedAt: '2026-12-08T09:40:00.000Z', ...over })

  it('a label is any of the server’s label fields (binRefusalReason)', () => {
    expect(hasLabel(binned())).toBe(false)
    for (const f of ['labelUrl', 'sendcloudParcelId', 'carrierShipmentId', 'labelAttemptId'] as const) expect(hasLabel(binned({ [f]: 'x' }))).toBe(true)
  })

  it('Delete permanently: held where a label exists or a parcel left (the board’s delReason), over the cap', () => {
    expect(deleteHeld([binned()])).toBeNull()
    expect(deleteHeld([binned(), binned({ id: 'x4', labelUrl: 'l' })])).toBe(TRASH_HELD.labelled)
    expect(deleteHeld([binned({ shippedAt: '2026-12-01T00:00:00.000Z' })])).toBe(TRASH_HELD.shipped)
    expect(deleteHeld(Array.from({ length: BULK_MAX + 1 }, (_, i) => binned({ id: `b${i}` })))).toBe('Up to 200 at a time: untick some')
    expect(TRASH_HELD.labelled).toBe('Not for shipments with a bought label: restore it and void the label first. Untick it to delete the others.')
  })

  it('Restore n and Delete: held by permission, a running step, a row not settled; the label reason first for Delete', () => {
    expect(trashBulkHeld([binned()], {}, false, null)).toEqual({ restore: null, delete: null })
    expect(trashBulkHeld([binned()], {}, false, 'No permission')).toEqual({ restore: 'No permission', delete: 'No permission' })
    // Restore stays free for a person who may not delete for good.
    expect(trashBulkHeld([binned()], {}, false, null, 'Only an admin')).toEqual({ restore: null, delete: 'Only an admin' })
    expect(trashBulkHeld([binned()], {}, true, null)).toEqual({ restore: PRINTED_HELD.running, delete: PRINTED_HELD.running })
    expect(trashBulkHeld([binned()], { s1: 'Working…' }, false, null).restore).toBe(PRINTED_HELD.blocked)
    expect(trashBulkHeld([binned({ labelUrl: 'l' })], {}, true, null)).toEqual({ restore: PRINTED_HELD.running, delete: TRASH_HELD.labelled })
  })

  it('Restore says where each shipment shows again: its status stays (review MUST 1)', () => {
    expect(trashAnswer('restore', [binned({ status: 'ON_HOLD' })], 200, { changed: 1, skipped: 0 }).banner.desc).toBe('It is back in the Ship queue’s On hold tab.')
    expect(trashAnswer('restore', [binned({ status: 'CANCELLED' })], 200, { changed: 1, skipped: 0 }).banner.desc).toBe('It is out of the trash.')
    expect(trashAnswer('restore', [binned(), binned({ id: 's2', status: 'ON_HOLD' })], 200, { changed: 2, skipped: 0 }).banner.desc).toBe('They are out of the trash.')
    expect(trashAnswer('restore', [binned(), binned({ id: 's2', status: 'DRAFT' })], 200, { changed: 2, skipped: 0 }).banner.desc).toBe('They are back in Label to buy.')
  })

  it('a 409 names the order the server refused, not the first row ticked (review MUST 2)', () => {
    const a = binned({ id: 'sa', orderId: 'oa', order: { ...binned().order, channelOrderId: 'REF-A' } } as Partial<ShipRow>)
    const c = binned({ id: 'sc', orderId: 'oc', order: { ...binned().order, channelOrderId: 'REF-C' } } as Partial<ShipRow>)
    const out = trashAnswer('restore', [a, c], 409, { code: 'SHIPMENT_SECOND_ROOT', error: 'x', shipments: [{ id: 'sc', orderId: 'oc', liveShipmentId: 'live' }] })
    expect(out).toMatchObject({ kind: 'refused', orderId: 'oc' })
    expect(out.banner.desc).toContain('order REF-C')
    expect(out.banner.desc).not.toContain('REF-A')
  })

  it('the delete confirm’s words', () => {
    expect(DELETE_WORDS.title(2)).toBe('Delete 2 shipments permanently?')
    expect(DELETE_WORDS.title(1)).toBe('Delete 1 shipment permanently?')
    expect(DELETE_WORDS.subtitle).toBe('This cannot be undone. Their audit history stays.')
  })

  it('Restore: done (row and ticked), nothing restored, the O22 SHIPMENT_SECOND_ROOT, unsure', () => {
    expect(trashAnswer('restore', [binned()], 200, { changed: 1, skipped: 0 })).toEqual({ kind: 'done', banner: { tone: 'success', title: '13-11901-88730 restored', desc: 'It is back in Label to buy.' } })
    expect(trashAnswer('restore', [binned(), binned({ id: 's2' })], 200, { changed: 2, skipped: 0 })).toEqual({ kind: 'done', banner: { tone: 'success', title: '2 shipments restored', desc: 'They are back in Label to buy.' } })
    expect(trashAnswer('restore', [binned(), binned({ id: 's2' })], 200, { changed: 1, skipped: 1 }).banner.desc).toBe('They are back in Label to buy. 1 was not in the trash any more.')
    expect(trashAnswer('restore', [binned()], 200, { changed: 0, skipped: 1 })).toMatchObject({ kind: 'refused', banner: { title: 'Nothing was restored' } })
    expect(trashAnswer('restore', [binned()], 409, { code: 'SHIPMENT_SECOND_ROOT', error: 'x', shipments: [{}] })).toEqual({
      kind: 'refused',
      banner: { tone: 'danger', title: 'This order already has another live shipment', desc: '409 SHIPMENT_SECOND_ROOT · order 13-11901-88730: cancel that one or move it to the trash, then restore this one.', action: { label: 'Open the order', kind: 'order' } },
    })
    expect(trashAnswer('restore', [binned()], null, null).kind).toBe('unsure')
    expect(trashAnswer('restore', [binned()], 503, null).kind).toBe('unsure')
  })

  it('Delete: done (audit stays), the O22 SHIPMENT_LABELLED with the count, a refusal, unsure', () => {
    expect(trashAnswer('delete', [binned(), binned({ id: 's2' })], 200, { purged: 2, skipped: 0 })).toEqual({ kind: 'done', banner: { tone: 'success', title: '2 shipments deleted permanently', desc: 'Their audit history stays.' } })
    expect(trashAnswer('delete', [binned(), binned({ id: 's2' })], 409, { code: 'SHIPMENT_LABELLED', shipments: [{}, {}] })).toMatchObject({
      kind: 'refused', banner: { tone: 'danger', title: '2 shipments have a label: void the labels first', desc: '409 SHIPMENT_LABELLED: a moving parcel never goes to the trash. Nothing moved.', action: { label: 'Show them', kind: 'show', ids: [] } },
    })
    expect(trashAnswer('delete', [binned()], 409, { code: 'SHIPMENT_LABELLED', shipments: [{ id: 's9', reason: 'LABELLED' }] })).toMatchObject({ banner: { action: { kind: 'show', ids: ['s9'] } } })
    expect(trashAnswer('delete', [binned()], 400, { error: 'ids[] required' })).toMatchObject({ kind: 'refused', banner: { title: 'ids[] required', desc: 'Nothing was changed.' } })
    expect(trashAnswer('delete', [binned()], null, null).kind).toBe('unsure')
  })
})

describe('a label that nobody may send (06-5, 06-6)', () => {
  const paid = row({ id: 'p', status: 'CANCELLED', exceptionReason: 'LABEL_STILL_PAID', heldReason: 'Cancelled, the label is still paid: Sendcloud refused to take it back: it is with the driver.' })
  const moved = row({ id: 'm', status: 'LABEL_PRINTED', exceptionReason: 'LABEL_OUTDATED', heldReason: 'New address after the label: …' })
  it('the main button voids the label; "Mark shipped" never takes these', () => {
    for (const r of [paid, moved]) expect([excMain(r), canVoid(r)]).toEqual([{ label: 'Void label…', held: null }, true])
    expect(excBulk([paid, moved], {}, false, null).ship).toEqual([])
    expect(excBulk([paid, moved], {}, false, null).void.map((r) => r.id)).toEqual(['p', 'm'])
  })
  it('the row says not to send it, and why the label is paid', () => {
    expect(exceptionWords(paid, new Date())).toMatchObject({ text: 'Do not send it: the order is cancelled', tone: 'danger', sub: 'Sendcloud refused to take it back: it is with the driver.' })
    expect(exceptionWords(moved, new Date()).text).toBe('Do not send it: the buyer has a new address')
  })
})

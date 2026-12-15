import { describe, expect, it } from 'vitest'

import {
  MONEY_NOTE, START_ROUTE, STOP_ROUTE, bookDialog, sendLineOf, bookHeld, parseBookPick, parseBooking, parseStop, planBookRoute, planVoidRoute,
  stopDialog, stopOutcome, voidDialog, voidHeld, voidOutcome, voidRowView, voidSlot, type VoidTarget,
} from './stopVoidModel'

/**
 * FBA v3 FW-20b — the emergency stop, Start again, Book and Void now (board F37; FB-17's routes). Fixtures in the shapes
 * of emergency-stop.service `FbaStopView`, booking.service `FbaBooking`, auto-chain.service `FbaBookRead`, with F37's
 * story: Amazon FR pallet €148.00 booked by Anna, void free until 09:05 (34 min); Amazon IT UPS parcel €86.40 by Auto.
 */
const TZ = 'Europe/Rome'
// Mon 14 Dec 2026 08:31 in Rome.
const NOW = Date.parse('2026-12-14T07:31:00Z')

const FR: VoidTarget = { planId: 'plan-fr', carrier: 'Kuehne+Nagel LTL', mode: 'PALLET', amountCents: 14_800, bookedBy: 'PERSON', voidableUntil: '2026-12-14T08:05:00Z', urgent: true }
const IT: VoidTarget = { planId: 'plan-it', carrier: 'UPS', mode: 'PARCEL', amountCents: 8_640, bookedBy: 'AUTO', voidableUntil: '2026-12-15T01:14:00Z', urgent: false }

describe('routes and keys', () => {
  it('the FB-17 routes, one key slot per plan for a void', () => {
    expect(STOP_ROUTE).toBe('/api/fba/inbound/automation/stop')
    expect(START_ROUTE).toBe('/api/fba/inbound/automation/start')
    expect(planBookRoute('a/b')).toBe('/api/fba/inbound/plans/a%2Fb/book')
    expect(planVoidRoute('p1')).toBe('/api/fba/inbound/plans/p1/void')
    expect(voidSlot('p1')).toBe('fba-plan-void:p1')
  })
})

describe('the reads', () => {
  it('a booking (GET …/void): €, carrier, Amazon\'s deadline; bare or under data; anything else is null', () => {
    const body = {
      planId: 'plan-fr', status: 'CONFIRMED', booked: true, bookedAt: 'x', bookedBy: 'PERSON', confirmedBy: 'anna', partnered: true, mode: 'PALLET',
      carrier: 'Kuehne+Nagel LTL', amountCents: 14_800, currency: 'EUR', shipments: 1, shipped: 0,
      void: { state: 'OPEN', voidableUntil: '2026-12-14T08:05:00Z', msLeft: 2_040_000, urgent: true, words: 'Void free until 09:05' }, voidable: true, words: 'Booked', writesOn: true,
    }
    expect(parseBooking(body)).toMatchObject({ ...FR, status: 'CONFIRMED', booked: true, voidable: true, voidWords: 'Void free until 09:05', writesOn: true })
    expect(parseBooking({ data: body })?.planId).toBe('plan-fr')
    expect(parseBooking({ ok: false, error: 'x' })).toBeNull()
  })

  it('Book\'s pick (GET …/book): the € the dialog names and the POST sends back', () => {
    const p = parseBookPick({
      planId: 'plan-9', status: 'WAITING_FOR_CHOICE', estimateCents: 31_240, verdict: 'STOP', words: '€312.40 is over the €250 a send limit', exceptions: [],
      pick: { found: true, words: 'UPS · 2 shipments', choice: {}, placementOptionId: 'po', shipments: 2, carrierCents: 31_240, feeCents: 0, carrier: 'UPS', mode: 'PARCEL', pallets: 0, voidableUntil: '2026-12-15T07:31:00Z', expiresAt: null },
    })
    expect(p).toMatchObject({ planId: 'plan-9', found: true, estimateCents: 31_240, carrier: 'UPS', mode: 'PARCEL', shipments: 2, verdict: 'STOP' })
    expect(parseBookPick({ planId: 'x' })).toBeNull()
  })

  it('the stop (GET …/stop): who, may stop / start, the open bookings and their €', () => {
    const s = parseStop({
      stopped: false, at: null, by: null, mayStop: true, mayStart: false, openBookingsCents: 23_440, words: 'FBA automation runs.',
      openBookings: [{ planId: 'plan-fr', carrier: 'Kuehne+Nagel LTL', mode: 'PALLET', amountCents: 14_800, bookedBy: 'PERSON', void: { voidableUntil: '2026-12-14T08:05:00Z', urgent: true }, marketplaceId: 'A13', units: 312 }],
    })
    expect(s).toMatchObject({ stopped: false, mayStop: true, mayStart: false, openBookingsCents: 23_440 })
    expect(s?.openBookings).toEqual([FR])
    expect(parseStop({ error: 'x' })).toBeNull()
  })
})

describe('the words (F37)', () => {
  it('a booked row: €, who booked, the void deadline today or with its day', () => {
    expect(voidRowView(FR, NOW, TZ)).toEqual({ planId: 'plan-fr', title: 'Kuehne+Nagel LTL · pallet', amount: '€148', by: 'booked by a person', until: FR.voidableUntil, untilWords: 'void free until 09:05', urgent: true })
    expect(voidRowView(IT, NOW, TZ).untilWords).toBe('void free until 15 Dec 02:14')
    expect(voidRowView({ ...IT, voidableUntil: null }, NOW, TZ).untilWords).toBe('Amazon named no void deadline')
  })

  it('Void now is held with why: no permission, no deadline named, the window ended', () => {
    expect(voidHeld(FR, NOW, null)).toBeNull()
    expect(voidHeld(FR, NOW, 'No permission')).toBe('No permission')
    expect(voidHeld({ voidableUntil: null }, NOW, null)).toMatch(/no void deadline/)
    expect(voidHeld(FR, Date.parse('2026-12-14T08:06:00Z'), null)).toBe('The void window has ended: the booking is final.')
  })

  it('the Void dialog names the € Amazon refunds, once', () => {
    expect(voidDialog(FR, NOW, TZ)).toEqual({
      title: 'Void this pallet?',
      lead: 'Free until 09:05. After that the booking is final.',
      booking: 'Kuehne+Nagel LTL partnered · pallet · booked by a person',
      refund: 'Amazon refunds the €148 in full; the pallet label stops working.',
      back: 'The plan goes back to "Your pick" with fresh options; its units stay held.',
      auto: 'Auto will not book this plan again by itself: it becomes a card in Needs you.',
      keep: 'Keep the booking',
      yes: 'Void now · get €148 back',
    })
  })

  it('the Book dialog names the € and the void deadline; held until the pick has a parcel €', () => {
    const pick = { planId: 'plan-9', found: true, estimateCents: 31_240, carrier: 'UPS', mode: 'PARCEL', shipments: 2, feeCents: 0, voidableUntil: '2026-12-15T07:31:00Z', expiresAt: null, verdict: 'STOP' as const, words: '€312.40 is over the €250 a send limit' }
    expect(bookDialog(pick, NOW, TZ)).toEqual({
      title: 'Book UPS for €312.40?', lead: 'Money is spent when you tap Book.', send: null, cost: '€312.40', monthAfter: null,
      pick: 'UPS partnered · 2 shipments · parcel', fee: null,
      void: 'Void free until 15 Dec 08:31.', auto: 'Auto did not book it: €312.40 is over the €250 a send limit', yes: 'Book €312.40',
    })
    // F44: the send, the € over the limit for this send only, and the month after it.
    const f44 = bookDialog(pick, NOW, TZ, { send: sendLineOf({ from: { code: 'IT-MAIN' }, market: 'DE', boxes: 11, units: 216 }), sendLimitCents: 25_000, month: { usedCents: 64_640, limitCents: 150_000 } })
    expect(f44.send).toBe('IT-MAIN → Amazon DE · 11 boxes')
    expect(f44.cost).toBe('€312.40 · over €250, this send only')
    expect(f44.monthAfter).toBe('€958.80 of €1,500')
    expect(bookDialog({ ...pick, feeCents: 1_368 }, NOW, TZ).fee).toBe('Includes Amazon\'s fee of €13.68 (the Owner\'s to accept).')
    expect(bookHeld(pick)).toBeNull()
    expect(bookHeld(null)).toMatch(/^Reading/)
    expect(bookHeld({ ...pick, found: false, words: 'Amazon has no partnered quote' })).toBe('Amazon has no partnered quote')
    expect(bookHeld({ ...pick, mode: 'PALLET' })).toMatch(/plan window/)
    expect(MONEY_NOTE).toBe('Booking a partnered carrier spends money; every booking shows its void deadline until it ends.')
  })

  it('the stop dialog: what stops, what keeps going, the open bookings to void too, who may start again', () => {
    const d = stopDialog({ stopped: false, at: null, by: null, mayStop: true, mayStart: false, openBookings: [FR, IT], openBookingsCents: 23_440, words: '' }, NOW, TZ)
    expect(d.stops).toEqual(['Nightly and low-stock runs', 'New plans and bookings', 'Proposal cards'])
    expect(d.keeps).toEqual(['Sends already booked (Amazon has them)', 'Tracking and receiving', 'Your own clicks on plans'])
    expect(d.voidOpen).toBe('Also void the 2 open bookings now (€234.40 back): Kuehne+Nagel LTL · pallet until 09:05, UPS · parcel until 15 Dec 02:14')
    expect(d.who).toBe('Anyone may stop. Only the Owner can start again.')
    expect(stopDialog(null, NOW, TZ).voidOpen).toBeNull()
  })
})

describe('answers', () => {
  it('void: ok with the server\'s words, a closed window (409 VOID_WINDOW_CLOSED) says so, refusals, unknown', () => {
    expect(voidOutcome(200, { booking: {}, held: false, words: 'Void sent to Amazon.' })).toEqual({ kind: 'ok', words: 'Void sent to Amazon.' })
    expect(voidOutcome(409, { ok: false, code: 'VOID_WINDOW_CLOSED', error: 'The void window ended at 09:05.' })).toEqual({ kind: 'conflict', words: 'The void window ended at 09:05. Nothing was voided.' })
    expect(voidOutcome(403, { error: 'No permission' })).toEqual({ kind: 'refused', words: 'No permission Nothing was voided.' })
    expect(voidOutcome(null, null).kind).toBe('unknown')
    expect(voidOutcome(502, null).kind).toBe('unknown')
  })

  it('stop and start: what went back to a person, what was voided; the Owner-only 403 is a refusal', () => {
    expect(stopOutcome(200, { stopped: true, heldBack: ['p1'], voided: [{ planId: 'a', ok: true }, { planId: 'b', ok: false }] }, false).words)
      .toBe('No new plan, no booking, no proposal until the Owner starts again. 1 send Auto had not confirmed went back to a person. Void asked for 1 of 2 open bookings; 1 refused (see each send).')
    expect(stopOutcome(200, { stopped: false }, true)).toEqual({ kind: 'ok', words: 'FBA automation runs again from the next run.' })
    expect(stopOutcome(403, { code: 'FORBIDDEN', error: 'Only the Owner starts the FBA automation again' }, true)).toEqual({ kind: 'refused', words: 'Only the Owner starts the FBA automation again Nothing was changed.' })
    expect(stopOutcome(null, null, false).kind).toBe('unknown')
  })
})

/**
 * FBA v3 FW-20b — the emergency stop, Start again, "Book now" and "Void now" (board F37 FbaVoidAndStop; F30 / F31 / F44;
 * the F54 note "booking a partnered carrier spends money; every booking shows its void deadline until it ends"). The pure
 * part: routes, key slots, the reads' shapes and every word the dialogs say. Framework-free: the tests import it in Node.
 *
 * Server (FB-17, `apps/api/src/routes/fba-automation.routes.ts`), all under "Manage FBA inbound":
 *   GET  /api/fba/inbound/automation/stop        state, who / when, the bookings still void-free (and their €)
 *   POST /api/fba/inbound/automation/stop        { voidOpen? } anyone with the FBA role stops every FBA automation (keyed)
 *   POST /api/fba/inbound/automation/start       Start again: the Owner only (403 for anyone else; keyed)
 *   GET  /api/fba/inbound/plans/:id/book         Auto's pick and its € (no Amazon call)
 *   POST /api/fba/inbound/plans/:id/book         { expectCents } a person books it; another € → 409 (keyed). A card's
 *                                                BOOK fix goes through its decide (FB-13: the same bookPlan, and the
 *                                                card records who decided), with the € this GET named.
 *   GET  /api/fba/inbound/plans/:id/void         the booking: €, carrier, Amazon's voidableUntil
 *   POST /api/fba/inbound/plans/:id/void         while now < voidableUntil, else 409 VOID_WINDOW_CLOSED with words (keyed)
 *
 * Each money step asks ONCE, naming the €. Nothing here changes an Amazon FBA quantity.
 */
import { euros } from '@nexus/shared/fba-limits'

import { atWords } from './todayModel'

export const STOP_ROUTE = '/api/fba/inbound/automation/stop'
export const START_ROUTE = '/api/fba/inbound/automation/start'
export const planBookRoute = (planId: string) => `/api/fba/inbound/plans/${encodeURIComponent(planId)}/book`
export const planVoidRoute = (planId: string) => `/api/fba/inbound/plans/${encodeURIComponent(planId)}/void`

/** One key slot per intent (`sendCommand`): a retry of the same press reuses its key; a new press after an answer is new. */
export const STOP_SLOT = 'fba-emergency-stop'
export const START_SLOT = 'fba-emergency-start'
export const voidSlot = (planId: string) => `fba-plan-void:${planId}`

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const unwrap = (body: unknown): unknown => (isRecord(body) && isRecord(body.data) ? body.data : body)

/* ── the reads ────────────────────────────────────────────────────────────────────────────────────── */

export type BookedBy = 'AUTO' | 'PERSON' | null

/** A booking still void-free (Today's `voidWindows`, the stop's `openBookings`, a plan's GET …/void). */
export interface VoidTarget {
  planId: string
  carrier: string | null
  mode: string | null
  amountCents: number | null
  bookedBy: BookedBy
  /** Amazon's deadline; null = Amazon named none (never assumed). */
  voidableUntil: string | null
  urgent: boolean
}

/** GET …/plans/:id/void (`FbaBooking & { writesOn }`). */
export interface BookingRead extends VoidTarget {
  status: string
  booked: boolean
  voidable: boolean
  words: string
  /** The void state's own sentence ("Void free until …", "The window ended …"). */
  voidWords: string
  writesOn: boolean
}

const bookedByOf = (v: unknown): BookedBy => (v === 'AUTO' || v === 'PERSON' ? v : null)

export function parseBooking(body: unknown): BookingRead | null {
  const b = unwrap(body)
  if (!isRecord(b) || typeof b.planId !== 'string') return null
  const v = isRecord(b.void) ? b.void : {}
  return {
    planId: b.planId, status: str(b.status) ?? '', booked: b.booked === true, carrier: str(b.carrier), mode: str(b.mode),
    amountCents: num(b.amountCents), bookedBy: bookedByOf(b.bookedBy), voidableUntil: str(v.voidableUntil), urgent: v.urgent === true,
    voidable: b.voidable === true, words: str(b.words) ?? '', voidWords: str(v.words) ?? '', writesOn: b.writesOn !== false,
  }
}

/** GET …/plans/:id/book (`FbaBookRead`): Auto's pick and its € — the € the dialog names and the POST sends back. */
export interface BookPickRead {
  planId: string
  found: boolean
  estimateCents: number | null
  carrier: string | null
  mode: string | null
  shipments: number
  feeCents: number | null
  voidableUntil: string | null
  expiresAt: string | null
  verdict: 'PASS' | 'STOP' | 'NEEDS_PERSON' | null
  words: string
}

export function parseBookPick(body: unknown): BookPickRead | null {
  const b = unwrap(body)
  if (!isRecord(b) || typeof b.planId !== 'string' || !isRecord(b.pick)) return null
  const p = b.pick
  const verdict = b.verdict === 'PASS' || b.verdict === 'STOP' || b.verdict === 'NEEDS_PERSON' ? b.verdict : null
  return {
    planId: b.planId, found: p.found === true, estimateCents: num(b.estimateCents), carrier: str(p.carrier), mode: str(p.mode),
    shipments: num(p.shipments) ?? 0, feeCents: num(p.feeCents), voidableUntil: str(p.voidableUntil), expiresAt: str(p.expiresAt),
    verdict, words: str(b.words) ?? str(p.words) ?? '',
  }
}

/** GET …/automation/stop (`FbaStopView`). */
export interface StopRead {
  stopped: boolean
  at: string | null
  by: string | null
  mayStop: boolean
  mayStart: boolean
  openBookings: VoidTarget[]
  openBookingsCents: number
  words: string
}

export function parseStop(body: unknown): StopRead | null {
  const b = unwrap(body)
  if (!isRecord(b) || typeof b.stopped !== 'boolean') return null
  const open = Array.isArray(b.openBookings) ? b.openBookings.filter(isRecord) : []
  return {
    stopped: b.stopped, at: str(b.at), by: str(b.by), mayStop: b.mayStop === true, mayStart: b.mayStart === true,
    openBookings: open.filter((o) => typeof o.planId === 'string').map((o) => {
      const v = isRecord(o.void) ? o.void : {}
      return { planId: o.planId as string, carrier: str(o.carrier), mode: str(o.mode), amountCents: num(o.amountCents), bookedBy: bookedByOf(o.bookedBy), voidableUntil: str(v.voidableUntil), urgent: v.urgent === true }
    }),
    openBookingsCents: num(b.openBookingsCents) ?? 0,
    words: str(b.words) ?? '',
  }
}

/* ── words ────────────────────────────────────────────────────────────────────────────────────────── */

/** The F54 note, under every dialog that spends money. */
export const MONEY_NOTE = 'Booking a partnered carrier spends money; every booking shows its void deadline until it ends.'

export const modeWords = (mode: string | null): string => (mode === 'PALLET' ? 'pallet' : mode === 'PARCEL' ? 'parcel' : 'send')
export const bookedByWords = (by: BookedBy): string => (by === 'AUTO' ? 'booked by Auto' : by === 'PERSON' ? 'booked by a person' : 'booked')
/** "UPS · parcel", or the mode alone. */
export const carrierLine = (t: Pick<VoidTarget, 'carrier' | 'mode'>): string => [t.carrier, modeWords(t.mode)].filter(Boolean).join(' · ')
const money = (cents: number | null) => (cents === null ? null : euros(cents))

/** "09:05" today, else "15 Dec 02:14" (Today's own words, `atWords`). */
export const deadlineWords = (iso: string, now: number, timeZone?: string): string => atWords(iso, now, timeZone) ?? iso

/** A booked row (F37): its €, who booked it and the void deadline. */
export interface VoidRowView {
  planId: string
  title: string
  amount: string | null
  by: string
  /** null = Amazon named no deadline: Void now is held with why. */
  until: string | null
  untilWords: string
  urgent: boolean
}

export function voidRowView(t: VoidTarget, now: number, timeZone?: string): VoidRowView {
  return {
    planId: t.planId, title: carrierLine(t) || 'Booked send', amount: money(t.amountCents), by: bookedByWords(t.bookedBy),
    until: t.voidableUntil, untilWords: t.voidableUntil ? `void free until ${deadlineWords(t.voidableUntil, now, timeZone)}` : 'Amazon named no void deadline', urgent: t.urgent,
  }
}

/** Why a void cannot be pressed (held), or null. */
export function voidHeld(t: Pick<VoidTarget, 'voidableUntil'>, now: number, heldReason: string | null): string | null {
  if (heldReason) return heldReason
  if (!t.voidableUntil) return 'Amazon named no void deadline for this booking: it cannot be voided from here.'
  if (Date.parse(t.voidableUntil) <= now) return 'The void window has ended: the booking is final.'
  return null
}

/** The Void dialog (F37): asks once, names the € Amazon refunds. */
export function voidDialog(t: VoidTarget, now: number, timeZone?: string) {
  const amount = money(t.amountCents)
  const until = t.voidableUntil ? deadlineWords(t.voidableUntil, now, timeZone) : null
  return {
    title: `Void this ${modeWords(t.mode)}?`,
    lead: until ? `Free until ${until}. After that the booking is final.` : 'Amazon named no void deadline.',
    booking: [t.carrier ? `${t.carrier} partnered` : 'Partnered carrier', modeWords(t.mode), bookedByWords(t.bookedBy)].join(' · '),
    refund: amount ? `Amazon refunds the ${amount} in full; the ${modeWords(t.mode)} label stops working.` : 'Amazon refunds the booking in full; its label stops working.',
    back: 'The plan goes back to "Your pick" with fresh options; its units stay held.',
    auto: 'Auto will not book this plan again by itself: it becomes a card in Needs you.',
    keep: 'Keep the booking',
    yes: amount ? `Void now · get ${amount} back` : 'Void now',
  }
}

/** What the Book dialog knows beyond Amazon's pick (F44): the send's route and the month's € so far (null = not known). */
export interface BookContext {
  /** "IT-MAIN → Amazon DE · 11 boxes". */
  send?: string | null
  /** The € Auto keeps per send, and this month's used / limit (Today's last-night block, FB-11). */
  sendLimitCents?: number | null
  month?: { usedCents: number; limitCents: number } | null
}

/** "IT-MAIN → Amazon DE · 11 boxes" from a card (F44 "Send"). */
export const sendLineOf = (c: { from: { code: string | null }; market: string; boxes: number | null; units: number }): string =>
  `${c.from.code ?? 'From'} → Amazon ${c.market} · ${c.boxes !== null ? `${c.boxes} ${c.boxes === 1 ? 'box' : 'boxes'}` : `${c.units} u`}`

/** The Book dialog (F44, F54 note): asks once, names the € the POST then sends back as `expectCents`. */
export function bookDialog(p: BookPickRead, now: number, timeZone?: string, ctx: BookContext = {}) {
  const amount = money(p.estimateCents)
  const over = p.estimateCents !== null && ctx.sendLimitCents != null && p.estimateCents > ctx.sendLimitCents ? ` · over ${euros(ctx.sendLimitCents)}, this send only` : ''
  return {
    title: amount ? `Book ${p.carrier ?? 'this send'} for ${amount}?` : 'Book this send?',
    lead: 'Money is spent when you tap Book.',
    send: ctx.send ?? null,
    cost: amount ? `${amount}${over}` : null,
    monthAfter: ctx.month && p.estimateCents !== null ? `${euros(ctx.month.usedCents + p.estimateCents)} of ${euros(ctx.month.limitCents)}` : null,
    pick: [p.carrier ? `${p.carrier} partnered` : null, p.shipments > 1 ? `${p.shipments} shipments` : null, modeWords(p.mode)].filter(Boolean).join(' · ') || p.words,
    fee: p.feeCents && p.feeCents > 0 ? `Includes Amazon's fee of ${euros(p.feeCents)} (the Owner's to accept).` : null,
    void: p.voidableUntil ? `Void free until ${deadlineWords(p.voidableUntil, now, timeZone)}.` : 'Amazon named no void deadline for this pick.',
    auto: p.verdict && p.verdict !== 'PASS' ? `Auto did not book it: ${p.words}` : null,
    yes: amount ? `Book ${amount}` : 'Book',
  }
}

/** Why Book cannot be pressed now, or null (the pick is found, a parcel, with a €). */
export function bookHeld(p: BookPickRead | null): string | null {
  if (!p) return 'Reading Amazon\'s pick…'
  if (!p.found) return p.words || 'Amazon has no pick to book: choose in the plan window.'
  if (p.mode === 'PALLET') return 'A pallet is booked in the plan window (pallet booking comes later).'
  if (p.estimateCents === null) return 'The pick has no € yet: choose in the plan window.'
  return null
}

/** The stop dialog (F37). */
export function stopDialog(read: StopRead | null, now: number, timeZone?: string) {
  const open = read?.openBookings ?? []
  const left = (t: VoidTarget) => (t.voidableUntil ? `until ${deadlineWords(t.voidableUntil, now, timeZone)}` : 'no deadline named')
  return {
    title: 'Emergency stop · every FBA automation',
    lead: 'One click stops; nothing new is sent to Amazon until the Owner starts again.',
    stops: ['Nightly and low-stock runs', 'New plans and bookings', 'Proposal cards'],
    keeps: ['Sends already booked (Amazon has them)', 'Tracking and receiving', 'Your own clicks on plans'],
    voidOpen: open.length === 0 ? null
      : `Also void the ${open.length === 1 ? 'open booking' : `${open.length} open bookings`} now (${euros(read!.openBookingsCents)} back): ${open.map((t) => `${carrierLine(t)} ${left(t)}`).join(', ')}`,
    who: 'Anyone may stop. Only the Owner can start again.',
    yes: 'Stop now',
  }
}

/* ── answers ──────────────────────────────────────────────────────────────────────────────────────── */

export type MoneyOutcome = { kind: 'ok' | 'conflict' | 'refused' | 'unknown'; words: string }

const said = (body: unknown): string | null => (isRecord(body) && typeof body.error === 'string' && body.error.trim() ? body.error.trim() : null)
const codeOf = (body: unknown): string | null => (isRecord(body) && typeof body.code === 'string' ? body.code : null)
const UNKNOWN = 'No clear answer from the server: the outcome is unknown. Read it again before you press again — a retry cannot run it twice.'

/** The void's answer: done (the runner cancels at Amazon), the window closed (409 VOID_WINDOW_CLOSED, the server's words), refused. */
export function voidOutcome(status: number | null, body: unknown): MoneyOutcome {
  if (status === null || status >= 500) return { kind: 'unknown', words: UNKNOWN }
  if (status >= 200 && status < 300) {
    const b = unwrap(body)
    const words = isRecord(b) && typeof b.words === 'string' && b.words ? b.words : 'Void asked: Amazon cancels the booking and refunds it.'
    return { kind: 'ok', words }
  }
  if (status === 409 && codeOf(body) === 'VOID_WINDOW_CLOSED') return { kind: 'conflict', words: `${said(body) ?? 'The void window has ended.'} Nothing was voided.` }
  return { kind: 'refused', words: `${said(body) ?? `The server answered ${status}.`} Nothing was voided.` }
}

/** The stop's answer (and Start again's). */
export function stopOutcome(status: number | null, body: unknown, start: boolean): MoneyOutcome {
  if (status === null || status >= 500) return { kind: 'unknown', words: UNKNOWN }
  if (status >= 200 && status < 300) {
    if (start) return { kind: 'ok', words: 'FBA automation runs again from the next run.' }
    const b = unwrap(body)
    const back = isRecord(b) && Array.isArray(b.heldBack) ? b.heldBack.length : 0
    const voided = isRecord(b) && Array.isArray(b.voided) ? b.voided.filter(isRecord) : []
    const failed = voided.filter((v) => v.ok !== true).length
    return {
      kind: 'ok',
      words: [
        'No new plan, no booking, no proposal until the Owner starts again.',
        back > 0 ? `${back === 1 ? '1 send Auto had not confirmed went' : `${back} sends Auto had not confirmed went`} back to a person.` : null,
        voided.length > 0 ? `Void asked for ${voided.length - failed} of ${voided.length} open bookings${failed ? `; ${failed} refused (see each send)` : ''}.` : null,
      ].filter(Boolean).join(' '),
    }
  }
  return { kind: 'refused', words: `${said(body) ?? `The server answered ${status}.`} Nothing was changed.` }
}

/**
 * FBA v3 FB-17 — a plan's booking as people see it, and "Void now" (boards F30 booked cards, F37 void windows, F44 phone,
 * F54 "Book and Void each ask once naming the €"). Spec: docs/fulfillment-redesign/fba-v3/plan-notes/P1-backend.md FB-17.
 *
 *   booking  read from the plan alone (no Amazon call): a plan is BOOKED once Amazon accepted its carriers
 *            (`confirmTransportationOptions` SUCCESS in the step log). The € is Σ the chosen partnered quotes; the void
 *            deadline is Amazon's `voidableUntil` of those quotes, read from the stored quote — NEVER assumed (none →
 *            UNKNOWN, no void here). Who booked: `confirmedBy` ('auto:<decision id>' = Auto, else the person).
 *   void     POST …/plans/:id/void: while now < voidableUntil, a partnered booking with no shipment marked Shipped is
 *            voided the only way Amazon's 2024-03-20 API voids one: cancelInboundPlan (the runner's CANCELLING step,
 *            through the client → the channel gateway). Holds are released at the click, as a cancel does. At or after the
 *            deadline → 409 VOID_WINDOW_CLOSED with the words (the booking is final, Amazon keeps the €). Amazon writes off
 *            (NEXUS_ENABLE_FBA_INBOUND_SEND ≠ 1) → the cancel is HELD by the runner and the answer says so. One audit row.
 *            GET …/plans/:id/void is the dialog's read: the €, the carrier, the deadline, the words.
 *
 * Nothing here books; it never writes an FBA quantity.
 */
import {
  FBA_VOID_HOURS, fbaUnknownConfirm, fbaVoidState, isFbaFreightMode, FBA_PARTNERED, type FbaVoidState,
} from '@nexus/shared/fba-booking'
import { euros } from '@nexus/shared/fba-limits'
import type { FbaChoiceRequest, FbaPlanOptions, FbaPlanStepEntry, FbaPlanView, FbaTransportOption } from '@nexus/shared/fba-send'
import prisma from '../../db.js'
import * as amazon from '../../clients/amazon-fba-inbound-v2.client.js'
import { auditLogService } from '../audit-log.service.js'
import { bookingUnclearWords, FBA_BOOKING_ABSENT_READ_WORDS, openBookingOf } from './booking-once.js'
import { FbaSendError, type FbaActor } from './contract.js'
import { cancelPlan } from './send.service.js'

/** confirmedBy of a plan Auto booked: 'auto:<FbaSendDecision.id>'. */
export const FBA_AUTO_CONFIRMED_PREFIX = 'auto:'
export const bookedByAuto = (confirmedBy: string | null | undefined): boolean => !!confirmedBy && confirmedBy.startsWith(FBA_AUTO_CONFIRMED_PREFIX)

export interface FbaBooking {
  planId: string
  status: string
  /** Amazon accepted the carriers. */
  booked: boolean
  /** A confirm went to Amazon and its result is not known: never read this as "not booked". */
  unknown: boolean
  bookedAt: string | null
  /** 'AUTO' | 'PERSON' | null (not booked). */
  bookedBy: 'AUTO' | 'PERSON' | null
  confirmedBy: string | null
  partnered: boolean
  mode: 'PARCEL' | 'PALLET' | null
  carrier: string | null
  amountCents: number | null
  currency: string | null
  shipments: number
  shipped: number
  void: FbaVoidState
  /** Void can be pressed now. */
  voidable: boolean
  words: string
}

type PlanFacts = { id: string; status: string; choice: unknown; options: unknown; steps: unknown; confirmedBy: string | null; confirmedAt: Date | null }

/** The transports a choice picked, from the stored options. */
function chosenTransports(choice: FbaChoiceRequest | null, options: FbaPlanOptions | null): FbaTransportOption[] {
  if (!choice?.placementOptionId || !Array.isArray(choice.shipments)) return []
  const placement = options?.placements?.find((p) => p.placementOptionId === choice.placementOptionId)
  if (!placement) return []
  return choice.shipments.flatMap((pick) => {
    const shipment = placement.shipments.find((s) => s.shipmentId === pick.shipmentId)
    const t = shipment?.transport.find((o) => o.transportationOptionId === pick.transportationOptionId)
    return t ? [t] : []
  })
}

/** The booking of a plan, from its own row (and how many of its shipments are marked Shipped). */
export function bookingOf(plan: PlanFacts, shipped: number, now: Date): FbaBooking {
  const steps = (Array.isArray(plan.steps) ? plan.steps : []) as FbaPlanStepEntry[]
  const done = [...steps].reverse().find((e) => e.call === 'confirmTransportationOptions' && e.result === 'SUCCESS')
  const booked = !!done
  const unknown = !booked && openBookingOf(steps, now) !== null
  const transports = chosenTransports(plan.choice as FbaChoiceRequest | null, plan.options as FbaPlanOptions | null)
  const partnered = transports.length > 0 && transports.every((t) => t.shippingSolution === FBA_PARTNERED)
  const quotes = transports.map((t) => t.quote).filter((q): q is NonNullable<FbaTransportOption['quote']> => !!q)
  const currency = quotes[0]?.cost.currency ?? null
  const amountCents = partnered && quotes.length === transports.length && quotes.every((q) => q.cost.currency === currency)
    ? quotes.reduce((s, q) => s + Math.round(q.cost.amount * 100), 0) : null
  const voids = quotes.map((q) => q.voidableUntil)
  const voidableUntil = partnered && voids.length === transports.length && voids.every((v) => !!v) ? [...voids as string[]].sort()[0] : null
  const mode = transports.length ? (transports.some((t) => isFbaFreightMode(t.shippingMode)) ? 'PALLET' : 'PARCEL') : null
  const carrier = [...new Set(transports.map((t) => t.carrierName).filter((n): n is string => !!n))].join(' + ') || null
  const ended = ['CANCELLING', 'CANCELLED'].includes(plan.status)
  const state: FbaVoidState = booked && partnered && !ended
    ? fbaVoidState(voidableUntil, now.toISOString(), amountCents)
    : { state: 'UNKNOWN', voidableUntil, msLeft: null, urgent: false, words: unknown ? bookingUnclearWords(plan.status) : !booked ? 'Not booked: nothing to void.' : ended ? 'The plan is cancelled.' : 'Own carrier: there is no Amazon carrier booking to void.' }
  const voidable = booked && partnered && !ended && shipped === 0 && state.state === 'OPEN'
  const by = booked ? (plan.confirmedBy && plan.confirmedBy.startsWith(FBA_AUTO_CONFIRMED_PREFIX) ? 'AUTO' : 'PERSON') : null
  const money = amountCents !== null ? euros(amountCents) : 'the carrier'
  return {
    planId: plan.id, status: plan.status, booked, unknown, bookedAt: done?.finishedAt ?? null, bookedBy: by, confirmedBy: plan.confirmedBy,
    partnered, mode, carrier, amountCents, currency, shipments: transports.length, shipped, void: state, voidable,
    words: unknown ? bookingUnclearWords(plan.status) : !booked ? (fbaUnknownConfirm(steps) ? FBA_BOOKING_ABSENT_READ_WORDS : 'Not booked yet')
      : shipped > 0 ? `Booked (${money}); a shipment is marked Shipped, so it can no longer be voided.`
        : `Booked by ${by === 'AUTO' ? 'Auto' : 'a person'} · ${money}${mode ? ` · ${mode === 'PALLET' ? `pallet (${FBA_VOID_HOURS.PALLET} h window)` : `parcel (${FBA_VOID_HOURS.PARCEL} h window)`}` : ''} · ${state.words}`,
  }
}

const SELECT = { id: true, status: true, source: true, choice: true, options: true, steps: true, confirmedBy: true, confirmedAt: true } as const

/** The dialog's read (GET …/plans/:id/void): the €, the carrier, Amazon's deadline and the words. No Amazon call. */
export async function readBooking(planId: string, now: Date = new Date()): Promise<FbaBooking & { writesOn: boolean }> {
  const plan = await prisma.fbaInboundPlanV2.findFirst({ where: { id: planId }, select: SELECT })
  if (!plan || plan.source === null) throw new FbaSendError('NOT_FOUND', 'FBA plan not found')
  const shipped = await prisma.fBAShipment.count({ where: { planRowId: planId, shippedAt: { not: null } } })
  return { ...bookingOf(plan, shipped, now), writesOn: amazon.inboundWritesEnabled() }
}

/** The bookings whose void window is open now (Today, the emergency stop dialog). One read per table. */
export async function openBookings(now: Date = new Date()): Promise<Array<FbaBooking & { marketplaceId: string | null; units: number }>> {
  const plans = await prisma.fbaInboundPlanV2.findMany({
    where: { source: { not: null }, status: { in: ['CONFIRMING', 'LABELS', 'READY_TO_SHIP', 'FAILED', 'HELD'] }, confirmedAt: { not: null } },
    select: { ...SELECT, marketplaceId: true, lines: { select: { quantity: true } } },
    take: 200,
  })
  if (!plans.length) return []
  const shippedRows = await prisma.fBAShipment.findMany({ where: { planRowId: { in: plans.map((p) => p.id) }, shippedAt: { not: null } }, select: { planRowId: true } })
  const shippedOf = (id: string) => shippedRows.filter((s) => s.planRowId === id).length
  return plans
    .map((p) => ({ ...bookingOf(p, shippedOf(p.id), now), marketplaceId: p.marketplaceId, units: p.lines.reduce((n, l) => n + l.quantity, 0) }))
    .filter((b) => b.voidable)
    .sort((a, b) => (a.void.voidableUntil ?? '').localeCompare(b.void.voidableUntil ?? ''))
}

/**
 * FB-17d — where a booking's void window stands, beyond open: OPEN (void free now), FINAL (the window ended, or a shipment
 * is marked Shipped: Amazon keeps the €), VOIDED (a person pressed Void now: the `fba_booking_voided` audit row; the plan
 * is cancelling or cancelled), CANCELLED (cancelled after booking without Void now), UNKNOWN (own carrier, or Amazon named
 * no deadline: never assumed).
 */
export type FbaBookingWindowState = 'OPEN' | 'FINAL' | 'VOIDED' | 'CANCELLED' | 'UNKNOWN'
export interface FbaBookingWindow extends FbaBooking {
  marketplaceId: string | null
  units: number
  window: FbaBookingWindowState
  windowWords: string
  /** When Void now was pressed (the audit row); null = not voided here. */
  voidedAt: string | null
}

export function bookingWindowOf(b: FbaBooking, voidedAt: Date | null): Pick<FbaBookingWindow, 'window' | 'windowWords' | 'voidedAt'> {
  const money = b.amountCents !== null ? euros(b.amountCents) : 'the carrier'
  if (b.status === 'CANCELLING' || b.status === 'CANCELLED') {
    if (voidedAt) {
      return {
        window: 'VOIDED', voidedAt: voidedAt.toISOString(),
        windowWords: b.status === 'CANCELLING'
          ? `Void asked at ${voidedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC: Amazon cancels the plan and refunds ${money}.`
          : `Voided at ${voidedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC: the plan is cancelled and Amazon refunds ${money}.`,
      }
    }
    return { window: 'CANCELLED', voidedAt: null, windowWords: 'The plan was cancelled after booking (not with Void now here).' }
  }
  if (b.voidable) return { window: 'OPEN', voidedAt: null, windowWords: b.void.words }
  if (b.void.state === 'ENDED') return { window: 'FINAL', voidedAt: null, windowWords: b.void.words }
  if (b.booked && b.partnered && b.shipped > 0) return { window: 'FINAL', voidedAt: null, windowWords: b.words }
  return { window: 'UNKNOWN', voidedAt: null, windowWords: b.void.words }
}

/**
 * FB-17d — every plan booked since `since` (Amazon accepted its carriers), any state, with where its void window stands;
 * newest booking first. One read per table (plans, shipped shipments, void audit rows); no Amazon call.
 */
export async function bookingsSince(since: Date, now: Date = new Date()): Promise<FbaBookingWindow[]> {
  const plans = await prisma.fbaInboundPlanV2.findMany({
    where: { source: { not: null }, confirmedAt: { gte: since } },
    select: { ...SELECT, marketplaceId: true, lines: { select: { quantity: true } } },
    orderBy: [{ confirmedAt: 'desc' }, { id: 'desc' }],
    take: 500,
  })
  return (await windowsOf(plans, now)).filter((b) => b.booked)
}

/**
 * FB-17d — the bookings of these plans (the run log's sends), any state, booked or not, by plan id. Same reader as
 * Today: one read per table, no Amazon call.
 */
export async function bookingWindowsFor(planIds: readonly string[], now: Date = new Date()): Promise<Map<string, FbaBookingWindow>> {
  const ids = [...new Set(planIds.filter((id) => !!id))]
  if (!ids.length) return new Map()
  const plans = await prisma.fbaInboundPlanV2.findMany({
    where: { id: { in: ids }, source: { not: null } },
    select: { ...SELECT, marketplaceId: true, lines: { select: { quantity: true } } },
  })
  return new Map((await windowsOf(plans, now)).map((b) => [b.planId, b]))
}

type WindowPlan = PlanFacts & { marketplaceId: string | null; lines: Array<{ quantity: number }> }

async function windowsOf(plans: readonly WindowPlan[], now: Date): Promise<FbaBookingWindow[]> {
  if (!plans.length) return []
  const ids = plans.map((p) => p.id)
  const [shippedRows, voids] = await Promise.all([
    prisma.fBAShipment.findMany({ where: { planRowId: { in: ids }, shippedAt: { not: null } }, select: { planRowId: true } }),
    prisma.auditLog.findMany({ where: { entityType: 'FbaInboundPlanV2', action: 'fba_booking_voided', entityId: { in: ids } }, select: { entityId: true, createdAt: true }, orderBy: { createdAt: 'desc' } }),
  ])
  const voidedAt = new Map<string, Date>()
  for (const v of voids) if (!voidedAt.has(v.entityId)) voidedAt.set(v.entityId, v.createdAt)
  return plans.map((p) => {
    const b = bookingOf(p, shippedRows.filter((s) => s.planRowId === p.id).length, now)
    return { ...b, marketplaceId: p.marketplaceId, units: p.lines.reduce((n, l) => n + l.quantity, 0), ...bookingWindowOf(b, voidedAt.get(p.id) ?? null) }
  })
}

/**
 * FB-17d — a send's booking as the run log shows it. bookedBy 'AUTO' | 'PERSON' (person = who confirmed it);
 * voided + refundCents: Void now pressed inside the window refunds the booked quote in full (Amazon's rule), so
 * refundCents = the booked €; what Amazon actually paid back is not read (comingLater). Closed windows included.
 */
export interface FbaSendBookingView {
  planId: string
  booked: boolean
  bookedBy: 'AUTO' | 'PERSON' | null
  person: string | null
  bookedAt: string | null
  mode: 'PARCEL' | 'PALLET' | null
  carrier: string | null
  amountCents: number | null
  voidableUntil: string | null
  state: FbaBookingWindowState | null
  voided: boolean
  refundCents: number | null
  words: string
  comingLater: Record<string, string>
}

export function sendBookingView(planId: string, b: FbaBookingWindow | undefined): FbaSendBookingView {
  if (!b) {
    return {
      planId, booked: false, bookedBy: null, person: null, bookedAt: null, mode: null, carrier: null, amountCents: null, voidableUntil: null,
      state: null, voided: false, refundCents: null, words: 'The plan is not readable here', comingLater: {},
    }
  }
  const voided = b.window === 'VOIDED'
  return {
    planId, booked: b.booked, bookedBy: b.bookedBy, person: b.bookedBy === 'PERSON' ? b.confirmedBy : null, bookedAt: b.bookedAt,
    mode: b.mode, carrier: b.carrier, amountCents: b.amountCents, voidableUntil: b.void.voidableUntil,
    state: b.booked ? b.window : null, voided, refundCents: voided ? b.amountCents : null,
    words: b.booked ? b.windowWords : b.words,
    comingLater: voided ? { refundCents: 'The € Amazon actually refunded is not read yet: this is the booked quote a void refunds in full' } : {},
  }
}

export interface FbaVoidAnswer { plan: FbaPlanView; booking: FbaBooking; held: boolean; words: string }

/** "Void now" (POST …/plans/:id/void). See the header. */
export async function voidPlan(planId: string, who: FbaActor, now: Date = new Date()): Promise<FbaVoidAnswer> {
  if (!who.userId) throw new FbaSendError('NEEDS_PERSON', 'Voiding a booking is a person\'s click: sign in to void it.')
  const before = await readBooking(planId, now)
  if (before.unknown) throw new FbaSendError('WRONG_STATE', before.words)
  if (!before.booked) throw new FbaSendError('WRONG_STATE', 'Not booked: there is nothing to void. Cancel the plan instead.')
  if (!before.partnered) throw new FbaSendError('WRONG_STATE', 'Own carrier: Amazon holds no carrier booking to void. Cancel the plan instead.')
  if (before.shipped > 0) throw new FbaSendError('WRONG_STATE', 'A shipment of this plan is marked Shipped: the booking can no longer be voided.')
  if (before.void.state === 'UNKNOWN') throw new FbaSendError('WRONG_STATE', before.void.words)
  if (before.void.state !== 'OPEN') throw new FbaSendError('VOID_WINDOW_CLOSED', before.void.words)
  const plan = await cancelPlan(planId, who)
  const held = !amazon.inboundWritesEnabled()
  const words = held
    ? `Void asked at ${now.toISOString().slice(11, 16)} UTC, but Amazon writes are off on this server: the void waits and may miss the window (${before.void.voidableUntil}).`
    : `Void sent: Amazon cancels the plan and refunds ${before.amountCents !== null ? euros(before.amountCents) : 'the carrier'} while the window is open. The units are free at the warehouse again.`
  await auditLogService.write({
    userId: who.userId, entityType: 'FbaInboundPlanV2', entityId: planId, action: 'fba_booking_voided',
    before: { status: before.status, bookedBy: before.bookedBy, amountCents: before.amountCents, voidableUntil: before.void.voidableUntil },
    after: { status: plan.status, held },
    metadata: { actor: who.actor, msLeft: before.void.msLeft },
  }).catch(() => undefined)
  return { plan, booking: { ...before, voidable: false }, held, words }
}

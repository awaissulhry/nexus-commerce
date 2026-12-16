/**
 * FBA v3 FB-17 — the emergency stop (boards F37 "Emergency stop · every FBA automation", F31 "Emergency stop on", F30
 * header button). Spec: docs/fulfillment-redesign/fba-v3/plan-notes/P1-backend.md FB-17, plan.md "Safety (binding)".
 *
 *   stop    anyone who reaches the route (`inbound.manage`) may stop: one press sets the existing kill switch
 *           (BrandSettings.fbaAutoKill — the nightly and low-stock runs, Approve and the Auto chain already honour it) and
 *           records who and when in the existing limits row (BrandSettings.fbaAutoLimits.emergencyStop; no migration — the
 *           limit readers ignore the key and a limits save keeps it). A plan Auto had already sent to CONFIRMING goes back
 *           to WAITING_FOR_CHOICE at once (nothing more is sent to Amazon for it); the runner checks the switch again
 *           before Amazon's confirms. Optionally `voidOpen: true` also voids every booking whose window is open (each
 *           through booking.service `voidPlan`). Keeps going: sends already booked, tracking and receiving, a person's
 *           own clicks on plans.
 *   start   only the Owner starts again (403 for anyone else): the kill switch off, the record cleared (the audit keeps it).
 *   read    the state, who pressed it and when, and the bookings still void-free.
 * One audit row per press. Nothing here books or calls Amazon by itself (a void goes through the runner).
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { auditLogService } from '../audit-log.service.js'
import { FBA_AUTO_CONFIRMED_PREFIX, openBookings, voidPlan, type FbaBooking } from '../fba-inbound/booking.service.js'
import { publishPlanChanged } from '../fba-inbound/send.service.js'
import { FBA_STOP_KEY, FbaAutoError, romeTime, type FbaAutoActor } from './common.js'


export interface FbaStopRecord { at: string; by: string; userId: string | null }

export interface FbaStopView {
  stopped: boolean
  at: string | null
  by: string | null
  /** Anyone with the FBA role may stop (F31). */
  mayStop: boolean
  /** Only the Owner starts again. */
  mayStart: boolean
  /** Bookings still void-free (F37 "Also void the 2 open bookings now"). */
  openBookings: Array<Pick<FbaBooking, 'planId' | 'carrier' | 'mode' | 'amountCents' | 'bookedBy' | 'void'> & { marketplaceId: string | null; units: number }>
  openBookingsCents: number
  words: string
}

export function stopRecordOf(limits: unknown): FbaStopRecord | null {
  const s = limits && typeof limits === 'object' && !Array.isArray(limits) ? (limits as Record<string, unknown>)[FBA_STOP_KEY] : null
  if (!s || typeof s !== 'object') return null
  const r = s as Record<string, unknown>
  return typeof r.at === 'string' && typeof r.by === 'string' ? { at: r.at, by: r.by, userId: typeof r.userId === 'string' ? r.userId : null } : null
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export async function readStop(who: FbaAutoActor, now: Date = new Date()): Promise<FbaStopView> {
  const [row, open] = await Promise.all([
    prisma.brandSettings.findFirst({ select: { fbaAutoKill: true, fbaAutoLimits: true } }),
    openBookings(now),
  ])
  const stopped = row?.fbaAutoKill === true
  const record = stopRecordOf(row?.fbaAutoLimits)
  const cents = open.reduce((s, b) => s + (b.amountCents ?? 0), 0)
  return {
    stopped, at: stopped ? record?.at ?? null : null, by: stopped ? record?.by ?? null : null,
    mayStop: true, mayStart: who.isOwner === true,
    openBookings: open.map((b) => ({ planId: b.planId, carrier: b.carrier, mode: b.mode, amountCents: b.amountCents, bookedBy: b.bookedBy, void: b.void, marketplaceId: b.marketplaceId, units: b.units })),
    openBookingsCents: cents,
    words: stopped
      ? `Emergency stop · pressed by ${record?.by ?? 'someone'}${record ? ` at ${romeTime(new Date(record.at))}` : ''}. No new plan, no booking, no proposal.${open.length ? ` ${open.length} send${open.length === 1 ? '' : 's'} booked before the stop stay void-free until their deadlines.` : ''} Only the Owner can start again.`
      : 'FBA automation runs. Anyone may stop it; only the Owner can start it again.',
  }
}

export interface FbaStopAnswer extends FbaStopView {
  /** Plans Auto had sent to CONFIRMING that went back to WAITING_FOR_CHOICE. */
  heldBack: string[]
  voided: Array<{ planId: string; ok: boolean; words: string }>
}

/** Stop every FBA automation of this business (anyone with the FBA role). Body { voidOpen?: boolean }. */
export async function emergencyStop(body: Record<string, unknown>, who: FbaAutoActor, now: Date = new Date()): Promise<FbaStopAnswer> {
  if (body.voidOpen !== undefined && typeof body.voidOpen !== 'boolean') throw new FbaAutoError('REFUSED', 'voidOpen is true or false')
  const record: FbaStopRecord = { at: now.toISOString(), by: who.actor, userId: who.userId }
  const { already, heldBack } = await prisma.$transaction(async (tx) => {
    const existing = await tx.brandSettings.findFirst({ select: { id: true, fbaAutoKill: true, fbaAutoLimits: true } })
    const already = existing?.fbaAutoKill === true
    if (!already) {
      const limits = { ...(isObject(existing?.fbaAutoLimits) ? existing!.fbaAutoLimits as Record<string, unknown> : {}), [FBA_STOP_KEY]: record }
      if (existing) await tx.brandSettings.update({ where: { id: existing.id }, data: { fbaAutoKill: true, fbaAutoLimits: limits as unknown as Prisma.InputJsonValue } })
      else await tx.brandSettings.create({ data: { fbaAutoKill: true, fbaAutoLimits: limits as unknown as Prisma.InputJsonValue } as Prisma.BrandSettingsCreateInput })
    }
    // Auto's picks not yet confirmed at Amazon go back to a person (the runner re-checks the switch before each confirm).
    const auto = await tx.fbaInboundPlanV2.findMany({
      where: { status: 'CONFIRMING', confirmedBy: { startsWith: FBA_AUTO_CONFIRMED_PREFIX } },
      select: { id: true, lines: { select: { productId: true } } },
    })
    const back: string[] = []
    for (const plan of auto) {
      const moved = await tx.fbaInboundPlanV2.updateMany({
        where: { id: plan.id, status: 'CONFIRMING', confirmedBy: { startsWith: FBA_AUTO_CONFIRMED_PREFIX } },
        data: { status: 'WAITING_FOR_CHOICE', currentStep: 'CONFIRM', confirmedBy: null, confirmedAt: null, lastError: 'Emergency stop: Auto did not book this send; a person decides', lastErrorAt: now },
      })
      if (moved.count) {
        back.push(plan.id)
        await publishPlanChanged(tx, plan.id, 'WAITING_FOR_CHOICE', 'CONFIRM', plan.lines.map((l) => l.productId))
      }
    }
    return { already, heldBack: back }
  })
  await auditLogService.write({
    userId: who.userId, entityType: 'BrandSettings', entityId: 'fba-emergency-stop', action: 'fba_emergency_stop',
    before: { stopped: already }, after: { stopped: true, ...record }, metadata: { actor: who.actor, heldBack, voidOpen: body.voidOpen === true },
  }).catch(() => undefined)

  const voided: FbaStopAnswer['voided'] = []
  if (body.voidOpen === true) {
    for (const booking of await openBookings(now)) {
      try {
        const answer = await voidPlan(booking.planId, { actor: who.actor, userId: who.userId }, now)
        voided.push({ planId: booking.planId, ok: true, words: answer.words })
      } catch (error) {
        voided.push({ planId: booking.planId, ok: false, words: error instanceof Error ? error.message : String(error) })
      }
    }
  }
  return { ...(await readStop(who, now)), heldBack, voided }
}

/** Start every FBA automation again: the Owner only. */
export async function startAgain(who: FbaAutoActor, now: Date = new Date()): Promise<FbaStopView> {
  if (!who.isOwner) throw new FbaAutoError('FORBIDDEN', 'Only the Owner starts the FBA automation again')
  const existing = await prisma.brandSettings.findFirst({ select: { id: true, fbaAutoKill: true, fbaAutoLimits: true } })
  if (existing?.fbaAutoKill) {
    const limits = { ...(isObject(existing.fbaAutoLimits) ? existing.fbaAutoLimits as Record<string, unknown> : {}) }
    const record = stopRecordOf(limits)
    delete limits[FBA_STOP_KEY]
    await prisma.brandSettings.update({ where: { id: existing.id }, data: { fbaAutoKill: false, fbaAutoLimits: limits as unknown as Prisma.InputJsonValue } })
    await auditLogService.write({
      userId: who.userId, entityType: 'BrandSettings', entityId: existing.id, action: 'fba_emergency_start',
      before: { stopped: true, ...(record ?? {}) }, after: { stopped: false, at: now.toISOString(), by: who.actor }, metadata: { actor: who.actor },
    }).catch(() => undefined)
  }
  return readStop(who, now)
}

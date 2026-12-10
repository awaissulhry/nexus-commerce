/**
 * MCP full control 07 O17 — carrier pickups, moved out of routes/fulfillment.routes.ts (CR.16) so the Carriers page and
 * Claude's `schedule-pickup` run the same code. Each answers as the route did (RouteAnswer), proven by
 * routes/pickup-parity.vitest.test.ts.
 *
 * A PickupSchedule row per request. A one-time SENDCLOUD pickup is asked of Sendcloud at once (the warehouse's sender
 * address, else the account's default; a dry run while NEXUS_ENABLE_SENDCLOUD_REAL is off); a failure stays on the row
 * as lastDispatchErr. Other carriers' pickups and recurring ones are recorded only.
 *
 * A cancel asks Sendcloud first when Sendcloud holds the pickup (plain-bugs PR3): Nexus marks it cancelled only once
 * Sendcloud agrees; a refusal keeps the row ACTIVE with Sendcloud's words, and "Cancel in Nexus only" ({ nexusOnly })
 * is the explicit way past it.
 */

import { workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { AnswerReply, RouteAnswer, answered, type RouteLog } from '../../lib/route-answer.js'

export interface PickupBody {
  warehouseId?: string | null
  isRecurring?: boolean
  daysOfWeek?: number | null
  scheduledFor?: string | null
  windowStart?: string | null
  windowEnd?: string | null
  contactName?: string | null
  contactPhone?: string | null
  notes?: string | null
  /** Sendcloud's carrier code for the pickup (e.g. "brt"); default: the one carrier among the synced services. */
  carrierCode?: string | null
}

/**
 * Sendcloud's carrier code for a pickup: the one asked for, else the carrier of the Sendcloud services Nexus synced
 * when they all belong to ONE carrier (CarrierService.carrierSubName holds Sendcloud's `carrier`). Several carriers
 * and none asked for: undefined, and the Sendcloud client refuses in words instead of guessing.
 */
export async function pickupCarrierCode(carrierId: string, asked?: string | null): Promise<string | undefined> {
  if (asked && asked.trim()) return asked.trim()
  const services = await prisma.carrierService.findMany({
    where: { carrierId, isActive: true, carrierSubName: { not: null } },
    select: { carrierSubName: true },
    distinct: ['carrierSubName'],
  })
  const codes = [...new Set(services.map((s) => s.carrierSubName!.trim().toLowerCase()).filter(Boolean))]
  return codes.length === 1 ? codes[0] : undefined
}

/** POST /fulfillment/carriers/:code/pickups. */
export async function schedulePickup(code: string, body: PickupBody, log: RouteLog): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  try {
    const carrier = await prisma.carrier.findUnique({ where: { workspace_code: workspaceKey({ code: code as any }) } })
    if (!carrier) return reply.code(404).send({ error: 'Carrier not connected' })

    const isRecurring = !!body.isRecurring
    if (!isRecurring && !body.scheduledFor) {
      return reply.code(400).send({ error: 'scheduledFor required for one-time pickup' })
    }
    if (isRecurring && (!body.daysOfWeek || body.daysOfWeek <= 0)) {
      return reply.code(400).send({ error: 'daysOfWeek bitmap required for recurring pickup' })
    }

    const row = await prisma.pickupSchedule.create({
      data: {
        carrierId: carrier.id,
        warehouseId: body.warehouseId ?? null,
        isRecurring,
        daysOfWeek: body.daysOfWeek ?? null,
        scheduledFor: body.scheduledFor ? new Date(body.scheduledFor) : null,
        windowStart: body.windowStart ?? null,
        windowEnd: body.windowEnd ?? null,
        contactName: body.contactName ?? null,
        contactPhone: body.contactPhone ?? null,
        notes: body.notes ?? null,
        status: 'ACTIVE',
      },
    })

    // One-time SENDCLOUD pickups dispatch immediately so the operator sees confirmation. Failures persist as
    // lastDispatchErr.
    if (!isRecurring && code === 'SENDCLOUD') {
      try {
        const sendcloud = await import('../sendcloud/index.js')
        const creds = await sendcloud.resolveCredentials()
        let senderAddressId: number | null = null
        if (body.warehouseId) {
          const wh = await prisma.warehouse.findUnique({
            where: { id: body.warehouseId },
            select: { sendcloudSenderId: true },
          })
          senderAddressId = wh?.sendcloudSenderId ?? null
        }
        if (!senderAddressId) {
          const senders = await sendcloud.listSenderAddresses(creds)
          senderAddressId = senders.find((s) => s.isDefault)?.id ?? senders[0]?.id ?? null
        }
        if (!senderAddressId) {
          throw new Error('No Sendcloud sender address available')
        }
        const carrierCode = await pickupCarrierCode(carrier.id, body.carrierCode)
        const result = await sendcloud.requestPickup(creds, {
          senderAddressId,
          pickupDate: body.scheduledFor!.slice(0, 10),
          notes: body.notes ?? undefined,
          ...(carrierCode ? { carrierCode } : {}),
          ...(body.windowStart ? { windowStart: body.windowStart } : {}),
          ...(body.windowEnd ? { windowEnd: body.windowEnd } : {}),
        })
        if (result.ok === true) {
          await prisma.pickupSchedule.update({
            where: { id: row.id },
            data: { externalRef: result.externalRef, lastDispatchAt: new Date() },
          })
        } else {
          await prisma.pickupSchedule.update({
            where: { id: row.id },
            data: { lastDispatchErr: result.reason },
          })
        }
      } catch (err: any) {
        await prisma.pickupSchedule.update({
          where: { id: row.id },
          data: { lastDispatchErr: err?.message ?? String(err) },
        }).catch(() => { /* */ })
      }
    }

    const fresh = await prisma.pickupSchedule.findUnique({ where: { id: row.id } })
    return answered({ ok: true, pickup: fresh })
  } catch (error: any) {
    log.error({ err: error }, '[carriers/:code/pickups POST] failed')
    return reply.code(500).send({ error: error?.message ?? String(error) })
  }
}

export interface CancelPickupBody {
  /** "Cancel in Nexus only": mark it cancelled without asking the carrier (the Owner chose it after a refusal). */
  nexusOnly?: boolean
}

/** A Sendcloud pickup id Nexus can cancel: not empty and not a dry-run mock. */
function sendcloudHolds(ref: string | null | undefined): ref is string {
  return !!ref && ref.trim() !== '' && !ref.startsWith('MOCK-PU-')
}

function sameLocalDay(a: Date | null | undefined, b: Date): boolean {
  return !!a && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

/**
 * POST /fulfillment/carriers/:code/pickups/:id/cancel.
 *   unknown id → 404 · already CANCELLED → ok, nothing sent · { nexusOnly } → CANCELLED in Nexus, the row records that
 *   Sendcloud still has it · not Sendcloud, or no real Sendcloud id → CANCELLED in Nexus only, the answer says so ·
 *   recurring Sendcloud → the series stops in Nexus, and today's booking (if the 04:00 run made one) is cancelled at
 *   Sendcloud · one-time Sendcloud → Sendcloud first: cancelled/already cancelled → CANCELLED; 202 →
 *   CANCELLATION_REQUESTED; refused → stays ACTIVE, lastDispatchErr = Sendcloud's words, 409 (502 if unreachable).
 */
export async function cancelPickup(id: string, body: CancelPickupBody | null | undefined, log: RouteLog): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  try {
    const row = await prisma.pickupSchedule.findUnique({ where: { id }, include: { carrier: { select: { code: true } } } })
    if (!row) return reply.code(404).send({ error: 'Pickup not found' })
    if (row.status === 'CANCELLED') {
      const { carrier: _carrier, ...pickup } = row
      return answered({ ok: true, carrierTold: false, message: 'This pickup was already cancelled.', pickup })
    }
    const isSendcloud = row.carrier.code === 'SENDCLOUD'
    const ref = row.externalRef

    if (body?.nexusOnly) {
      const still = isSendcloud && sendcloudHolds(ref)
      const note = still ? `Cancelled in Nexus only; Sendcloud still has pickup ${ref}. Cancel it with the carrier or in the Sendcloud panel.` : null
      const fresh = await prisma.pickupSchedule.update({ where: { id }, data: { status: 'CANCELLED', ...(still ? { lastDispatchErr: note } : {}) } })
      return answered({ ok: true, carrierTold: false, message: note ?? 'Cancelled in Nexus. Tell the carrier yourself.', pickup: fresh })
    }

    if (!isSendcloud || (!row.isRecurring && !sendcloudHolds(ref))) {
      const fresh = await prisma.pickupSchedule.update({ where: { id }, data: { status: 'CANCELLED' } })
      const message = isSendcloud
        ? 'Cancelled in Nexus. Sendcloud never booked this pickup (no Sendcloud id), so there was nothing to cancel there.'
        : 'Cancelled in Nexus only. Tell the carrier yourself.'
      return answered({ ok: true, carrierTold: false, message, pickup: fresh })
    }

    const sendcloud = await import('../sendcloud/index.js')
    const askSendcloud = async (pickupId: string) => {
      try {
        // The account that booked it: one-time bookings use the primary account, the recurring run the warehouse's.
        const creds = await sendcloud.resolveCredentials(row.isRecurring ? row.warehouseId : undefined)
        return await sendcloud.cancelPickup(creds, pickupId)
      } catch (err: any) {
        return { outcome: 'REFUSED' as const, reason: err?.message ?? String(err) }
      }
    }

    if (row.isRecurring) {
      // Sendcloud has no recurring object: the series lives in Nexus. Today's booking is the only one Sendcloud holds.
      const today = sendcloudHolds(ref) && sameLocalDay(row.lastDispatchAt, new Date()) ? await askSendcloud(ref!) : null
      let message = 'Recurring pickups stopped in Nexus.'
      let note: string | null | undefined
      if (today) {
        if (today.outcome === 'REFUSED' || today.outcome === 'UNREACHABLE') {
          note = `Sendcloud did not cancel today's pickup ${ref}: ${today.reason}`
          message += ` ${note} Cancel it with the carrier or in the Sendcloud panel.`
        } else if (today.outcome === 'CANCELLATION_REQUESTED') {
          message += ` Sendcloud Support is cancelling today's pickup ${ref} with the carrier; check the Sendcloud panel for the final answer.`
        } else {
          note = null
          message += ` Today's Sendcloud pickup ${ref} is cancelled${'dryRun' in today && today.dryRun ? ' (dry run: Sendcloud was not asked)' : ''}.`
        }
      }
      const fresh = await prisma.pickupSchedule.update({
        where: { id },
        data: { status: 'CANCELLED', ...(note !== undefined ? { lastDispatchErr: note } : {}) },
      })
      return answered({ ok: true, carrierTold: !!today, message, todaysPickup: today, pickup: fresh })
    }

    const result = await askSendcloud(ref!)
    if (result.outcome === 'REFUSED' || result.outcome === 'UNREACHABLE') {
      await prisma.pickupSchedule.update({ where: { id }, data: { lastDispatchErr: `Sendcloud refused the cancel: ${result.reason}` } })
      const status = result.outcome === 'UNREACHABLE' ? 502 : 409
      return reply.code(status).send({
        error: `Sendcloud says: ${result.reason} The pickup is still booked. Cancel it with the carrier or in the Sendcloud panel, then use "Cancel in Nexus only".`,
        sendcloudReason: result.reason,
        canCancelInNexusOnly: true,
      })
    }
    if (result.outcome === 'CANCELLATION_REQUESTED') {
      const fresh = await prisma.pickupSchedule.update({ where: { id }, data: { status: 'CANCELLATION_REQUESTED', lastDispatchErr: null } })
      return answered({ ok: true, carrierTold: true, message: 'Sendcloud Support is cancelling it with the carrier; check the Sendcloud panel for the final answer.', pickup: fresh })
    }
    const fresh = await prisma.pickupSchedule.update({ where: { id }, data: { status: 'CANCELLED', lastDispatchErr: null } })
    const message = 'dryRun' in result && result.dryRun
      ? 'Cancelled in Nexus (dry run: Sendcloud was not asked).'
      : result.outcome === 'ALREADY_CANCELLED'
        ? 'Sendcloud had it cancelled already; cancelled in Nexus too.'
        : 'Cancelled at Sendcloud and in Nexus.'
    return answered({ ok: true, carrierTold: !('dryRun' in result && result.dryRun), message, pickup: fresh })
  } catch (error: any) {
    log.error({ err: error }, '[carriers/:code/pickups cancel] failed')
    return reply.code(500).send({ error: error?.message ?? String(error) })
  }
}

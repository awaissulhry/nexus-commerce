import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { parseInstant, toUtcIso } from '@nexus/factory-domain/core/time'
import { lateWarningsOf, rowEventIds, SIGNAL_REFUSALS, type LateReason, type LateState } from '@nexus/factory-domain/production/baskets/signals'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf, type FloorContext } from '../../../core/context'
import { floorOf, refuse } from '../calls/access'
import { namedWorker } from '../calls/station'
import { systemView } from '../scans/access'
import { FLOOR_LEAD, leaderBaskets } from './flags'
import type { LateBody } from './signals-contract'

/**
 * Will be late (owb- order workflow, S5 fl3 step 3; design "leader row: Will be late", the late window: 1 · 2 · 3 · 5 days, why;
 * `_owb-fl-common.md` § 1 D: a leader act, floor.lead):
 *
 *   POST /production/baskets/late   { bundleIds 1..50, days, reason, clientEventId }: one OPEN FloorLateWarning per work order
 *                                   of the baskets (the base's table and guard G6) — naming its basket when it is about one,
 *                                   else the whole work order. The office answers it in From the floor, and may answer again (KEPT:
 *                                   the date holds; CHANGED: the promise moves). The customer reads nothing of it.
 *
 * Baskets of the device's own site only. The team leader is named only where the site names workers (and they acknowledged the
 * notice); the device always.
 *
 * owr-s5-2 step 1 (plan.md § 1 "Floor": live Will be late): each warning emits `production.basket_late_told` (ids only: the work
 * order, the warning, its basket or none, the baskets; the work order's customer's id for the office's live wall), so the phones of
 * the site read their basket home again at once. Never the reason, the days, the person or the device.
 */

const keyOf = (context: FloorContext, clientEventId: string) => `${context.deviceId}.${clientEventId}`

export interface LateWarningView {
  readonly id: string
  readonly workOrderId: string
  readonly bundleId: string | null
  readonly basketCodes: string[]
  readonly days: number
  readonly reason: LateReason
  readonly state: LateState
}

/** POST /production/baskets/late, or the offline queue (production.baskets.late). */
export async function sayLate(caller: CommandCaller, body: LateBody, key?: string): Promise<{ readonly warnings: LateWarningView[]; readonly replayed: boolean }> {
  const context = floorOf(caller)
  const baskets = await leaderBaskets(caller, context, body.bundleIds)
  const codeOf = new Map(baskets.map((basket) => [basket.id, basket.code]))
  const companyOf = new Map(baskets.map((basket) => [basket.workOrderId, basket.companyId]))
  // owr-s5-2 step 1: the work order's customer, for the live event's wall (B-PR-09).
  const partyOf = new Map(baskets.map((basket) => [basket.workOrderId, basket.partyId]))
  const groups = lateWarningsOf(baskets)
  const eventIds = rowEventIds(body.clientEventId, groups.length)
  const deviceTime = body.occurredAt ? parseInstant(body.occurredAt) : null
  const { result, replayed } = await command(
    caller,
    { name: 'production.sayLate', idempotencyKey: key ?? keyOf(context, body.clientEventId), input: body, ...(deviceTime ? { deviceTime } : {}) },
    async (tools) => {
      const { tx, now } = tools
      const named = await namedWorker(tx, context.siteId, context.actorId)
      const warnings: LateWarningView[] = []
      for (const [index, group] of groups.entries()) {
        const warningId = newId()
        await tx.floorLateWarning.create({
          data: {
            id: warningId,
            siteId: context.siteId,
            workOrderId: group.workOrderId,
            bundleId: group.bundleId,
            days: body.days,
            reason: body.reason,
            workerId: named?.workerId ?? null,
            employeeId: named?.employeeId ?? null,
            deviceId: context.deviceId,
            clientEventId: eventIds[index]!,
            deviceTime,
            createdAt: now,
            updatedAt: now,
            createdById: named?.workerId ?? null,
          },
          select: { id: true },
        })
        const basketCodes = group.bundleIds.map((id) => codeOf.get(id) ?? id)
        tools.audit({
          action: 'production.sayLate',
          recordType: 'WorkOrder',
          recordId: group.workOrderId,
          companyId: companyOf.get(group.workOrderId) ?? null,
          siteId: context.siteId,
          after: { warningId, bundleId: group.bundleId, bundleIds: group.bundleIds, days: body.days, reason: body.reason, workerId: named?.workerId ?? null, deviceId: context.deviceId, at: toUtcIso(now) },
        })
        tools.emit({
          type: 'production.basket_late_told',
          subject: group.workOrderId,
          companyId: companyOf.get(group.workOrderId) ?? null,
          siteId: context.siteId,
          payload: { workOrderId: group.workOrderId, partyId: partyOf.get(group.workOrderId) ?? null, warningId, bundleId: group.bundleId, bundleIds: [...group.bundleIds] },
        })
        warnings.push({ id: warningId, workOrderId: group.workOrderId, bundleId: group.bundleId, basketCodes, days: body.days, reason: body.reason, state: 'OPEN' })
      }
      return { warnings }
    },
  )
  return { ...result, replayed }
}

/**
 * POST /production/baskets/late/:id/take-back (floor.lead): told by mistake, or the basket is ready after all. By who told it (the person,
 * or the phone where the site names nobody), only while the office has not answered; the row stays, as TAKEN_BACK, and counts for nothing
 * any more. Told again, it is a new warning.
 */
export async function takeLateBack(caller: CommandCaller, lateId: string, idempotencyKey?: string): Promise<{ readonly late: { readonly id: string; readonly state: 'TAKEN_BACK' }; readonly replayed: boolean }> {
  const context = floorOf(caller)
  const known = isUuid(lateId) ? await caller.withClient((db) => db.floorLateWarning.findUnique({ where: { id: lateId }, select: { siteId: true, bundleId: true, workerId: true, deviceId: true, workOrder: { select: { id: true, companyId: true, partyId: true } } } })) : null
  if (!known || known.siteId !== context.siteId || !can(actorOf(context), FLOOR_LEAD, { companyId: known.workOrder.companyId, siteId: known.siteId })) throw new NotFoundError('Late warning not found.', 'Avviso di ritardo non trovato.')
  if (known.workerId !== null ? known.workerId !== context.actorId : known.deviceId !== context.deviceId) refuse(SIGNAL_REFUSALS.LATE_NOT_YOURS)
  // The floor's role adds warnings and changes none: after the checks above the tenant's system writes this one act, and the history says for whom.
  const { result, replayed } = await command(systemView(caller), { name: 'production.takeLateBack', idempotencyKey: `${context.deviceId}.${idempotencyKey ?? lateId}`, input: { lateId } }, async (tools) => {
    const { tx, now } = tools
    await tx.$queryRaw`SELECT "id" FROM "FloorLateWarning" WHERE "id" = ${lateId}::uuid FOR UPDATE`
    const row = await tx.floorLateWarning.findUnique({ where: { id: lateId }, select: { state: true } })
    if (row?.state === 'KEPT' || row?.state === 'CHANGED') refuse(SIGNAL_REFUSALS.LATE_ANSWERED)
    const scope = { companyId: known.workOrder.companyId, siteId: known.siteId }
    if (row?.state === 'OPEN') {
      await tx.floorLateWarning.update({ where: { id: lateId }, data: { state: 'TAKEN_BACK', version: { increment: 1 }, updatedAt: now }, select: { id: true } })
      tools.emit({ type: 'production.basket_late_changed', subject: known.workOrder.id, ...scope, payload: { workOrderId: known.workOrder.id, partyId: known.workOrder.partyId, warningId: lateId, bundleId: known.bundleId } })
    }
    tools.audit({ action: 'production.takeLateBack', recordType: 'WorkOrder', recordId: known.workOrder.id, ...scope, before: { lateId, state: row?.state ?? null }, after: { lateId, state: 'TAKEN_BACK', workerId: known.workerId, deviceId: context.deviceId } })
    return { late: { id: lateId, state: 'TAKEN_BACK' as const } }
  })
  return { ...result, replayed }
}

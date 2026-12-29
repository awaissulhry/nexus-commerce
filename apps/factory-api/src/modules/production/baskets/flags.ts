import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { parseInstant, toUtcIso } from '@nexus/factory-domain/core/time'
import { BASKET_SIGNAL_LIMITS, SIGNAL_REFUSALS } from '@nexus/factory-domain/production/baskets/signals'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type FloorContext } from '../../../core/context'
import { floorOf, refuse } from '../calls/access'
import { namedWorker } from '../calls/station'
import { auditUnchanged } from './moves'
import type { FlagsBody } from './signals-contract'

/**
 * Do this first (owb- order workflow, S5 fl3 step 3; design "leader row: Do this first"; `_owb-fl-common.md` § 1 D: a leader
 * act, floor.lead as help calls check it today):
 *
 *   POST /production/baskets/flags   { bundleIds 1..50, kind FIRST, on, clientEventId }: on → one open FIRST per basket (a
 *                                    basket that has one stays); off → its open one cleared, once (the …_floor_baskets_2
 *                                    guards: a cleared flag never changes again). One command, one Undo-able act.
 *
 * Baskets of the device's own site only (another site's: not found). Who set or cleared it is named only where the site names
 * workers (and the worker acknowledged the notice); the device always. The basket read (fl1) and the lists show the flag.
 *
 * owr-s5-2 step 1 (plan.md § 1 "Floor": live Do this first): the act emits `production.basket_flag_changed`, one per work order of
 * the baskets whose flag changed (ids only; the work order's customer's id for the office's live wall), so the phones of the site
 * read their basket home again at once. A flag set (or cleared) already changes nothing and emits nothing.
 */

export const FLOOR_LEAD = 'floor.lead' as Permission

const keyOf = (context: FloorContext, clientEventId: string) => `${context.deviceId}.${clientEventId}`

export interface SignalBasket {
  readonly id: string
  readonly code: string
  readonly siteId: string
  readonly workOrderId: string
  readonly companyId: string
  /** owr-s5-2: the work order's customer (null: none), for the live events' wall (B-PR-09). */
  readonly partyId: string | null
}

/**
 * The baskets named, each of the device's site and reached with floor.lead (a basket the device cannot see, or of another site:
 * not found). At most 50, each once.
 */
export async function leaderBaskets(caller: CommandCaller, context: FloorContext, ids: readonly string[]): Promise<SignalBasket[]> {
  const wanted = [...new Set(ids)]
  if (wanted.length > BASKET_SIGNAL_LIMITS.bundles) refuse(SIGNAL_REFUSALS.TOO_MANY)
  const rows = await caller.withClient((db) => db.bundle.findMany({ where: { id: { in: wanted } }, select: { id: true, code: true, siteId: true, workOrderId: true, workOrder: { select: { companyId: true, partyId: true } } } }))
  const found = new Map(rows.map((row) => [row.id, row]))
  return wanted.map((id) => {
    const row = found.get(id)
    if (!row || row.siteId !== context.siteId || !can(actorOf(context), FLOOR_LEAD, { companyId: row.workOrder.companyId, siteId: row.siteId })) throw new NotFoundError('Basket not found.', 'Cesto non trovato.')
    return { id: row.id, code: row.code, siteId: row.siteId, workOrderId: row.workOrderId, companyId: row.workOrder.companyId, partyId: row.workOrder.partyId }
  })
}

/**
 * owr-s5-2 step 1: `production.basket_flag_changed` for the baskets whose flag changed, one event per work order (its company, its
 * site, its customer's id). Ids only: never the person, the device or a customer's code.
 */
export function emitFlagChanges(tools: Pick<CommandTools, 'emit'>, baskets: readonly SignalBasket[], kind: FlagsBody['kind'], on: boolean): void {
  for (const group of byWorkOrder(baskets)) {
    tools.emit({
      type: 'production.basket_flag_changed',
      subject: group.workOrderId,
      companyId: group.companyId,
      siteId: group.siteId,
      payload: { workOrderId: group.workOrderId, partyId: group.partyId, bundleIds: group.bundleIds, kind, on },
    })
  }
}

/** The baskets grouped by their work order, in the order they came (each basket once). */
export function byWorkOrder(baskets: readonly SignalBasket[]): { readonly workOrderId: string; readonly companyId: string; readonly siteId: string; readonly partyId: string | null; readonly bundleIds: string[] }[] {
  const groups = new Map<string, { workOrderId: string; companyId: string; siteId: string; partyId: string | null; bundleIds: string[] }>()
  for (const basket of baskets) {
    const group = groups.get(basket.workOrderId) ?? { workOrderId: basket.workOrderId, companyId: basket.companyId, siteId: basket.siteId, partyId: basket.partyId, bundleIds: [] }
    if (!group.bundleIds.includes(basket.id)) group.bundleIds.push(basket.id)
    groups.set(basket.workOrderId, group)
  }
  return [...groups.values()]
}

/** POST /production/baskets/flags, or the offline queue (production.baskets.flag). */
export async function setFlags(caller: CommandCaller, body: FlagsBody, key?: string) {
  const context = floorOf(caller)
  const baskets = await leaderBaskets(caller, context, body.bundleIds)
  const deviceTime = body.occurredAt ? parseInstant(body.occurredAt) : null
  const { result, replayed } = await command(
    caller,
    { name: 'production.flagBaskets', idempotencyKey: key ?? keyOf(context, body.clientEventId), input: body, ...(deviceTime ? { deviceTime } : {}) },
    async (tools) => {
      const { tx, now } = tools
      const ids = baskets.map((basket) => basket.id)
      // The open flags of these baskets, locked: a second leader at the same moment waits, then sees this one's.
      await tx.$queryRaw`SELECT "id" FROM "BasketFlag" WHERE "bundleId" = ANY(${ids}::uuid[]) AND "kind"::text = ${body.kind} AND "clearedAt" IS NULL FOR UPDATE`
      const open = await tx.basketFlag.findMany({ where: { bundleId: { in: ids }, kind: body.kind, clearedAt: null }, select: { id: true, bundleId: true, version: true } })
      const openOf = new Map(open.map((flag) => [flag.bundleId, flag]))
      const named = await namedWorker(tx, context.siteId, context.actorId)
      const touched: SignalBasket[] = []
      let changed = 0
      if (body.on) {
        // One act marks many baskets under one client event id (the unique key is device + event + basket).
        const toSet = baskets.filter((basket) => !openOf.has(basket.id))
        for (const basket of toSet) {
          const flagId = newId()
          await tx.basketFlag.create({
            data: {
              id: flagId,
              companyId: basket.companyId,
              siteId: basket.siteId,
              workOrderId: basket.workOrderId,
              bundleId: basket.id,
              kind: body.kind,
              setAt: now,
              setByWorkerId: named?.workerId ?? null,
              employeeId: named?.employeeId ?? null,
              deviceId: context.deviceId,
              clientEventId: body.clientEventId,
            },
            select: { id: true },
          })
          tools.audit({ action: 'production.flagBaskets', recordType: 'Bundle', recordId: basket.id, companyId: basket.companyId, siteId: basket.siteId, after: { flagId, kind: body.kind, on: true, workerId: named?.workerId ?? null, deviceId: context.deviceId, setAt: toUtcIso(now) } })
          touched.push(basket)
          changed++
        }
      } else {
        for (const basket of baskets) {
          const flag = openOf.get(basket.id)
          if (!flag) continue
          await tx.basketFlag.update({ where: { id: flag.id }, data: { clearedAt: now, clearedByWorkerId: named?.workerId ?? null, version: { increment: 1 } }, select: { id: true } })
          tools.audit({ action: 'production.flagBaskets', recordType: 'Bundle', recordId: basket.id, companyId: basket.companyId, siteId: basket.siteId, before: { flagId: flag.id, on: true }, after: { flagId: flag.id, kind: body.kind, on: false, workerId: named?.workerId ?? null, deviceId: context.deviceId, clearedAt: toUtcIso(now) } })
          touched.push(basket)
          changed++
        }
      }
      // owr-s5-2 step 1: the phones and the office's lists read again (one event per work order of the baskets that changed).
      emitFlagChanges(tools, touched, body.kind, body.on)
      // Marked (or cleared) already, every one: the act still records that it ran.
      if (changed === 0) auditUnchanged(tools, 'production.flagBaskets', baskets, { kind: body.kind, on: body.on, deviceId: context.deviceId })
      return { changed, stay: baskets.length - changed, flags: baskets.map((basket) => ({ bundleId: basket.id, code: basket.code, first: body.on })) }
    },
  )
  return { ...result, replayed }
}

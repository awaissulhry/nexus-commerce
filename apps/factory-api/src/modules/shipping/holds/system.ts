import type { FactoryClient } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { addedAfterYes, LIFT_WORDS, systemHoldPlan, yesWords, type SystemHoldFacts, type SystemHoldPlan } from '@nexus/factory-domain/shipping/holds/system'
import { HOLDABLE_STATUSES } from '@nexus/factory-domain/shipping/holds/holds'
import type { FactoryDatabase } from '@nexus/factory-db'
import { callerFor, command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { defineCron, type CronJob } from '../../../core/cron'
import type { Log } from '../../../core/queue'
import { serverClock } from '../../../core/time'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { activeTenants, systemContext } from '../../../platform/outbox/system'
import { creditAllowsInCommand, planCredit, standingYes } from '../../sales/credit/check'
import { factsOf, lockShipmentRow, placeHoldInCommand, readHolds, releaseHoldInCommand, type LockedShipment } from './store'
// B-OP-041 (order page N6, lines-derived): a shipment's orders are its lines' orders.
import { orderIdsOfShipments, shipmentsOfOrderWhere } from '../shipments/orders-of'
import { creditOf } from '../shipments/credit-of'

/**
 * The holds the system places and lifts by itself (B-W2b-386; FIN-079, follow-up LQ1:01; rules factory-domain
 * shipping/holds/system): over the credit limit (owr-s2-21: the customer's account hold no longer — a customer hold stops only new
 * orders, running orders ship; party.hold_placed / released still sync, as the credit check reads a credit hold). Run in the
 * tenant's system context (placedById / releasedById null) by
 *
 *   the handler `shipping.systemHolds`   on shipment.created and B-OP-040's shipment.orders_changed (the shipment), sales_order.schedule_changed (the order's
 *                                        open shipments: a before-shipping step made, paid, waived or cancelled),
 *                                        party.hold_placed / party.hold_released, credit_check.recorded,
 *                                        credit_limit.changed, payment.allocated and payment.allocation_reversed (the
 *                                        customer's open shipments: a payment lets the goods go at once, taken back it
 *                                        holds them again at once)
 *   the yes to the credit (./let-go.ts)  the shipment, in the same request
 *   the cron `shipping.systemHolds`      every 30 minutes: every open shipment of every tenant (what moves a customer's
 *                                        credit without an event here, as an invoice or a cancelled order, and the
 *                                        shipments made before this step)
 *   the split (../split)                 the new shipment, in the split's own command
 *
 * The plan is read first without a command (nothing to change: no command, no audit row); then ONE command per batch
 * locks each shipment's row, reads again and writes what is still due.
 */

type Reader = FactoryClient | CommandTx

/** The open shipments (DRAFT or PACKED) these facts concern, at most `limit`. */
async function openShipmentIds(db: Reader, where: { readonly shipmentIds?: readonly string[]; readonly salesOrderId?: string; readonly partyId?: string }, limit = 500): Promise<string[]> {
  const rows = await db.shipment.findMany({
    where: {
      status: { in: [...HOLDABLE_STATUSES] },
      // B-OP-032 (order page N5, R-2 / R-9): never a shipment made elsewhere — it is recorded DRAFT → SHIPPED in one command (its
      // holds decided there, in words), so no system hold is synced onto it and factory_packing_refuse_held never fires.
      origin: 'NEXUS',
      ...(where.shipmentIds ? { id: { in: where.shipmentIds.filter(isUuid) } } : {}),
      // B-OP-041: an order's shipments — made for it, or carrying its garments.
      ...(where.salesOrderId ? shipmentsOfOrderWhere(where.salesOrderId) : {}),
      ...(where.partyId ? { partyId: where.partyId } : {}),
    },
    select: { id: true },
    orderBy: { id: 'asc' },
    take: limit,
  })
  return rows.map((row) => row.id)
}

interface ShipmentFacts {
  readonly id: string
  readonly status: string
  readonly companyId: string
  readonly partyId: string
  readonly salesOrderId: string
}

/** What the system rules read for one shipment (the credit plan once per customer and company). */
async function factsFor(db: Reader, shipment: ShipmentFacts, now: Date, credit: Map<string, Promise<boolean>>): Promise<SystemHoldFacts> {
  // B-OP-041 (N6): every order the shipment carries; the balance before shipping of each of them (the earliest open one
  // holds it), and the words name the orders whose balance is open (the first order when none is).
  const orderIds = (await orderIdsOfShipments(db, [shipment])).get(shipment.id) ?? [shipment.salesOrderId]
  const orders = await db.salesOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, number: true } })
  const numberOf = new Map(orders.map((row) => [row.id, row.number]))
  const party = await db.party.findUnique({ where: { id: shipment.partyId }, select: { code: true } })
  const balances = await db.salesOrderMilestone.findMany({ where: { orderId: { in: orderIds }, kind: 'BEFORE_SHIPPING', status: 'OPEN' }, select: { orderId: true, createdAt: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const balance = balances[0] ?? null
  const unpaid = orderIds.filter((id) => balances.some((row) => row.orderId === id))
  const order = { number: (unpaid.length > 0 ? unpaid : [shipment.salesOrderId]).map((id) => numberOf.get(id) ?? '').filter((number) => number !== '').join(', ') }
  const key = `${shipment.partyId}|${shipment.companyId}`
  if (!credit.has(key)) credit.set(key, planCredit(db, { step: 'SHIPMENT', partyId: shipment.partyId, companyId: shipment.companyId, now, askers: [] }).then((plan) => plan?.result === 'HOLD'))
  let creditHeld: SystemHoldFacts['creditHeld'] = null
  if (await credit.get(key)!) {
    // A yes given on this shipment's last HOLD lets it through (the leaving gate does the same).
    if (!(await standingYes(db, { step: 'SHIPMENT', recordType: 'Shipment', recordId: shipment.id, partyId: shipment.partyId }))) {
      const newest = await db.creditCheck.findFirst({ where: { partyId: shipment.partyId, companyId: shipment.companyId, result: 'HOLD' }, select: { checkedAt: true }, orderBy: [{ checkedAt: 'desc' }, { id: 'desc' }] })
      creditHeld = { since: newest?.checkedAt ?? null }
    }
  }
  const holds = (await readHolds(db, [shipment.id])).map(factsOf)
  return {
    customerCode: party?.code ?? 'The customer',
    orderNumber: order?.number ?? '',
    balanceOpenSince: balance?.createdAt ?? null,
    creditHeld,
    holds,
  }
}

const isEmpty = (plan: SystemHoldPlan): boolean => plan.place.length === 0 && plan.lift.length === 0

/** Inside a command: each shipment locked, its system holds placed and lifted as its causes stand now. How many writes. */
export async function syncSystemHoldsInCommand(tools: CommandTools, shipmentIds: readonly string[]): Promise<{ placed: number; lifted: number }> {
  const credit = new Map<string, Promise<boolean>>()
  let placed = 0
  let lifted = 0
  for (const id of [...new Set(shipmentIds)].sort()) {
    const shipment: LockedShipment = await lockShipmentRow(tools.tx, id)
    if (!(HOLDABLE_STATUSES as readonly string[]).includes(shipment.status)) continue
    const plan = systemHoldPlan(await factsFor(tools.tx, shipment, tools.now, credit))
    for (const hold of plan.lift) {
      const row = (await readHolds(tools.tx, [shipment.id])).find((candidate) => candidate.id === hold.id)
      if (!row || row.releasedAt !== null) continue
      await releaseHoldInCommand(tools, shipment, row, { words: hold.reason === 'CREDIT' ? await creditLetsGoInCommand(tools, shipment, row.words) : LIFT_WORDS[hold.reason], bySystem: true })
      lifted++
    }
    for (const hold of plan.place) {
      await placeHoldInCommand(tools, shipment, { reason: hold.reason, words: hold.words, bySystem: true })
      placed++
    }
  }
  return { placed, lifted }
}

/** Why the hold for credit goes, in words: somebody said yes, or the credit allows it. Then a yes that is still asked is needed no more. */
async function creditLetsGoInCommand(tools: CommandTools, shipment: LockedShipment, words: string | null): Promise<string> {
  const yes = await standingYes(tools.tx, { step: 'SHIPMENT', recordType: 'Shipment', recordId: shipment.id, partyId: shipment.partyId })
  if (yes?.checkId) {
    const check = await tools.tx.creditCheck.findUnique({ where: { id: yes.checkId }, select: { overrideTaskId: true } })
    const task = check?.overrideTaskId ? await tools.tx.approvalTask.findUnique({ where: { id: check.overrideTaskId }, select: { decidedById: true } }) : null
    const by = task?.decidedById ? await tools.tx.user.findUnique({ where: { id: task.decidedById }, select: { displayName: true } }) : null
    return by ? yesWords(by.displayName) : LIFT_WORDS.CREDIT
  }
  await creditAllowsInCommand(tools, creditOf(shipment), addedAfterYes(words) !== null)
  return LIFT_WORDS.CREDIT
}

/** The shipments among these whose system holds must change now (read without a command). */
async function shipmentsToSync(db: Reader, shipmentIds: readonly string[], now: Date): Promise<string[]> {
  if (shipmentIds.length === 0) return []
  const credit = new Map<string, Promise<boolean>>()
  const rows = await db.shipment.findMany({ where: { id: { in: [...shipmentIds] } }, select: { id: true, status: true, companyId: true, partyId: true, salesOrderId: true } })
  const due: string[] = []
  for (const row of rows) {
    if (!(HOLDABLE_STATUSES as readonly string[]).includes(row.status)) continue
    if (!isEmpty(systemHoldPlan(await factsFor(db, row, now, credit)))) due.push(row.id)
  }
  return due.sort()
}

const BATCH = 50

/** The system's work for some shipments, as the caller (the tenant's system), in commands of at most 50. */
export async function syncSystemHolds(caller: CommandCaller, shipmentIds: readonly string[], options: { readonly causationId?: string; readonly now?: Date } = {}): Promise<{ placed: number; lifted: number }> {
  const due = await caller.withClient((db) => shipmentsToSync(db, shipmentIds, options.now ?? serverClock.now()))
  const totals = { placed: 0, lifted: 0 }
  for (let start = 0; start < due.length; start += BATCH) {
    const batch = due.slice(start, start + BATCH)
    const { result } = await command(caller, { name: 'shipping.systemHolds', input: { shipmentIds: batch }, ...(options.causationId ? { causationId: options.causationId } : {}) }, async (tools) => {
      const done = await syncSystemHoldsInCommand(tools, batch)
      // Every command writes at least one audit row: a batch the plan found due but that changed meanwhile says so.
      if (done.placed + done.lifted === 0) tools.audit({ action: 'shipping.systemHoldsChecked', recordType: 'Shipment', recordId: batch[0]!, after: { shipmentIds: batch, changed: 0 } })
      return done
    })
    totals.placed += result.placed
    totals.lifted += result.lifted
  }
  return totals
}

interface EventFacts {
  readonly shipmentId?: unknown
  readonly orderId?: unknown
  readonly partyId?: unknown
  readonly paymentId?: unknown
}

/** The open shipments an event concerns. */
async function shipmentsOfEvent(db: Reader, type: string, payload: EventFacts): Promise<string[]> {
  // B-OP-040 (N6): the orders a shipment carries changed: its holds follow every order's balance before shipping.
  if (type === 'shipment.created' || type === 'shipment.orders_changed') return typeof payload.shipmentId === 'string' ? openShipmentIds(db, { shipmentIds: [payload.shipmentId] }) : []
  if (type === 'sales_order.schedule_changed') return typeof payload.orderId === 'string' && isUuid(payload.orderId) ? openShipmentIds(db, { salesOrderId: payload.orderId }) : []
  const partyId = typeof payload.partyId === 'string' ? payload.partyId : typeof payload.paymentId === 'string' && isUuid(payload.paymentId) ? (await db.payment.findUnique({ where: { id: payload.paymentId }, select: { partyId: true } }))?.partyId : null
  return partyId && isUuid(partyId) ? openShipmentIds(db, { partyId }) : []
}

export const SYSTEM_HOLD_EVENTS = ['shipment.created', 'sales_order.schedule_changed', 'party.hold_placed', 'party.hold_released', 'credit_check.recorded', 'credit_limit.changed', 'payment.allocated', 'payment.allocation_reversed', /* B-OP-040 */ 'shipment.orders_changed'] as const

export function systemHoldsHandler(): EventHandler {
  return defineHandler({
    name: 'shipping.systemHolds',
    events: [...SYSTEM_HOLD_EVENTS],
    attempts: 10,
    async handle(event, { caller }) {
      const ids = await caller.withClient((db) => shipmentsOfEvent(db, event.type, event.payload as EventFacts))
      if (ids.length > 0) await syncSystemHolds(caller, ids, { causationId: event.eventId })
    },
  })
}

export interface SystemHoldsSweepOptions {
  readonly database: FactoryDatabase
  readonly log: Log
}

/** One pass over every active tenant's open shipments (the cron's tick; tests call it directly). */
export async function runSystemHoldsSweep(options: SystemHoldsSweepOptions): Promise<{ tenants: number; placed: number; lifted: number; failed: number }> {
  const totals = { placed: 0, lifted: 0, failed: 0 }
  const tenants = await activeTenants(options.database)
  for (const tenantId of tenants) {
    const caller = callerFor(options.database, systemContext(tenantId, `shipping-system-holds-${Date.now()}`))
    try {
      const ids = await caller.withClient((db) => openShipmentIds(db, {}, 2000))
      const done = await syncSystemHolds(caller, ids)
      totals.placed += done.placed
      totals.lifted += done.lifted
    } catch (error) {
      totals.failed++
      options.log.error({ err: error, tenantId }, 'shipment system holds could not be kept')
    }
  }
  const run = { tenants: tenants.length, ...totals }
  if (run.placed + run.lifted + run.failed > 0) options.log.info({ ...run }, 'shipment system holds')
  return run
}

/** The scheduler's cron: every 30 minutes. */
export function systemHoldsCron(options: SystemHoldsSweepOptions): CronJob {
  return defineCron({
    name: 'shipping.systemHolds',
    schedule: '*/30 * * * *',
    async run() {
      await runSystemHoldsSweep(options)
    },
  })
}

import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { BASKET_MOVE_ACTION, buildOrderLog, type LogAuditRow } from '@nexus/factory-domain/sales/order-log/build'
import { ACTION_FACES, type FaceGate, type LogAudience } from '@nexus/factory-domain/sales/order-log/faces'
import type { CommandCaller } from '../../../core/command'
import { officeContextOf, seenOrdersWhere, seenRequestsWhere } from './access'
import { forReader, officeRows, peopleOf, rowsNamingPriced, type LogPlace } from './log'
import { seesPrices } from '@nexus/factory-domain/files/priced'
import { tellsOfPayment } from '@nexus/factory-domain/sales/order-log/payments'
import { hearsWaitsOf } from './money-waits'
import { actorOf } from '../../../core/context'
import { LATEST_CHANGES_MAX } from './log-contract'
import { ownOrdersOf } from './on-the-order'
import { departmentLooks, operationsOf, stepDepartmentsOf } from '../../production/baskets/store' // owr-s2-32 step 2: S5's ONE step → department rule
import { reasonsOfMoneyChanges } from '../../../platform/audit/money-changes'

/**
 * owr-s2-1 O5b (owr- "orders, both doors", step 3; R5 O5 b; prototype office.js:51 Today › "Last changes": the 7 latest log lines
 * across orders — letters face · what · from → to · "who · order no · time"): GET /sales/orders/latest-changes?limit=1–7.
 *
 *   rows     the AuditLog rows of the order records the ONE order log reads (the order, its lines, a Draft/Sent order and its lines,
 *            a shipment) whose action the log names (factory-domain order-log/faces ACTION_FACES: never an unnamed OTHER row on
 *            Today), newest first — read in pages of the audit table by id (UUIDv7: time order within the tenant; the per-record
 *            index does not serve a cross-order "newest"), at most ROUNDS pages, then each row's order or request found
 *   who      only the orders and requests the reader may see: orders.view over the record's company AND customer, OR orders.view.own
 *            while on it (access.ts seenOrdersWhere / seenRequestsWhere with on-the-order.ts ownOrdersOf — the designer scope);
 *            every other row is skipped, never counted
 *   faces    the ONE order log's builder, the office's face (an office person or a customer's person by name; SYSTEM) — and on
 *            Today a floor worker NEVER by name, whatever the site's gate: the department (the brief's wall: "never a worker name")
 *   values   typed only (a life word, a date, a count, a picture): no price, cost or note reaches a value, whatever the grains
 *   files    a row that names a priced file only for a reader who sees prices (./log rowsNamingPriced), as in the order's own log
 *   payments a row that tells of a payment only to who hears that the order waits for money, as in the order's own log
 *   designer a person and a typed word as the order's own log gives them to the factory's designer (./log officeRows)
 *   order    each row's `order`: ORDER (its SO- number) or REQUEST (its RQ- number, null while never sent) and its id
 *   baskets  owr-s2-32 step 2 (prototype office.js:51 "Basket B-0408" · "6 Packing → Ready to ship"): a floor row on an order (a basket
 *            moved, a move taken back, its route changed or set back) says its basket's code as the subject's label; a basket moved by
 *            hand says from → to as the route steps' departments (S5's one step → department rule; Ready to ship: that life). Only
 *            this read asks for them (the builder's opt-in `rowLabels` / `stepDepartments`): the order's own log answers as before.
 *            The department only — never a worker, a price or a note.
 *
 * Load: no index on the audit table's time across records (schema queue: a line to lead 68 in LF2/shared-asks.md); the read walks
 * the primary key backwards in pages of BATCH rows.
 */

type Reader = FactoryClient

const RECORD_TYPES = ['SalesOrder', 'SalesOrderLine', 'PortalOrderRequest', 'PortalOrderRequestLine', 'Shipment'] as const
const NAMED_ACTIONS: readonly string[] = Object.keys(ACTION_FACES)
const BATCH = 60
const ROUNDS = 5

type AuditRead = LogAuditRow & { readonly siteId: string | null }
const AUDIT_COLUMNS = { id: true, at: true, audience: true, actorId: true, action: true, recordType: true, recordId: true, before: true, after: true, reason: true, siteId: true } as const satisfies Prisma.AuditLogSelect
type AuditRow = Prisma.AuditLogGetPayload<{ select: typeof AUDIT_COLUMNS }>
interface OrderOfRow {
  readonly kind: 'ORDER' | 'REQUEST'
  readonly id: string
  readonly number: string | null
}

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)]

/** GET /sales/orders/latest-changes (see the file's head). */
export async function latestChanges(caller: CommandCaller, query: { readonly limit: number }) {
  const context = officeContextOf(caller)
  const limit = Math.max(1, Math.min(LATEST_CHANGES_MAX, query.limit))
  const sees = seesPrices(actorOf(context))
  return caller.withClient(async (client) => {
    const own = await ownOrdersOf(client, context)
    const kept: { row: AuditRead; order: OrderOfRow; place: LogPlace; label: string | null }[] = []
    let before: string | null = null
    for (let round = 0; round < ROUNDS && kept.length < limit; round += 1) {
      // Typed here: the page's last id feeds the next page's `where` (else the loop's inference turns on itself).
      const batch: AuditRow[] = await client.auditLog.findMany({
        where: { recordType: { in: [...RECORD_TYPES] }, action: { in: [...NAMED_ACTIONS] }, ...(before ? { id: { lt: before } } : {}) },
        orderBy: { id: 'desc' },
        take: BATCH,
        select: AUDIT_COLUMNS,
      })
      if (batch.length === 0) break
      before = batch[batch.length - 1]!.id
      const priced = sees ? new Set<string>() : await rowsNamingPriced(client, batch)
      const rows = batch.filter((row) => !priced.has(row.id)).map((row): AuditRead => ({ id: row.id, at: toUtcIso(row.at), audience: row.audience as LogAudience, actorId: row.actorId, action: row.action, recordType: row.recordType, recordId: row.recordId, before: row.before, after: row.after, reason: row.reason, siteId: row.siteId }))
      const found = await ordersOfRows(client, rows)
      // Only the orders and requests the reader may see (the designer scope through on-the-order.ts), in SQL.
      const orderIds = unique([...found.values()].flatMap((entry) => (entry.kind === 'ORDER' ? [entry.id] : [])))
      const requestIds = unique([...found.values()].flatMap((entry) => (entry.kind === 'REQUEST' ? [entry.id] : [])))
      const seenOrders = orderIds.length > 0 ? await client.salesOrder.findMany({ where: { AND: [seenOrdersWhere(context, own), { id: { in: orderIds } }] }, select: { id: true, number: true, companyId: true, partyId: true } }) : []
      const seenRequests = requestIds.length > 0 ? await client.portalOrderRequest.findMany({ where: { AND: [seenRequestsWhere(context, own), { id: { in: requestIds } }] }, select: { id: true, number: true, companyId: true, partyId: true } }) : []
      const seen = new Map<string, { readonly number: string | null; readonly place: LogPlace }>([['ORDER', seenOrders] as const, ['REQUEST', seenRequests] as const].flatMap(([kind, list]) => list.map(({ id, number, ...of }) => [`${kind}:${id}`, { number, place: { ...of, recordId: id } }] as const)))
      const changes = await reasonsOfMoneyChanges(client, rows)
      for (const row of rows) {
        const entry = found.get(row.id)
        const at = entry ? seen.get(`${entry.kind}:${entry.id}`) : undefined
        if (!entry || !at) continue
        if (tellsOfPayment(row.action) && !hearsWaitsOf(actorOf(context), at.place)) continue
        kept.push({ row: forReader(actorOf(context), at.place, row, changes), order: { kind: entry.kind, id: entry.id, number: at.number }, place: at.place, label: entry.label })
        if (kept.length >= limit) break
      }
      if (batch.length < BATCH) break
    }
    if (kept.length === 0) return { rows: [] }
    const rows = kept.map((entry) => entry.row)
    // Names: office people and customer people only — a floor row stays nameless here (its department), whatever the gate.
    const people = await peopleOf(client, rows.filter((row) => row.audience !== 'FLOOR'), 'office')
    const gate: FaceGate = { workerNamesOpen: false }
    const labels = new Map(kept.flatMap((entry) => (entry.label ? [[entry.row.recordId, entry.label] as const] : [])))
    // owr-s2-32 step 2: the basket's code on its order's floor row; the departments of the steps a basket moved between.
    const rowLabels = new Map(rows.flatMap((row) => { const code = basketCodeOf(row); return code ? [[row.id, code] as const] : [] }))
    const stepDepartments = await stepDepartmentsOfSteps(client, unique(rows.flatMap((row) => (row.action === BASKET_MOVE_ACTION ? movedStepsOf(row) : []))))
    const built = buildOrderLog(rows, { door: 'office', gate, ...people, hiddenWorkerRows: new Set(rows.filter((row) => row.audience === 'FLOOR').map((row) => row.id)), labels, rowLabels, stepDepartments })
    const orderOf = new Map(kept.map((entry) => [entry.row.id, entry.order]))
    const placeOf = new Map(kept.map((entry) => [entry.row.id, entry.place]))
    const read = await officeRows(client, actorOf(context), rows, built, (rowId) => placeOf.get(rowId)!)
    return { rows: read.map((row) => ({ ...row, order: orderOf.get(row.id)! })) }
  })
}

/** Each row's order or request (and its subject's label: "Line 2", a shipment's number), by its record. */
async function ordersOfRows(client: Reader, rows: readonly AuditRead[]): Promise<Map<string, OrderOfRow & { readonly label: string | null }>> {
  const of = (type: string) => unique(rows.filter((row) => row.recordType === type).map((row) => row.recordId))
  const orderLineIds = of('SalesOrderLine')
  const requestLineIds = of('PortalOrderRequestLine')
  const shipmentIds = of('Shipment')
  const orderLines = orderLineIds.length > 0 ? await client.salesOrderLine.findMany({ where: { id: { in: orderLineIds } }, select: { id: true, orderId: true, seq: true } }) : []
  const requestLines = requestLineIds.length > 0 ? await client.portalOrderRequestLine.findMany({ where: { id: { in: requestLineIds } }, select: { id: true, requestId: true, seq: true } }) : []
  const shipments = shipmentIds.length > 0 ? await client.shipment.findMany({ where: { id: { in: shipmentIds } }, select: { id: true, salesOrderId: true, number: true } }) : []
  const orderLineOf = new Map(orderLines.map((line) => [line.id, line]))
  const requestLineOf = new Map(requestLines.map((line) => [line.id, line]))
  const shipmentOf = new Map(shipments.map((shipment) => [shipment.id, shipment]))
  const out = new Map<string, OrderOfRow & { readonly label: string | null }>()
  for (const row of rows) {
    if (row.recordType === 'SalesOrder') out.set(row.id, { kind: 'ORDER', id: row.recordId, number: null, label: null })
    else if (row.recordType === 'PortalOrderRequest') out.set(row.id, { kind: 'REQUEST', id: row.recordId, number: null, label: null })
    else if (row.recordType === 'SalesOrderLine') {
      const line = orderLineOf.get(row.recordId)
      if (line) out.set(row.id, { kind: 'ORDER', id: line.orderId, number: null, label: `Line ${line.seq}` })
    } else if (row.recordType === 'PortalOrderRequestLine') {
      const line = requestLineOf.get(row.recordId)
      if (line) out.set(row.id, { kind: 'REQUEST', id: line.requestId, number: null, label: `Line ${line.seq}` })
    } else if (row.recordType === 'Shipment') {
      const shipment = shipmentOf.get(row.recordId)
      if (shipment?.salesOrderId) out.set(row.id, { kind: 'ORDER', id: shipment.salesOrderId, number: null, label: shipment.number })
    }
  }
  return out
}

// ---- owr-s2-32 step 2 (Today › Last changes: the basket and its departments) -------------------------------------------------------------

/** The floor's actions written on an order's row (S5 owb-fl2: moves.ts, route-edits.ts), each carrying its basket's `after.code`. */
export const BASKET_ACTIONS: ReadonlySet<string> = new Set([BASKET_MOVE_ACTION, 'production.baskets.moveUndo', 'production.baskets.route', 'production.baskets.routeNormal'])

/** A floor row's basket code ("B-0408"), only on an order's row of a basket action; else null. */
export function basketCodeOf(row: Pick<LogAuditRow, 'action' | 'recordType' | 'after'>): string | null {
  if (row.recordType !== 'SalesOrder' || !BASKET_ACTIONS.has(row.action)) return null
  const after = row.after !== null && typeof row.after === 'object' && !Array.isArray(row.after) ? (row.after as Record<string, unknown>) : {}
  return typeof after.code === 'string' && after.code.trim() !== '' ? after.code.trim() : null
}

/** The route steps a basket moved between (`after.from` / `after.to`, null = Ready to ship: no step). */
export function movedStepsOf(row: Pick<LogAuditRow, 'after'>): string[] {
  const after = row.after !== null && typeof row.after === 'object' && !Array.isArray(row.after) ? (row.after as Record<string, unknown>) : {}
  return [after.from, after.to].filter((step): step is string => typeof step === 'string')
}

/** Each step's department number (S5's ONE rule, production/baskets/store stepDepartmentsOf), by its operation id; none: an empty map. */
async function stepDepartmentsOfSteps(client: Reader, stepIds: readonly string[]): Promise<Map<string, number>> {
  if (stepIds.length === 0) return new Map()
  const steps = await client.workOrderOperation.findMany({ where: { id: { in: [...stepIds] } }, select: { id: true, workOrderId: true } })
  const workOrderIds = unique(steps.map((step) => step.workOrderId))
  if (workOrderIds.length === 0) return new Map()
  const [operations, departments] = await Promise.all([operationsOf(client, workOrderIds), departmentLooks(client)])
  const looks = await stepDepartmentsOf(client, workOrderIds, [...operations.values()].flat(), departments)
  return new Map(stepIds.flatMap((id) => { const look = looks.get(id); return look ? [[id, look.number] as const] : [] }))
}

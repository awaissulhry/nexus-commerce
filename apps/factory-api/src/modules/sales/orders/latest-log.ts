import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { buildOrderLog, type LogAuditRow } from '@nexus/factory-domain/sales/order-log/build'
import { ACTION_FACES, type FaceGate, type LogAudience } from '@nexus/factory-domain/sales/order-log/faces'
import type { CommandCaller } from '../../../core/command'
import { officeContextOf, seenOrdersWhere, seenRequestsWhere } from './access'
import { peopleOf } from './log'
import { LATEST_CHANGES_MAX } from './log-contract'
import { ownOrdersOf } from './on-the-order'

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
 *   order    each row's `order`: ORDER (its SO- number) or REQUEST (its RQ- number, null while never sent) and its id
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
  return caller.withClient(async (client) => {
    const own = await ownOrdersOf(client, context)
    const kept: { row: AuditRead; order: OrderOfRow; label: string | null }[] = []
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
      const rows = batch.map((row): AuditRead => ({ id: row.id, at: toUtcIso(row.at), audience: row.audience as LogAudience, actorId: row.actorId, action: row.action, recordType: row.recordType, recordId: row.recordId, before: row.before, after: row.after, reason: row.reason, siteId: row.siteId }))
      const found = await ordersOfRows(client, rows)
      // Only the orders and requests the reader may see (the designer scope through on-the-order.ts), in SQL.
      const orderIds = unique([...found.values()].flatMap((entry) => (entry.kind === 'ORDER' ? [entry.id] : [])))
      const requestIds = unique([...found.values()].flatMap((entry) => (entry.kind === 'REQUEST' ? [entry.id] : [])))
      const seenOrders = orderIds.length > 0 ? await client.salesOrder.findMany({ where: { AND: [seenOrdersWhere(context, own), { id: { in: orderIds } }] }, select: { id: true, number: true } }) : []
      const seenRequests = requestIds.length > 0 ? await client.portalOrderRequest.findMany({ where: { AND: [seenRequestsWhere(context, own), { id: { in: requestIds } }] }, select: { id: true, number: true } }) : []
      const numberOf = new Map<string, string | null>([...seenOrders.map((row) => [`ORDER:${row.id}`, row.number] as const), ...seenRequests.map((row) => [`REQUEST:${row.id}`, row.number] as const)])
      for (const row of rows) {
        const entry = found.get(row.id)
        if (!entry || !numberOf.has(`${entry.kind}:${entry.id}`)) continue
        kept.push({ row, order: { kind: entry.kind, id: entry.id, number: numberOf.get(`${entry.kind}:${entry.id}`) ?? null }, label: entry.label })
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
    const built = buildOrderLog(rows, { door: 'office', gate, ...people, hiddenWorkerRows: new Set(rows.filter((row) => row.audience === 'FLOOR').map((row) => row.id)), labels })
    const orderOf = new Map(kept.map((entry) => [entry.row.id, entry.order]))
    return { rows: built.map((row) => ({ ...row, order: orderOf.get(row.id)! })) }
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

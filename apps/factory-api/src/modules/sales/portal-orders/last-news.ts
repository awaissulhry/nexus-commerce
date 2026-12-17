import { toUtcIso } from '@nexus/factory-domain/core/time'
import { buildOrderLog, type LogAuditRow } from '@nexus/factory-domain/sales/order-log/build'
import { CUSTOMER_ALLOWED_ACTIONS, type LogAudience, type OrderLogAction } from '@nexus/factory-domain/sales/order-log/faces'
import type { SheetRowKind } from '@nexus/factory-domain/sales/portal-orders/sheet-rows'
import { peopleOf, rowsNamingPriced } from '../orders/log'
import type { PortalReader } from './access'

/**
 * owr-s2-2 (web A's ask, P2; prototype portal.js:16 `lastNews` = logLines(order, 'portal')[0], the List's "Last news" column): each
 * portal sheet row's newest order-log line the customer may read — its word key and when.
 *
 *   records  the row's own: an ORDER — the order, its lines, the Draft/Sent order(s) it came from and their lines, its shipments; a
 *            DRAFT or REQUEST — the request and its lines. Every record of THIS party only (row-level keys filtered by the party; the
 *            rows themselves came from the partner read). The order's files' rows are not read here (the full log has them).
 *   which    only the actions of the customer's ALLOW-list (order-log/faces.ts), then the ONE builder in the portal's face
 *            (own-rows-only actions only when its own people wrote them; a factory person "The factory"; never a worker's name,
 *            never an office note) — the first row it keeps is the news
 *   load     ONE audit read for the page, newest first, at most NEWS_MAX rows (a row whose news lies beyond them answers null)
 */

export const NEWS_MAX = 2000

type AuditRead = LogAuditRow & { readonly siteId: string | null }

export interface LastNews {
  readonly action: OrderLogAction
  readonly at: string
}

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)]

/** The newest news of each row (absent: none, or beyond the page's read). */
export async function lastNewsOf(reader: PortalReader, items: readonly { readonly kind: SheetRowKind; readonly id: string }[]): Promise<Map<string, LastNews>> {
  const out = new Map<string, LastNews>()
  const orderIds = unique(items.filter((item) => item.kind === 'ORDER').map((item) => item.id))
  const requestIds = unique(items.filter((item) => item.kind !== 'ORDER').map((item) => item.id))
  if (orderIds.length === 0 && requestIds.length === 0) return out
  const partyId = reader.session.partyId
  return reader.inTenant(async (client) => {
    const orderLines = orderIds.length > 0 ? await client.salesOrderLine.findMany({ where: { orderId: { in: orderIds }, partyId }, select: { id: true, orderId: true } }) : []
    const fromRequests = orderIds.length > 0 ? await client.portalOrderRequest.findMany({ where: { salesOrderId: { in: orderIds }, partyId }, select: { id: true, salesOrderId: true } }) : []
    const shipments = orderIds.length > 0 ? await client.shipment.findMany({ where: { salesOrderId: { in: orderIds }, partyId }, select: { id: true, salesOrderId: true } }) : []
    // The sheet row each record belongs to.
    const rowOf = new Map<string, string>([...orderIds.map((id) => [id, id] as const), ...requestIds.map((id) => [id, id] as const)])
    for (const line of orderLines) rowOf.set(line.id, line.orderId)
    for (const request of fromRequests) if (request.salesOrderId) rowOf.set(request.id, request.salesOrderId)
    for (const shipment of shipments) if (shipment.salesOrderId) rowOf.set(shipment.id, shipment.salesOrderId)
    const allRequests = unique([...requestIds, ...fromRequests.map((request) => request.id)])
    const requestLines = allRequests.length > 0 ? await client.portalOrderRequestLine.findMany({ where: { requestId: { in: allRequests }, partyId }, select: { id: true, requestId: true } }) : []
    for (const line of requestLines) {
      const row = rowOf.get(line.requestId)
      if (row) rowOf.set(line.id, row)
    }
    const which = [
      ...(orderIds.length > 0 ? [{ recordType: 'SalesOrder', recordId: { in: orderIds } }] : []),
      ...(orderLines.length > 0 ? [{ recordType: 'SalesOrderLine', recordId: { in: orderLines.map((line) => line.id) } }] : []),
      ...(allRequests.length > 0 ? [{ recordType: 'PortalOrderRequest', recordId: { in: allRequests } }] : []),
      ...(requestLines.length > 0 ? [{ recordType: 'PortalOrderRequestLine', recordId: { in: requestLines.map((line) => line.id) } }] : []),
      ...(shipments.length > 0 ? [{ recordType: 'Shipment', recordId: { in: shipments.map((shipment) => shipment.id) } }] : []),
    ]
    const found = await client.auditLog.findMany({
      where: { OR: which, action: { in: [...CUSTOMER_ALLOWED_ACTIONS] } },
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: NEWS_MAX,
      select: { id: true, at: true, audience: true, actorId: true, action: true, recordType: true, recordId: true, before: true, after: true, reason: true, siteId: true },
    })
    if (found.length === 0) return out
    const priced = reader.seesPrices ? new Set<string>() : await rowsNamingPriced(client, found) // the news follow the price right, as the history
    const rows = found.filter((row) => !priced.has(row.id)).map((row): AuditRead => ({ id: row.id, at: toUtcIso(row.at), audience: row.audience as LogAudience, actorId: row.actorId, action: row.action, recordType: row.recordType, recordId: row.recordId, before: row.before, after: row.after, reason: row.reason, siteId: row.siteId }))
    // The portal's names: its own people and the parties of the actors; never a worker's name (peopleOf reads none for the portal).
    const people = await peopleOf(client, rows, 'portal')
    const byRow = new Map<string, AuditRead[]>()
    for (const row of rows) {
      const sheetRow = rowOf.get(row.recordId)
      if (!sheetRow) continue
      byRow.set(sheetRow, [...(byRow.get(sheetRow) ?? []), row])
    }
    for (const [sheetRow, group] of byRow) {
      const shown = buildOrderLog(group, { door: 'portal', gate: { workerNamesOpen: false, viewerPartyId: partyId }, ...people, visibleFileIds: new Set<string>() })
      const first = shown[0]
      if (first) out.set(sheetRow, { action: first.action, at: first.at })
    }
    return out
  })
}

import { STANDING_PRINT } from '../../production/print-start/store'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { linePieces } from '@nexus/factory-domain/sales/portal-ordering/rules'
import type { StyleUsedView } from '@nexus/factory-domain/product/styles/contracts'
import { orderLifeOf } from '@nexus/factory-domain/sales/order-life'
import type { CommandTx } from '../../../core/command'
import { readPeople } from '../../sales/portal-ordering/store'
import { DRAFT_REQUEST, LISTED_REQUEST } from '../../sales/portal-orders/listed'
import { refFor, typedFor } from '../../brand-privacy/mask'
import { orderSubjects } from '../../sales/portal-orders/store'

/**
 * owr-s5-f5a (PRODUCTS row 7; design prototype prod.js:34 `prodOrders`, :52 the list's Orders, :80 Overview › Where it is used, :85 the
 * answer) — the ONE rule of the orders a product is used in: EVERY order with a goods line of the style but a cancelled or withdrawn one —
 *
 *   orders     a sales order of any status but CANCELLED (delivered and closed orders count);
 *   requests   a Draft or Sent order (PortalOrderRequest DRAFT / SENT) with a line still in it (`removedAt` null) naming the style —
 *              P counts drafts (prod.js:34 leaves out only 'gone'; the office reads them on its Drafts chip); an ACCEPTED one is its
 *              order (counted once, through it); REFUSED and WITHDRAWN are gone.
 *
 * The walls are the caller's (./order-reach usedReach: orders.view over the record's company and customer, or orders.view.own and on
 * it). The portal's own count (sales/portal-ordering/catalogue-pictures ordersWith) is the same rule for a customer's own orders.
 * The open orders (./order-reach OPEN_ORDER) stay what Materials › Open orders need and the riders' sheets count.
 */

type Reader = FactoryClient | CommandTx

export interface UsedReach {
  readonly orders: Prisma.SalesOrderWhereInput
  readonly requests: Prisma.PortalOrderRequestWhereInput
}

/** Where it is used shows the newest six (prod.js:80 `os.slice(0, 6)`); `count` counts them all. */
export const USED_SHOWN = 6

export const USED_ORDER: Prisma.SalesOrderWhereInput = { status: { not: 'CANCELLED' } }
export const USED_REQUEST: Prisma.PortalOrderRequestWhereInput = { status: { in: [DRAFT_REQUEST.status, LISTED_REQUEST.status] } }
const GOODS = { kind: { not: 'FEE' }, takenOut: false } as const satisfies Prisma.SalesOrderLineWhereInput
const LIVE = { removedAt: null } as const

const orderLinesWhere = (reach: UsedReach, styles: Prisma.StringFilter | string): Prisma.SalesOrderLineWhereInput => ({ styleId: styles, ...GOODS, order: { is: { AND: [reach.orders, USED_ORDER] } } })
const requestLinesWhere = (reach: UsedReach, styles: Prisma.StringFilter | string): Prisma.PortalOrderRequestLineWhereInput => ({ styleId: styles, ...LIVE, request: { is: { AND: [reach.requests, USED_REQUEST] } } })

/** The products list's Orders (prod.js:52): per style, the orders and the Draft / Sent orders the person reads. */
export async function usedCounts(client: Reader, reach: UsedReach, styleIds: readonly string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (styleIds.length === 0) return out
  const styles = { in: [...styleIds] }
  const orders = await client.salesOrderLine.groupBy({ by: ['styleId', 'orderId'], where: orderLinesWhere(reach, styles) })
  const requests = await client.portalOrderRequestLine.findMany({ where: requestLinesWhere(reach, styles), select: { styleId: true, requestId: true }, distinct: ['styleId', 'requestId'] })
  for (const pair of orders) out.set(pair.styleId, (out.get(pair.styleId) ?? 0) + 1)
  for (const pair of requests) if (pair.styleId !== null) out.set(pair.styleId, (out.get(pair.styleId) ?? 0) + 1)
  return out
}

/**
 * Overview › Where it is used (prod.js:80, :85): how many, and the newest USED_SHOWN by when they were made — each its number (null: a
 * draft has none yet), its subject (an order: S2's ONE rule, the Draft/Sent order it came from, else the customer's reference — the
 * open lines' own rule; a request: its own subject, else its reference), its customer, its pieces of this style and its life word.
 */
export async function usedOrdersOf(client: FactoryClient, actor: Actor, reach: UsedReach, styleId: string): Promise<StyleUsedView> {
  const orderIds = await client.salesOrderLine.groupBy({ by: ['orderId'], where: orderLinesWhere(reach, styleId) })
  const requestIds = await client.portalOrderRequestLine.findMany({ where: requestLinesWhere(reach, styleId), select: { requestId: true }, distinct: ['requestId'] })
  const count = orderIds.length + requestIds.length
  if (count === 0) return { count, orders: [] }

  const orders = await client.salesOrder.findMany({
    where: { id: { in: orderIds.map((row) => row.orderId) } },
    select: { id: true, number: true, status: true, companyId: true, partyId: true, customerRef: true, createdAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: USED_SHOWN,
  })
  const requests = await client.portalOrderRequest.findMany({
    where: { id: { in: requestIds.map((row) => row.requestId) } },
    select: { id: true, number: true, status: true, companyId: true, partyId: true, subject: true, customerRef: true, createdAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: USED_SHOWN,
  })
  const shown = [...orders.map((row) => ({ kind: 'ORDER' as const, row })), ...requests.map((row) => ({ kind: 'REQUEST' as const, row }))]
    .sort((a, b) => b.row.createdAt.getTime() - a.row.createdAt.getTime() || (a.row.id < b.row.id ? 1 : a.row.id > b.row.id ? -1 : 0))
    .slice(0, USED_SHOWN)
  const shownOrders = shown.flatMap((entry) => (entry.kind === 'ORDER' ? [entry.row.id] : []))
  const shownRequests = shown.flatMap((entry) => (entry.kind === 'REQUEST' ? [entry.row.id] : []))

  const subjects = await orderSubjects(client, shownOrders)
  const printed = new Set(
    (shownOrders.length === 0 ? [] : await client.orderPrint.findMany({ where: { salesOrderId: { in: shownOrders }, ...STANDING_PRINT }, select: { salesOrderId: true }, distinct: ['salesOrderId'] })).map((row) => row.salesOrderId),
  )
  const orderLines = shownOrders.length === 0 ? [] : await client.salesOrderLine.findMany({ where: { orderId: { in: shownOrders }, styleId, ...GOODS }, select: { orderId: true, quantity: true, closedShortQuantity: true } })
  const requestLines =
    shownRequests.length === 0
      ? []
      : await client.portalOrderRequestLine.findMany({ where: { requestId: { in: shownRequests }, styleId, ...LIVE }, select: { id: true, requestId: true, kind: true, quantity: true, byPerson: true, sizes: { select: { size: true, quantity: true } } } })
  const people = await readPeople(client, shownRequests)
  const parties = await client.party.findMany({ where: { id: { in: [...new Set(shown.map((entry) => entry.row.partyId))] } }, select: { id: true, legalName: true, tradeName: true } })
  const partyName = new Map(parties.map((party) => [party.id, party.tradeName ?? party.legalName]))

  const piecesOfOrder = (id: string) => orderLines.filter((line) => line.orderId === id).reduce((sum, line) => sum + line.quantity - (line.closedShortQuantity ?? 0), 0)
  const piecesOfRequest = (id: string) =>
    requestLines
      .filter((line) => line.requestId === id)
      .reduce((sum, line) => sum + linePieces({ kind: line.kind, quantity: line.quantity, sizes: line.sizes, byPerson: line.byPerson, people: people.filter((person) => person.lineId === line.id).length }), 0)
  const said = (value: string | null | undefined): string | null => value?.trim() || null

  return {
    count,
    orders: shown.map((entry) =>
      entry.kind === 'ORDER'
        ? {
            kind: 'ORDER' as const,
            id: entry.row.id,
            number: entry.row.number,
            subject: typedFor(actor, entry.row, said(subjects.get(entry.row.id)?.subject)) ?? refFor(actor, entry.row, said(entry.row.customerRef)),
            customer: partyName.get(entry.row.partyId) ?? null,
            pieces: piecesOfOrder(entry.row.id),
            life: orderLifeOf({ order: { status: entry.row.status, printed: printed.has(entry.row.id) ? true : null } }).life,
          }
        : {
            kind: 'REQUEST' as const,
            id: entry.row.id,
            number: entry.row.number,
            subject: typedFor(actor, entry.row, said(entry.row.subject)) ?? refFor(actor, entry.row, said(entry.row.customerRef)),
            customer: partyName.get(entry.row.partyId) ?? null,
            pieces: piecesOfRequest(entry.row.id),
            life: orderLifeOf({ request: { status: entry.row.status } }).life,
          },
    ),
  }
}

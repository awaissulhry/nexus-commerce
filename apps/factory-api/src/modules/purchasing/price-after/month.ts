import type { Prisma } from '@nexus/factory-db'
import { holds } from '@nexus/factory-domain/core/permissions'
import { businessDayRange, type BusinessDate } from '@nexus/factory-domain/core/time'
import { PURCHASING_MANAGE, PURCHASING_SEND } from '@nexus/factory-domain/purchasing/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { companyZone } from '../../../core/zones'
import { officeContextOf, seesCost } from '../store'

/**
 * A month of the books and the prices that come later. Two questions of the page that closes a month; neither writes anything, and neither changes a
 * number: a closed month says how much was priced after its close, and before it is closed the page says what waits for a price.
 */

/** A line of a delivery that came into stock then: by the day of the move, for goods that waited aside are no stock before somebody keeps them. */
export const cameIn = (moved: Prisma.StockMoveWhereInput) => ({ moves: { some: { AND: [{ reason: 'RECEIPT', reversalOfId: null }, moved] } } }) satisfies Prisma.GoodsReceiptLineWhereInput

/** Deliveries of our own goods of this company that were in stock at the end of a day and whose price is not known: no order yet, or an order whose line says none. */
export const withoutPriceWhere = (until: Date): Prisma.GoodsReceiptWhereInput => ({
  status: 'POSTED',
  kind: { not: 'CUSTOMER_SUPPLIED' },
  OR: [
    { purchaseOrderId: null, lines: { some: cameIn({ occurredAt: { lt: until } }) } },
    // Written, and on its way: the seconds of the Undo, or somebody's yes.
    { purchaseOrder: { is: { revision: 1, status: { in: ['DRAFT', 'PENDING_APPROVAL'] } } }, lines: { some: cameIn({ occurredAt: { lt: until } }) } },
    { lines: { some: { ...cameIn({ occurredAt: { lt: until } }), purchaseOrderLine: { is: { unitPrice: 0, noInvoice: null, cancelledAt: null } } } } },
  ],
})

export interface GoodsWithoutPrice {
  readonly deliveries: number
  /** The list of them, for who writes prices (the company's part of the address is the page's own); null: the reader does not. */
  readonly path: string | null
}

/** How many deliveries of a company wait for a price, up to the last day of a month. The caller has asked its own right first: it is a number of the company's books. */
export async function goodsWithoutPrice(caller: CommandCaller, query: { readonly companyId: string; readonly until: BusinessDate }): Promise<GoodsWithoutPrice> {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const deliveries = await caller.withClient(async (db) => {
    const end = businessDayRange(query.until, await companyZone(db, query.companyId)).end
    return db.goodsReceipt.count({ where: { AND: [{ companyId: query.companyId }, withoutPriceWhere(end)] } })
  })
  const writes = seesCost(context) && holds(actor, PURCHASING_MANAGE) && holds(actor, PURCHASING_SEND)
  return { deliveries, path: writes ? `/purchasing/orders?until=${query.until}` : null }
}

export interface PricedAfter {
  /** Deliveries up to that day that got their value after the moment. 0 with an amount: something else got its first value (stock written in by hand). */
  readonly deliveries: number
  /** What that added to the value of the stock at the end of that day: what came in, less what had left again. */
  readonly amountMinor: number
  readonly currency: string
}

/**
 * What the stock at the end of the day `to` (a month's last) is worth more since a moment (the month's lock): the moves up to that day whose value was
 * written after it. All of them, also those of the months before: goods of January that get their price in March make the end of February dearer too.
 * Null: the reader sees no costs.
 */
export async function pricedAfter(caller: CommandCaller, query: { readonly companyId: string; readonly to: BusinessDate; readonly after: Date }): Promise<readonly PricedAfter[] | null> {
  if (!seesCost(officeContextOf(caller))) return null
  return caller.withClient(async (db) => {
    const zone = await companyZone(db, query.companyId)
    const rows = await db.$queryRaw<{ currency: string; amount: bigint; deliveries: bigint }[]>`
      SELECT v.currency, sum(v."valueAmount")::bigint AS amount, count(DISTINCT line."receiptId")::bigint AS deliveries
        FROM "StockValuation" v
        JOIN "StockMove" m ON m."tenantId" = v."tenantId" AND m.id = v."moveId"
        LEFT JOIN "GoodsReceiptLine" line ON line."tenantId" = m."tenantId" AND line.id = m."receiptLineId"
       WHERE v."companyId" = ${query.companyId}::uuid AND v."createdAt" > ${query.after}
         AND m."occurredAt" < ${businessDayRange(query.to, zone).end}
       GROUP BY v.currency
       ORDER BY v.currency`
    return rows.map((row) => ({ deliveries: Number(row.deliveries), amountMinor: Number(row.amount), currency: row.currency }))
  })
}

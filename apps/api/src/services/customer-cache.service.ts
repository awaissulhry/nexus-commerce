import { randomUUID } from 'node:crypto'
import { workspaceKey } from '@nexus/database/workspace-context'
/**
 * O.21a — Customer aggregate-cache + auto-link service.
 *
 * Two responsibilities:
 *
 *   1. ensureCustomerForOrder(orderId) — every new order ingested
 *      after the O.20 migration needs a Customer row + FK link, but
 *      the ingestion services (amazon-orders, ebay-orders, Shopify
 *      webhooks) don't know about Customer. This helper:
 *        - resolves the Order.customerEmail (denormalized cache)
 *        - finds-or-creates a Customer with email = lower(email)
 *        - links Order.customerId
 *      Idempotent: safe to call multiple times for the same order.
 *      No-op when customerEmail is empty (legacy/test rows).
 *
 *   2. refreshCustomerCache(customerId) — recompute the aggregate
 *      cache (totalOrders, totalSpentCents, firstOrderAt,
 *      lastOrderAt, channelOrderCounts) by re-aggregating Order
 *      rows. Excludes CANCELLED + REFUNDED orders from LTV totals
 *      (cancelled orders never resulted in revenue; refunded
 *      orders were reversed). Cheap: scoped by customerId index.
 *
 * Both calls are fire-and-forget at the ingestion sites — wrapped
 * in try/catch so a Customer-side failure never aborts the order
 * write itself. The audit-trail-style refresh stays eventually
 * consistent: a missed refresh is recoverable via /api/customers/
 * :id/refresh-cache or the next order touching the same customer.
 */

import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { convertCentsToEur } from './fx-rate.service.js'

/** An order that has not left yet: the only one that takes the tax data of its buyer by itself (customers/tax-data.ts). */
export const NOT_LEFT = ['PENDING', 'AWAITING_PAYMENT', 'PROCESSING', 'ON_HOLD'] as const

export const LTV_EXCLUDE_STATUSES = ['CANCELLED', 'REFUNDED'] as const

/**
 * The id of a NEW customer. The e-mail finds a customer (`workspace_email`), never the id: the O.20 backfill made ids from
 * the e-mail alone, and two businesses with the same buyer would then ask for the same primary key.
 */
const newCustomerId = (): string => `cust_${randomUUID().replace(/-/g, '').slice(0, 24)}`

/**
 * Find-or-create the Customer for an order's customerEmail, then
 * link the FK back onto the Order. Returns the resolved Customer
 * id (or null when the order has no email to anchor on).
 *
 * FU.3: also snapshots the Customer's Italian fiscal data (codice
 * fiscale, partita IVA, fiscalKind, PEC, codice destinatario) onto
 * the Order — but only when Order.codiceFiscale et al are still
 * NULL (operator hasn't manually adjusted yet), it has no invoice
 * and has not left. A private sale of last month stays one: a VAT
 * number on it would take it out of the takings of its day, and an
 * invoice that is made already keeps what it says. (2026-12-27: any
 * order without a buyer took it, also the old ones that the nightly
 * catch-up links; that one passes `taxData: false`.)
 */
export async function ensureCustomerForOrder(orderId: string, { taxData = true }: { taxData?: boolean } = {}): Promise<string | null> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      customerEmail: true,
      customerName: true,
      customerId: true,
      codiceFiscale: true,
      partitaIva: true,
      fiscalKind: true,
      pecEmail: true,
      codiceDestinatario: true,
      status: true,
      fiscalInvoice: { select: { id: true } },
    },
  })
  if (!order) return null
  if (!order.customerEmail || order.customerEmail.trim() === '') return null

  const email = order.customerEmail.toLowerCase()

  // Find-or-create via upsert. createOnly fields stay sticky on
  // re-link of an existing row (e.g. operator-edited name wins
  // over the channel-supplied value).
  const customer = await prisma.customer.upsert({
    where: { workspace_email: workspaceKey({ email: email }) },
    create: {
      id: newCustomerId(),
      email,
      name: order.customerName || null,
    },
    update: {},
    select: {
      id: true,
      codiceFiscale: true,
      partitaIva: true,
      fiscalKind: true,
      pecEmail: true,
      codiceDestinatario: true,
    },
  })

  // FU.3 — snapshot fiscal fields onto Order when not yet set.
  // We only snapshot a field if it's currently NULL on the Order
  // AND non-NULL on the Customer; that way historical orders
  // stay frozen and operators can override per-order if needed.
  const takesTaxData = taxData && !order.fiscalInvoice && (NOT_LEFT as readonly string[]).includes(order.status)
  const fiscalSnapshot: Record<string, string | null> = {}
  for (const field of ['codiceFiscale', 'partitaIva', 'fiscalKind', 'pecEmail', 'codiceDestinatario'] as const) {
    if (takesTaxData && !order[field] && customer[field]) fiscalSnapshot[field] = customer[field]
  }

  const orderUpdate: Record<string, any> = {}
  if (!order.customerId) orderUpdate.customerId = customer.id
  Object.assign(orderUpdate, fiscalSnapshot)

  if (Object.keys(orderUpdate).length > 0) {
    await prisma.order.update({
      where: { id: orderId },
      data: orderUpdate,
    })
  }

  return customer.id
}

/**
 * Recompute Customer.{totalOrders, totalSpentCents, firstOrderAt,
 * lastOrderAt, channelOrderCounts} from the live Order set.
 *
 * Order timestamps: prefer Order.purchaseDate (channel-supplied),
 * fall back to Order.createdAt (row-insert time). Mirrors the
 * pattern in the O.20 backfill so re-running this on a backfilled
 * customer reproduces the same numbers (modulo new orders).
 */
export async function refreshCustomerCache(customerId: string): Promise<void> {
  try {
    const orders = await prisma.order.findMany({
      // The parcel of a swap is no order of its own: a buyer who changed a size bought once.
      where: { customerId, replacesReturnId: null },
      select: {
        channel: true,
        status: true,
        totalPrice: true,
        currencyCode: true,
        purchaseDate: true,
        createdAt: true,
      },
    })

    let totalOrders = 0
    let totalSpentCents = BigInt(0)
    let firstOrderAt: Date | null = null
    let lastOrderAt: Date | null = null
    const channelOrderCounts: Record<string, number> = {}

    for (const o of orders) {
      const at = o.purchaseDate ?? o.createdAt
      if (!firstOrderAt || at < firstOrderAt) firstOrderAt = at
      if (!lastOrderAt || at > lastOrderAt) lastOrderAt = at

      // totalOrders + LTV exclude cancelled/refunded — those never
      // produced revenue or stayed in the customer's history. They
      // still count toward firstOrderAt / lastOrderAt because the
      // operator wants to see "this customer last interacted X days
      // ago" even if the interaction was a cancel.
      if (LTV_EXCLUDE_STATUSES.includes(o.status as any)) continue
      totalOrders++
      // AU.10 — normalize to EUR before summing. Otherwise GBP £100 +
      // EUR €100 produces 20000 cents (meaningless). Use the order's
      // purchase date for asOf so historical orders use the historical
      // rate, not today's.
      const cents = Math.round(Number(o.totalPrice) * 100)
      const eurCents = await convertCentsToEur(
        prisma,
        o.currencyCode ?? 'EUR',
        cents,
        o.purchaseDate ?? o.createdAt,
      )
      totalSpentCents += BigInt(eurCents)
      channelOrderCounts[o.channel] = (channelOrderCounts[o.channel] ?? 0) + 1
    }

    await prisma.customer.update({
      where: { id: customerId },
      data: {
        totalOrders,
        totalSpentCents,
        firstOrderAt,
        lastOrderAt,
        channelOrderCounts:
          Object.keys(channelOrderCounts).length > 0
            ? (channelOrderCounts as object)
            : null,
      },
    })
  } catch (err) {
    logger.warn('refreshCustomerCache failed', {
      customerId,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}

/**
 * Convenience wrapper: ensure the FK exists, refresh the cache,
 * AND compute the risk score (O.22) in one call. Used by ingestion
 * paths that just upserted an Order and want all customer-side
 * side effects in one call.
 *
 * Risk scoring runs after FK + cache refresh because applyOrderRisk
 * Score reads Customer aggregates (totalOrders, etc.) for its
 * "first order" / "anomalous LTV" signals.
 */
export async function linkAndRefreshCustomerForOrder(orderId: string): Promise<void> {
  const customerId = await ensureCustomerForOrder(orderId)
  if (customerId) await refreshCustomerCache(customerId)
  // A blocked buyer's order must not leave (customers/buyer-decision.ts). Before the score: it does not wait for that.
  await (await import('./customers/buyer-decision.js')).stopOrderOfBlockedBuyer(orderId)
  // O.22: per-order risk score + customer rollup. Imported lazily
  // because some consumers of this service may not have the risk
  // engine wired yet (e.g. tests that stub Customer only).
  try {
    const { applyOrderRiskScore } = await import('./order-risk.service.js')
    await applyOrderRiskScore(orderId)
  } catch (err) {
    logger.warn('linkAndRefreshCustomerForOrder: risk scoring failed', {
      orderId,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}

/** How many orders one catch-up links at most; the nightly job takes the next ones the night after. */
export const CUSTOMER_CATCH_UP_LIMIT = 2_000

/**
 * Links orders that have a buyer's e-mail but no customer, newest first, and counts each touched customer once.
 *
 * Until 2026-12-24 `ensureCustomerForOrder` failed in production on every order (`require` in an ES module) and the
 * importers only log a failure here, so the orders since then have no customer. No risk score: these orders were shipped
 * long ago, and scoring them would fill the "check this buyer" list with old sales.
 */
export async function linkOrdersWithoutCustomer(limit = CUSTOMER_CATCH_UP_LIMIT): Promise<{ linked: number; failed: number }> {
  const orders = await prisma.order.findMany({
    where: { customerId: null, customerEmail: { not: '' }, deletedAt: null },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: { id: true },
  })
  const customers = new Set<string>()
  let linked = 0
  let failed = 0
  for (const { id } of orders) {
    try {
      const customerId = await ensureCustomerForOrder(id, { taxData: false })
      if (!customerId) continue
      customers.add(customerId)
      linked += 1
    } catch (err) {
      failed += 1
      logger.warn('linkOrdersWithoutCustomer: one order failed', { orderId: id, error: err instanceof Error ? err.message : String(err) })
    }
  }
  for (const customerId of customers) await refreshCustomerCache(customerId)
  return { linked, failed }
}

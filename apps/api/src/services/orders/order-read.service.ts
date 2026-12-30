/**
 * MCP full control 07 O4 — the order reads, moved out of routes/orders.routes.ts so the Orders page and Claude's
 * order tools read one way. The code is the routes' own, moved unchanged: the routes answer byte for byte as before
 * (routes/orders-read-parity.vitest.test.ts, snapshots written by the route code before the move).
 *
 *   (the list's filters, sort and paging: order-scope.ts, one reading for the page, its numbers, its export and Claude)
 *   listOrders(q)       one page of the list, as GET /api/orders answers it
 *   orderDetail(id)     GET /api/orders/:id (null = not found)
 *   orderTimeline(id)   GET /api/orders/:id/timeline (null = not found)
 *   orderFinancials(id) GET /api/orders/:id/financials
 *
 * Every read runs in the caller's business (row-level security); an order of another business is not found.
 */

import { QUEUE_STATUS_WORDS, queueStatusOf, reasonOf } from '../reviews/review-queue-words.js'
import { orderFeedback } from '../reviews/review-order-feedback.js'
import prisma from '../../db.js'
import { shipToOf } from './ship-to.js'
import { variationBag } from '../pim/shared-variation-values.js'
import { variantLabel } from '../supply/inbound-line-product.js'
import { fulfilmentTag, MCF_NOT_SHIPPING_STATUSES } from '../fulfillment/amazon-fulfilled-order.js'
import { OUTBOUND_STAGE_SELECT, outboundStage, queueStateOf } from './order-outbound-stage.js'
import { loadShipReadiness } from '../fulfillment/ship-readiness.js'
import { pendingOrdersWhere } from '../fulfillment/shipment-read.service.js'
import { businessPlace } from '../numbers/period.js'
import { OPEN_RETURN, orderListScope, PAID_BACK_WHERE } from './order-scope.js'
import { linePrices, paidOf } from './line-money.js'
import { withVariant } from './piece-names.js'
import { REAL_RETURN } from '../returns/rest-of-refund.js'

/** One page of the order list, exactly as GET /api/orders answers it. */
export async function listOrders(q: any) {
  const listNow = new Date()
  const { where, orderBy, page, pageSize } = orderListScope(q, (await businessPlace()).timeZone, listNow)

  const [total, rawOrders] = await Promise.all([
    prisma.order.count({ where }),
    prisma.order.findMany({
      where,
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        // OX.4 — row needs first item's product name + ASIN +
        // thumbnail. Include enough product fields to render the
        // Amazon-style product cell without an N+1.
        items: {
          // A set order: without one a line moves to the end after an edit, so "the first item" changes.
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            sku: true,
            quantity: true,
            price: true,
            productId: true,
            product: {
              select: {
                id: true,
                name: true,
                amazonAsin: true,
                categoryAttributes: true,
                variantAttributes: true,
                images: { select: { url: true }, take: 1, orderBy: { sortOrder: 'asc' } },
              },
            },
          },
        },
        tags: { include: { tag: { select: { id: true, name: true, color: true } } } },
        reviewRequests: { select: { id: true, channel: true, status: true, sentAt: true, scheduledFor: true, providerResponseCode: true, nextRetryAt: true, attemptCount: true } },
        _count: { select: { items: true, shipments: true, returns: { where: REAL_RETURN }, financialTransactions: true } },
        // Outbound v2 (O33): the row's fulfilment tag and the Outbound page its "Open in Outbound" goes to.
        ...OUTBOUND_STAGE_SELECT,
      },
    }),
  ])

  // What the rows show beside the order: an open return, money that went back, how often this buyer bought.
  const orderIds = rawOrders.map((o) => o.id)
  const emails = Array.from(new Set(rawOrders.map((o) => o.customerEmail).filter(Boolean)))

  const [activeReturnsByOrder, paidBack, customerOrderCounts] = await Promise.all([
    prisma.return.groupBy({
      by: ['orderId'],
      where: { orderId: { in: orderIds }, status: { in: [...OPEN_RETURN] } },
      _count: true,
    }),
    prisma.order.findMany({ where: { AND: [{ id: { in: orderIds } }, PAID_BACK_WHERE] }, select: { id: true } }),
    emails.length === 0 ? Promise.resolve([] as Array<{ customerEmail: string; _count: number }>) : prisma.order.groupBy({
      by: ['customerEmail'],
      // The parcel of a swap is no order of its own.
      where: { customerEmail: { in: emails }, replacesReturnId: null },
      _count: true,
    }),
  ])
  // Outbound v2 (lead L6): the Ship queue's stock read, once per page and only when an order on it waits on the queue
  // (not held, not snoozed) — the same read the queue's tabs use, so "Ready to ship" / "Waiting for stock" agree with it.
  const stages = new Map(rawOrders.map((o) => [o.id, outboundStage(o, listNow)]))
  const needsReadiness = rawOrders.some((o) => stages.get(o.id) === 'shipQueue' && queueStateOf(o, 'shipQueue', null, listNow) === null)
  let queueReadiness: { readyIds: ReadonlySet<string>; shortIds: ReadonlySet<string>; notPaidIds: ReadonlySet<string> } | null = null
  if (needsReadiness) {
    try {
      const r = await loadShipReadiness(pendingOrdersWhere({}).where, pendingOrdersWhere({}, { shipments: 'onHold' }).where, listNow)
      queueReadiness = { readyIds: new Set(r.readyIds), shortIds: new Set(r.shortIds), notPaidIds: new Set(r.notPaidIds) }
    } catch {
      // A queue too large to read (413 on the queue itself): the row keeps the order's own status word.
      queueReadiness = null
    }
  }

  const activeReturns = new Set(activeReturnsByOrder.map((r) => r.orderId))
  const hasRefundSet = new Set(paidBack.map((r) => r.id))
  const customerOrderCountMap = new Map(customerOrderCounts.map((c: any) => [c.customerEmail, c._count]))

  const orders = rawOrders
    .map((o) => {
      // OX.4 — surface the first item's product on the row so the
      // Amazon-style cell can render thumbnail + name + ASIN +
      // line subtotal without an N+1 fetch.
      const firstItem = o.items[0]
      const prices = linePrices(o)
      const firstProduct = firstItem?.product ?? null
      const isBusinessOrder = !!(o.amazonMetadata as any)?.IsBusinessOrder
      return {
        id: o.id,
        channel: o.channel,
        marketplace: o.marketplace,
        channelOrderId: o.channelOrderId,
        status: o.status,
        fulfillmentMethod: o.fulfillmentMethod,
        // Outbound v2 (O33, lead ruling Q1 "widen the list read"): who ships it (FBA · MCF · FBM · Shopify · Own
        // warehouse) and where it stands in Outbound (order-outbound-stage.ts).
        fulfilment: fulfilmentTag(o, o.mcfShipments.some((m) => !(MCF_NOT_SHIPPING_STATUSES as readonly string[]).includes(m.status))),
        outboundStage: stages.get(o.id) ?? outboundStage(o, listNow),
        // Outbound v2 (lead L6): the Ship queue tab it waits on (ready · waiting · held · snoozed), else null.
        queueState: queueStateOf(o, stages.get(o.id) ?? outboundStage(o, listNow), queueReadiness, listNow),
        totalPrice: Number(o.totalPrice),
        currencyCode: o.currencyCode,
        customerName: o.customerName,
        customerEmail: o.customerEmail,
        shippingAddress: o.shippingAddress,
        purchaseDate: o.purchaseDate,
        paidAt: o.paidAt,
        shippedAt: o.shippedAt,
        deliveredAt: o.deliveredAt,
        cancelledAt: o.cancelledAt,
        // OX.4 — Amazon ship-by + deliver-by promises (already in
        // schema; was missing from the list payload).
        shipByDate: o.shipByDate,
        latestDeliveryDate: o.latestDeliveryDate,
        isPrime: o.isPrime,
        isBusinessOrder,
        createdAt: o.createdAt,
        updatedAt: o.updatedAt,
        itemCount: o._count.items,
        shipmentCount: o._count.shipments,
        returnCount: o._count.returns,
        financialTxCount: o._count.financialTransactions,
        hasActiveReturn: activeReturns.has(o.id),
        hasRefund: hasRefundSet.has(o.id),
        customerOrderCount: customerOrderCountMap.get(o.customerEmail) ?? 1,
        tags: o.tags.map((t: any) => t.tag),
        // Audit C7: the Requests page's own status words, never a raw code ("SCHE", "SUPP").
        reviewRequests: o.reviewRequests.map((rr) => ({ ...rr, statusWords: QUEUE_STATUS_WORDS[queueStatusOf(rr, listNow)] })),
        items: o.items.map((it, i) => ({
          id: it.id,
          sku: it.sku,
          quantity: it.quantity,
          ...prices[i],
          productId: it.productId,
        })),
        firstItem: firstItem
          ? {
              sku: firstItem.sku,
              quantity: firstItem.quantity,
              price: prices[0].price,
              subtotal: prices[0].lineTotal,
              productName: firstProduct?.name ?? null,
              // Outbound v2 — "Black · L", the same words as every Outbound line (inbound-line-product.ts).
              variant: firstProduct ? variantLabel(variationBag(firstProduct)) : null,
              amazonAsin: firstProduct?.amazonAsin ?? null,
              thumbnailUrl: firstProduct?.images?.[0]?.url ?? null,
            }
          : null,
      }
    })

  return {
    orders,
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  }
}

/** The product of a line for the page. Its name is the family's, with colour and size, as the first page of the window says it: a size keeps the name it was made with. */
function pageProduct<T extends { name: string; basePrice: unknown; images: Array<{ url: string }>; variantAttributes: unknown; categoryAttributes: unknown; parent: { name: string } | null }>(full: T) {
  const { parent, variantAttributes, categoryAttributes, ...product } = full
  return { ...product, name: withVariant(parent?.name ?? full.name, variantLabel(variationBag({ variantAttributes, categoryAttributes }))), basePrice: Number(full.basePrice), thumbnailUrl: full.images?.[0]?.url ?? null }
}

/** GET /api/orders/:id — the order with its relations and the buyer's last 10 other orders; null when not found. */
export async function orderDetail(id: string) {
  const now = new Date()
  const order = await prisma.order.findUnique({
    where: { id },
    include: {
      items: {
        // A set order: without one a line moves to the end after an edit (a VAT change swapped the lines on the page).
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        include: {
          // ov2 B8 — the order detail shows the ASIN under the SKU (as the old page did).
          product: { select: { id: true, sku: true, name: true, basePrice: true, amazonAsin: true, images: { select: { url: true }, take: 1 }, variantAttributes: true, categoryAttributes: true, parent: { select: { name: true } } } },
        },
      },
      financialTransactions: { orderBy: { transactionDate: 'desc' } },
      shipments: { include: { items: { orderBy: { id: 'asc' } }, warehouse: { select: { code: true, name: true } } }, orderBy: { createdAt: 'desc' } },
      returns: { include: { items: true }, orderBy: { createdAt: 'desc' } },
      reviewRequests: { include: { rule: { select: { id: true, name: true } } }, orderBy: { createdAt: 'desc' } },
      tags: { include: { tag: true } },
      // OX.14 — surface CE.4 routing audit so operators can see
      // why a particular warehouse was picked for fulfilment.
      routingDecisions: { orderBy: { createdAt: 'desc' } },
      // OX.14 — Italian fiscal block needs the FiscalInvoice link
      // (status + invoice number + SDI status) when one exists.
      fiscalInvoice: true,
    },
  })
  if (!order) return null

  // Outbound v2 (O35): the Outbound page "Open in Outbound" goes to, read apart so the answer's own relations stay as they were.
  const staged = await prisma.order.findUnique({ where: { id }, select: { channel: true, fulfillmentMethod: true, ...OUTBOUND_STAGE_SELECT } })

  // Customer history sidebar — last 10 orders from this email.
  // OX.0: include currencyCode so the widget renders in the order's
  // actual currency (not a hardcoded €) and so PENDING Amazon
  // orders with totalPrice=0 can render as "Awaiting payment"
  // rather than "€0.00".
  const history = await prisma.order.findMany({
    where: { customerEmail: order.customerEmail, id: { not: order.id } },
    select: { id: true, channelOrderId: true, channel: true, totalPrice: true, currencyCode: true, status: true, purchaseDate: true, createdAt: true },
    orderBy: { purchaseDate: 'desc' },
    take: 10,
  })

  const prices = linePrices(order)
  const paid = paidOf(order).lines
  return {
    ...order,
    totalPrice: Number(order.totalPrice),
    items: order.items.map((it, i) => ({
      ...it,
      // `price` is one piece and `lineTotal` the whole line, on every channel (orders/line-money.ts).
      ...prices[i],
      // What the buyer paid for the whole line, after a discount or a code.
      paid: paid[i].paid / 100,
      product: it.product ? pageProduct(it.product) : null,
    })),
    financialTransactions: order.financialTransactions.map((tx) => ({
      ...tx,
      amount: Number(tx.amount),
      amazonFee: Number(tx.amazonFee),
      fbaFee: Number(tx.fbaFee),
      paymentServicesFee: Number(tx.paymentServicesFee),
      ebayFee: Number(tx.ebayFee),
      paypalFee: Number(tx.paypalFee),
      otherFees: Number(tx.otherFees),
      grossRevenue: Number(tx.grossRevenue),
      netRevenue: Number(tx.netRevenue),
    })),
    tags: order.tags.map((t: any) => t.tag),
    // The effective ship-to (the Nexus override, else the channel address in any channel's spelling) for the page.
    shipTo: shipToOf(order),
    customerHistory: history.map((h) => ({ ...h, totalPrice: Number(h.totalPrice) })),
    outboundStage: staged ? outboundStage(staged, now) : 'shipQueue',
    // Audit B10/C7 — the order's review request in the queue's own words (never a raw status, code or setting name).
    reviewRequests: order.reviewRequests.map((rr) => ({
      ...rr,
      statusWords: QUEUE_STATUS_WORDS[queueStatusOf(rr, now)],
      reasonWords: reasonOf({ ...rr, deliveredAt: order.deliveredAt }, now).words,
    })),
    // Live audit A10 — the buyer's feedback as far as Nexus knows it ("Manage Feedback"); never "not left" when unread.
    feedback: await orderFeedback(order),
  }
}

/** GET /api/orders/:id/timeline — the order's events, oldest first; null when not found. */
export async function orderTimeline(id: string) {
  const order = await prisma.order.findUnique({
    where: { id },
    include: {
      shipments: { select: { id: true, status: true, carrierCode: true, trackingNumber: true, shippedAt: true, deliveredAt: true, createdAt: true } },
      returns: { select: { id: true, rmaNumber: true, status: true, receivedAt: true, refundedAt: true, restockedAt: true, createdAt: true } },
      reviewRequests: { select: { id: true, channel: true, status: true, scheduledFor: true, sentAt: true, errorMessage: true } },
    },
  })
  if (!order) return null

  type Event = { at: Date; kind: string; label: string; meta?: any }
  const events: Event[] = []
  if (order.purchaseDate) events.push({ at: order.purchaseDate, kind: 'placed', label: 'Order placed' })
  if (order.paidAt) events.push({ at: order.paidAt, kind: 'paid', label: 'Payment received' })
  if (order.shippedAt) events.push({ at: order.shippedAt, kind: 'shipped', label: 'Shipped' })
  if (order.deliveredAt) events.push({ at: order.deliveredAt, kind: 'delivered', label: 'Delivered' })
  if (order.cancelledAt) events.push({ at: order.cancelledAt, kind: 'cancelled', label: 'Cancelled' })
  for (const s of order.shipments) {
    if (s.shippedAt) events.push({ at: s.shippedAt, kind: 'shipment-shipped', label: `Shipment ${s.trackingNumber ?? ''} shipped`, meta: { shipmentId: s.id, carrier: s.carrierCode } })
    if (s.deliveredAt) events.push({ at: s.deliveredAt, kind: 'shipment-delivered', label: `Shipment ${s.trackingNumber ?? ''} delivered`, meta: { shipmentId: s.id } })
  }
  for (const r of order.returns) {
    if (r.receivedAt) events.push({ at: r.receivedAt, kind: 'return-received', label: `Return ${r.rmaNumber ?? ''} received`, meta: { returnId: r.id } })
    if (r.refundedAt) events.push({ at: r.refundedAt, kind: 'return-refunded', label: `Return ${r.rmaNumber ?? ''} refunded`, meta: { returnId: r.id } })
    if (r.restockedAt) events.push({ at: r.restockedAt, kind: 'return-restocked', label: `Return ${r.rmaNumber ?? ''} restocked`, meta: { returnId: r.id } })
  }
  for (const rr of order.reviewRequests) {
    if (rr.sentAt) events.push({ at: rr.sentAt, kind: 'review-sent', label: `Review request sent on ${rr.channel}`, meta: { reviewRequestId: rr.id, status: rr.status } })
    if (rr.scheduledFor && !rr.sentAt) events.push({ at: rr.scheduledFor, kind: 'review-scheduled', label: `Review request scheduled (${rr.channel})`, meta: { reviewRequestId: rr.id } })
  }
  events.sort((a, b) => a.at.getTime() - b.at.getTime())
  return { events }
}

/** GET /api/orders/:id/financials — gross, fees and net, and every transaction (none for an unknown order). */
export async function orderFinancials(id: string) {
  const txs = await prisma.financialTransaction.findMany({
    where: { orderId: id },
    orderBy: { transactionDate: 'desc' },
  })
  let gross = 0, fees = 0, net = 0
  for (const tx of txs) {
    gross += Number(tx.grossRevenue)
    fees += Number(tx.amazonFee) + Number(tx.fbaFee) + Number(tx.paymentServicesFee) + Number(tx.ebayFee) + Number(tx.paypalFee) + Number(tx.otherFees)
    net += Number(tx.netRevenue)
  }
  return {
    rollup: { gross, fees, net },
    transactions: txs.map((tx) => ({
      ...tx,
      amount: Number(tx.amount),
      amazonFee: Number(tx.amazonFee),
      fbaFee: Number(tx.fbaFee),
      paymentServicesFee: Number(tx.paymentServicesFee),
      ebayFee: Number(tx.ebayFee),
      paypalFee: Number(tx.paypalFee),
      otherFees: Number(tx.otherFees),
      grossRevenue: Number(tx.grossRevenue),
      netRevenue: Number(tx.netRevenue),
    })),
  }
}

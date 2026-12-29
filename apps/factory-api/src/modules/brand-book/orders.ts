import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { BOOK_WORDS, CHANGE_KEYS, deliveryAddressOf, mayDeliverTo, textOrNull } from '@nexus/factory-domain/brand-book/rules'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { assertMay, officeContextOf } from '../sales/orders/access'
import { assertChangeable, assertSeesPrices, bookWrite, customerOf, deliveryWrite, openBook, refusal, type BookReader, type BookTx } from './access'
import { customerAnswer, customerOut } from './customers'
import { deliveryLineOf, deliveryOf, deliveryRecordOf, deliveryRecordsOf, indexOrders, openDeliveriesOf, orderValueOf, type BookOrder, type RecordType } from './views'

/**
 * Which of the brand's orders is for whom (owr-s3-1, steps 2 and 5; plan/S3-book-contract.md § 5, § 8; prototype crm.js ccLink, ccSale,
 * ccShipTo; rec.js ccBody Work):
 *
 *   POST  /portal/brand-book/customers/:id/orders              link one of the brand's OWN orders (a SalesOrder or a Draft or Sent order
 *                                                              of the same party); linked to another customer it MOVES here (its sale
 *                                                              amount goes with it; refused while a payment names it), and its
 *                                                              "Deliver directly" to the other customer ends → { customer, movedFrom }
 *   PATCH /portal/brand-book/customer-orders/:linkId           "You sell it for" (the price grain; minor units, null: none)
 *   POST  /portal/brand-book/customer-orders/:linkId/deliver-to  on: the customer's delivery name, address and main phone are COPIED
 *                                                              onto the order (OrderDeliverTo) — the one thing of the book the factory
 *                                                              reads; off: the copy ends. Only before shipping.
 *   GET   /sales/orders/:orderId/deliver-to                    the OFFICE: the order's open copy (orders.view over the order)
 *
 * A link never names another party's order: the read is the partner's (row-level security), and the database's guard checks it too.
 */

type Client = FactoryClient | Prisma.TransactionClient

/** The records that stand for one order of the brand (the order and the Draft or Sent order it came from), read in the partner scope. */
async function targetOf(reader: BookReader, client: Client, recordType: RecordType, recordId: string): Promise<{ order: BookOrder; records: { recordType: RecordType; recordId: string }[]; currency: string; link: { recordType: RecordType; recordId: string } }> {
  if (!isUuid(recordId)) throw new NotFoundError(reader.say(BOOK_WORDS.orderNotFound))
  let records: { recordType: RecordType; recordId: string }[] = [{ recordType, recordId }]
  if (recordType === 'PortalOrderRequest') {
    const request = await client.portalOrderRequest.findUnique({ where: { id: recordId }, select: { salesOrderId: true } })
    if (!request) throw new NotFoundError(reader.say(BOOK_WORDS.orderNotFound))
    if (request.salesOrderId) records = [{ recordType: 'SalesOrder', recordId: request.salesOrderId }]
  }
  const main = records[0]!
  if (main.recordType === 'SalesOrder') {
    const from = await client.portalOrderRequest.findMany({ where: { salesOrderId: main.recordId }, select: { id: true } })
    records.push(...from.map((row) => ({ recordType: 'PortalOrderRequest' as const, recordId: row.id })))
  }
  const index = await indexOrders(client, [main])
  const order = index.of(main.recordType, main.recordId)
  if (!order) throw new NotFoundError(reader.say(BOOK_WORDS.orderNotFound))
  if (order.gone) throw refusal(reader, 'ORDER_GONE', BOOK_WORDS.orderGone, 409)
  return { order, records, currency: order.currency, link: main }
}

type AuditOf = (entry: { recordType: string; recordId: string; companyId: string; before?: unknown; after?: unknown }) => void

/** Ends the open "Deliver directly" of an order (the switch-off: endedAt once), with its audit row; null: none was open. */
async function endDelivery(book: BookTx, audit: AuditOf | null, order: BookOrder): Promise<string | null> {
  const open = deliveryOf(order, await openDeliveriesOf(book.tx, deliveryRecordsOf(order)))
  if (!open) return null
  const { count } = await book.tx.orderDeliverTo.updateMany({ where: { id: open.id, version: open.version, endedAt: null }, data: { endedAt: book.now, version: open.version + 1 } })
  if (count !== 1) throw new NotFoundError(book.reader.say(BOOK_WORDS.partNotFound))
  audit?.({ recordType: 'OrderDeliverTo', recordId: open.id, companyId: order.companyId, before: { deliverTo: deliveryLineOf(open) }, after: { endedAt: toUtcIso(book.now) } })
  return deliveryLineOf(open)
}

/** The link of a customer of the brand by its id (the partner scope), with its customer; else 404. */
async function linkOf(reader: BookReader, client: Client, linkId: string) {
  const link = isUuid(linkId) ? await client.brandCustomerOrder.findUnique({ where: { id: linkId }, select: { id: true, customerId: true, recordType: true, recordId: true, saleAmount: true, version: true } }) : null
  if (!link) throw new NotFoundError(reader.say(BOOK_WORDS.partNotFound))
  return link
}

// ---- the office -------------------------------------------------------------------------------------------------------------

/**
 * GET /sales/orders/:orderId/deliver-to (office; orders.view over the order): "Deliver directly to …" — the order's open copy, else
 * the copy on the Draft or Sent order it came from. The ONE read of the book's world the factory has (§ 5h): the delivery name,
 * address and phone the brand put on that order; never the customer, its contacts or its money.
 */
export async function officeDeliverTo(request: FastifyRequest, orderId: string) {
  const context = officeContextOf(request)
  return request.withClient(async (client) => {
    const order = isUuid(orderId) ? await client.salesOrder.findUnique({ where: { id: orderId }, select: { id: true, companyId: true, partyId: true } }) : null
    assertMay(context, ORDERS_VIEW, order)
    const open = await openDeliveryOfOrder(client, order.id)
    return {
      deliverTo: open
        ? { name: open.name, lines: open.lines, postcode: open.postcode, city: open.city, country: open.country, phone: open.phone, line: deliveryLineOf(open), recordType: open.recordType as RecordType, since: toUtcIso(open.createdAt) }
        : null,
    }
  })
}

const DELIVERY = { id: true, recordType: true, name: true, lines: true, postcode: true, city: true, country: true, phone: true, createdAt: true } as const satisfies Prisma.OrderDeliverToSelect
type DeliveryRow = Prisma.OrderDeliverToGetPayload<{ select: typeof DELIVERY }>

/**
 * The open "Deliver directly" of a sales order in any scope that reads OrderDeliverTo and PortalOrderRequest (the office, the
 * partner): the order's own row, else the newest open row of a Draft or Sent order it came from. Shipping reads it (a new shipment
 * goes to this address: modules/shipping/shipments createShipment).
 */
export async function openDeliveryOfOrder(client: Client, salesOrderId: string) {
  const select = DELIVERY
  const own = await client.orderDeliverTo.findFirst({ where: { recordType: 'SalesOrder', recordId: salesOrderId, endedAt: null }, select })
  if (own) return own
  const from = await client.portalOrderRequest.findMany({ where: { salesOrderId }, select: { id: true } })
  if (from.length === 0) return null
  return client.orderDeliverTo.findFirst({ where: { recordType: 'PortalOrderRequest', recordId: { in: from.map((row) => row.id) }, endedAt: null }, select, orderBy: { createdAt: 'desc' } })
}

/** The same of many orders at once, by order; one that goes to nobody of its own is left out. */
export async function openDeliveriesOfOrders(client: Client, salesOrderIds: readonly string[]): Promise<Map<string, DeliveryRow>> {
  const ids = [...new Set(salesOrderIds)]
  if (ids.length === 0) return new Map()
  const to = new Map((await client.orderDeliverTo.findMany({ where: { recordType: 'SalesOrder', recordId: { in: ids }, endedAt: null }, select: { recordId: true, ...DELIVERY } })).map(({ recordId, ...row }): [string, DeliveryRow] => [recordId, row]))
  const requests = await client.portalOrderRequest.findMany({ where: { salesOrderId: { in: ids.filter((id) => !to.has(id)) } }, select: { id: true, salesOrderId: true } })
  const from = new Map(requests.map((request) => [request.id, request.salesOrderId!]))
  // The newest first: it wins, as openDeliveryOfOrder says.
  const drafts = from.size === 0 ? [] : await client.orderDeliverTo.findMany({ where: { recordType: 'PortalOrderRequest', recordId: { in: [...from.keys()] }, endedAt: null }, select: { recordId: true, ...DELIVERY }, orderBy: { createdAt: 'desc' } })
  for (const { recordId, ...row } of drafts) if (!to.has(from.get(recordId)!)) to.set(from.get(recordId)!, row)
  return to
}

// ---- writes -----------------------------------------------------------------------------------------------------------------

/** POST /portal/brand-book/customers/:id/orders (crm.js ccLink: an order belongs to ONE customer; pick again = it moves). */
export async function linkOrder(app: FastifyInstance, request: FastifyRequest, customerId: string, body: { readonly recordType: RecordType; readonly recordId: string }, idempotencyKey: string | undefined) {
  const reader = await openBook(app, request)
  // Read first (the partner scope): a move that ends a "Deliver directly" changes what the office reads, so it is a command.
  const plan = await reader.scoped(async (client) => {
    const customer = await customerOf(reader, client, customerId)
    assertChangeable(reader, customer)
    const target = await targetOf(reader, client, body.recordType, body.recordId)
    const existing = await client.brandCustomerOrder.findFirst({ where: { OR: target.records }, select: { id: true, customerId: true, version: true } })
    const was = existing && existing.customerId !== customer.id ? await customerOf(reader, client, existing.customerId) : null
    const open = was ? deliveryOf(target.order, await openDeliveriesOf(client, deliveryRecordsOf(target.order))) : null
    return { customer, target, existing, was, endsDelivery: open !== null }
  })
  const { customer, target, existing, was } = plan
  if (existing?.customerId === customer.id) return reader.scoped(async (client) => ({ customer: await customerOut(reader, client, customer.id), movedFrom: null }))

  const write = async (book: BookTx, audit: AuditOf | null) => {
    if (existing && was) {
      if ((await book.tx.brandCustomerPayment.count({ where: { customerOrderId: existing.id } })) > 0) throw refusal(reader, 'ORDER_PAID', BOOK_WORDS.orderPaid, 409)
      await book.bump('BrandCustomerOrder', existing.id, existing.version, { customerId: customer.id })
      const ended = await endDelivery(book, audit, target.order)
      await book.change({ customerId: was.id, what: CHANGE_KEYS.orderMovedAway, before: orderValueOf(target.order), after: customer.name })
      if (ended) await book.change({ customerId: was.id, what: CHANGE_KEYS.deliverOff, before: ended, after: null })
    } else {
      await book.tx.brandCustomerOrder.create({
        data: { id: newId(), partyId: reader.partyId, customerId: customer.id, recordType: target.link.recordType, recordId: target.link.recordId, currency: target.currency, createdById: reader.userId },
        select: { id: true },
      })
    }
    await book.change({ customerId: customer.id, what: CHANGE_KEYS.orderLinked, before: null, after: orderValueOf(target.order) })
    return { customer: await customerOut(reader, book.tx, customer.id), movedFrom: was ? { id: was.id, name: was.name } : null }
  }
  if (plan.endsDelivery) return deliveryWrite(reader, { customerId, ...body }, idempotencyKey, (book, tools) => write(book, (entry) => tools.audit(entry)))
  return bookWrite(reader, (book) => write(book, null))
}

/** PATCH /portal/brand-book/customer-orders/:linkId: "You sell it for" (crm.js ccSale; the price grain). */
export async function setSaleAmount(app: FastifyInstance, request: FastifyRequest, linkId: string, body: { readonly version: number; readonly saleAmount?: number | null | undefined }) {
  const reader = await openBook(app, request)
  assertSeesPrices(reader)
  if (body.saleAmount === undefined) throw refusal(reader, 'AMOUNT_TOO_BIG', BOOK_WORDS.amountRange)
  return bookWrite(reader, async (book) => {
    const link = await linkOf(reader, book.tx, linkId)
    const customer = await customerOf(reader, book.tx, link.customerId)
    assertChangeable(reader, customer)
    const amount = body.saleAmount ?? null
    if (amount === link.saleAmount) return customerAnswer(reader, book.tx, customer.id)
    await book.bump('BrandCustomerOrder', link.id, body.version, { saleAmount: amount })
    // "You sell it for": the values are minor units (a money line: only the brand's people who see prices read it).
    await book.change({ customerId: customer.id, what: CHANGE_KEYS.saleAmount, before: link.saleAmount, after: amount, money: true })
    return customerAnswer(reader, book.tx, customer.id)
  })
}

/** The copy "Deliver directly" puts on an order: the customer's name, its delivery address, its main contact's phone. */
interface DeliveryCopy {
  readonly name: string
  readonly lines: string
  readonly postcode: string | null
  readonly city: string
  readonly country: string | null
  readonly phone: string | null
}

const sameCopy = (open: { brandCustomerId: string | null } & DeliveryCopy, customerId: string, copy: DeliveryCopy): boolean =>
  open.brandCustomerId === customerId && open.name === copy.name && open.lines === copy.lines && open.postcode === copy.postcode && open.city === copy.city && open.country === copy.country && open.phone === copy.phone

/**
 * POST /portal/brand-book/customer-orders/:linkId/deliver-to {on} (crm.js ccShipTo; walk 32): on — the customer's delivery address (a
 * street and a city at least: ADDRESS_NEEDED), name and main phone are COPIED onto the order (on the SalesOrder once there is one,
 * else on the Draft or Sent order); off — the copy ends. Only while the order is before shipping (SHIPPED; the database's guard too).
 * Nothing to change (already on with the same copy, or already off): no write, the customer as it is.
 */
export async function deliverDirectly(app: FastifyInstance, request: FastifyRequest, linkId: string, body: { readonly on: boolean }, idempotencyKey: string | undefined) {
  const reader = await openBook(app, request)
  const plan = await reader.scoped(async (client) => {
    const link = await linkOf(reader, client, linkId)
    const customer = await customerOf(reader, client, link.customerId)
    assertChangeable(reader, customer)
    const order = (await indexOrders(client, [link])).of(link.recordType as RecordType, link.recordId)
    if (!order) throw new NotFoundError(reader.say(BOOK_WORDS.orderNotFound))
    if (!order.beforeShipping) throw refusal(reader, 'SHIPPED', BOOK_WORDS.deliveryShipping, 409)
    const open = deliveryOf(order, await openDeliveriesOf(client, deliveryRecordsOf(order)))
    if (!body.on) return { customer, order, open, copy: null }
    const addresses = await client.brandCustomerAddress.findMany({ where: { customerId: customer.id }, select: { id: true, lines: true, postcode: true, city: true, country: true, isDelivery: true, seq: true } })
    const address = deliveryAddressOf(addresses)
    if (!address || !mayDeliverTo(address)) throw refusal(reader, 'ADDRESS_NEEDED', BOOK_WORDS.deliveryNeeded)
    const main = await client.brandCustomerContact.findFirst({ where: { customerId: customer.id }, select: { phone: true }, orderBy: [{ seq: 'asc' }, { createdAt: 'asc' }] })
    const copy: DeliveryCopy = { name: customer.name, lines: textOrNull(address.lines)!, postcode: textOrNull(address.postcode), city: textOrNull(address.city)!, country: textOrNull(address.country), phone: textOrNull(main?.phone) }
    return { customer, order, open, copy }
  })
  const { customer, order, open, copy } = plan
  if ((!copy && !open) || (copy && open && sameCopy(open, customer.id, copy))) return reader.scoped((client) => customerAnswer(reader, client, customer.id))
  return deliveryWrite(reader, { linkId, on: body.on }, idempotencyKey, async (book, tools) => {
    const audit: AuditOf = (entry) => tools.audit(entry)
    const ended = open ? await endDelivery(book, audit, order) : null
    if (!copy) {
      await book.change({ customerId: customer.id, what: CHANGE_KEYS.deliverOff, before: ended, after: null })
      return customerAnswer(reader, book.tx, customer.id)
    }
    const id = newId()
    const at = deliveryRecordOf(order)
    await book.tx.orderDeliverTo.create({ data: { id, partyId: reader.partyId, recordType: at.recordType, recordId: at.recordId, brandCustomerId: customer.id, ...copy, createdById: reader.userId }, select: { id: true } })
    // The office's row: only the copy it reads to ship (never the book's customer id).
    tools.audit({ recordType: 'OrderDeliverTo', recordId: id, companyId: order.companyId, after: { name: copy.name, line: deliveryLineOf(copy), phone: copy.phone } })
    await book.change({ customerId: customer.id, what: CHANGE_KEYS.deliverOn, before: orderValueOf(order), after: deliveryLineOf(copy) })
    return customerAnswer(reader, book.tx, customer.id)
  })
}

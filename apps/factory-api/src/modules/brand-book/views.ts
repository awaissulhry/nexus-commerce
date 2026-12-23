import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { addressLineOf, BOOK_CUSTOMERS_MAX, moneyOf, type BookMoney, type BrandCustomerKind, type BrandPaymentMethod } from '@nexus/factory-domain/brand-book/rules'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { customerNumberOf, type CustomerNumber } from '@nexus/factory-domain/sales/customer-numbers'
import { orderLifeOf, type LifeNote, type OrderLife } from '@nexus/factory-domain/sales/order-life'
import type { SalesOrderStatus } from '@nexus/factory-domain/sales/orders/orders'
import type { RequestStatus } from '@nexus/factory-domain/sales/portal-ordering/rules'
import type { HandStep } from '@nexus/factory-domain/sales/orders/step-set' // N16
import { handStepOf, standingStepsOf } from '../sales/orders/step-read' // N16: the step shown (the ONE read)
import { saidPromise } from '../sales/portal-orders/store'
import type { BookReader } from './access'

/**
 * The reads of the brand's book (owr-s3-1), all in the partner scope (the party's rows only; another brand's are as unknown as a
 * wrong id). Two shapes: the whole book of the brand (the two grids: Your customers, Payments) and one customer (its page). The
 * orders a customer is linked to are the brand's own SalesOrders and Draft or Sent orders (PortalOrderRequest), read with the
 * partner's columns only (never a hidden column: no office person, no cost). Amounts are minor units; the contracts mark them
 * `money.price`, and the handlers leave them out for a person without the price grain.
 */

type Client = FactoryClient | Prisma.TransactionClient

/** A SalesOrder is still before shipping (it may take or drop "Deliver directly"; the database's guard). */
export const ORDER_BEFORE_SHIPPING: ReadonlySet<string> = new Set(['PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY'])
/** A Draft or Sent order may take or drop "Deliver directly" (the database's guard). */
export const REQUEST_BEFORE_SHIPPING: ReadonlySet<string> = new Set(['DRAFT', 'SENT'])
/** An order that is gone: never linked, never offered ("Link an order…"). */
export const ORDER_GONE: ReadonlySet<string> = new Set(['CANCELLED'])
export const REQUEST_GONE: ReadonlySet<string> = new Set(['WITHDRAWN', 'REFUSED'])

export type RecordType = 'SalesOrder' | 'PortalOrderRequest'

const ORDER_COLUMNS = { id: true, companyId: true, customerSeq: true, customerRef: true, status: true, promiseDate: true, currency: true } as const satisfies Prisma.SalesOrderSelect
const REQUEST_COLUMNS = { id: true, companyId: true, status: true, subject: true, customerRef: true, salesOrderId: true, requestedDate: true, currency: true } as const satisfies Prisma.PortalOrderRequestSelect
type OrderRow = Prisma.SalesOrderGetPayload<{ select: typeof ORDER_COLUMNS }>
type RequestRow = Prisma.PortalOrderRequestGetPayload<{ select: typeof REQUEST_COLUMNS }>

const day = (value: Date | null): string | null => (value ? value.toISOString().slice(0, 10) : null)

/** One of the brand's orders as the book shows it ("Your order 12 · subject · status"). */
export interface BookOrder {
  /** ORDER: a SalesOrder (also when the link names the Draft or Sent order it came from); REQUEST: a Draft or Sent order. */
  readonly kind: 'ORDER' | 'REQUEST'
  readonly salesOrderId: string | null
  readonly requestId: string | null
  readonly yourNumber: CustomerNumber | null
  readonly customerRef: string | null
  readonly subject: string | null
  /** SalesOrder status (CONFIRMED … DELIVERED) or the request's (DRAFT, SENT …): the web's life words. */
  readonly status: string
  /** N16: the step the office shows this customer by hand (the order page's own rule); null: the facts. Never who, why or "by hand". */
  readonly handStep: HandStep | null
  readonly promiseDate: string | null
  readonly currency: string
  readonly companyId: string
  /** "Deliver directly" may still be switched on or off (before shipping). */
  readonly beforeShipping: boolean
  readonly gone: boolean
}

/** The order of a record (a request that became an order reads as the order). Null: not the brand's (or gone from view). */
export interface OrderIndex {
  readonly of: (recordType: RecordType, recordId: string) => BookOrder | null
}

/** Reads the brand's orders and requests named by records (one query each), and the requests the orders came from (subject). */
export async function indexOrders(client: Client, records: readonly { readonly recordType: string; readonly recordId: string }[]): Promise<OrderIndex> {
  const requestIds = [...new Set(records.filter((r) => r.recordType === 'PortalOrderRequest').map((r) => r.recordId))]
  const requests = requestIds.length ? await client.portalOrderRequest.findMany({ where: { id: { in: requestIds } }, select: REQUEST_COLUMNS }) : []
  const orderIds = [...new Set([...records.filter((r) => r.recordType === 'SalesOrder').map((r) => r.recordId), ...requests.flatMap((r) => (r.salesOrderId ? [r.salesOrderId] : []))])]
  const orders = orderIds.length ? await client.salesOrder.findMany({ where: { id: { in: orderIds } }, select: ORDER_COLUMNS }) : []
  // N16: only the steps the office shows the customer (D1), so the book says the same step as the order's page.
  const standing = await standingStepsOf(client, orderIds, { customer: true })
  // The subject of an order is the one of the Draft or Sent order it was confirmed from.
  const fromRequests = orderIds.length ? await client.portalOrderRequest.findMany({ where: { salesOrderId: { in: orderIds } }, select: { salesOrderId: true, subject: true } }) : []
  const subjectOf = new Map(fromRequests.flatMap((r) => (r.salesOrderId && r.subject ? [[r.salesOrderId, r.subject] as const] : [])))
  const orderById = new Map(orders.map((o) => [o.id, o]))
  const requestById = new Map(requests.map((r) => [r.id, r]))
  const ofOrder = (order: OrderRow, requestId: string | null): BookOrder => ({
    kind: 'ORDER',
    salesOrderId: order.id,
    requestId,
    yourNumber: customerNumberOf('ORDER', order.customerSeq),
    customerRef: order.customerRef,
    subject: subjectOf.get(order.id) ?? null,
    status: order.status,
    handStep: handStepOf(order.status as SalesOrderStatus, standing.get(order.id)),
    promiseDate: saidPromise(order.status, order.promiseDate),
    currency: order.currency,
    companyId: order.companyId,
    beforeShipping: ORDER_BEFORE_SHIPPING.has(order.status),
    gone: ORDER_GONE.has(order.status),
  })
  const ofRequest = (request: RequestRow): BookOrder => {
    const order = request.salesOrderId ? orderById.get(request.salesOrderId) : undefined
    if (order) return ofOrder(order, request.id)
    return {
      kind: 'REQUEST',
      salesOrderId: null,
      requestId: request.id,
      yourNumber: null,
      customerRef: request.customerRef,
      subject: request.subject,
      status: request.status,
      handStep: null,
      promiseDate: day(request.requestedDate),
      currency: request.currency,
      companyId: request.companyId,
      beforeShipping: REQUEST_BEFORE_SHIPPING.has(request.status),
      gone: REQUEST_GONE.has(request.status),
    }
  }
  return {
    of(recordType, recordId) {
      if (recordType === 'SalesOrder') {
        const order = orderById.get(recordId)
        return order ? ofOrder(order, null) : null
      }
      const request = requestById.get(recordId)
      return request ? ofRequest(request) : null
    },
  }
}

/** The record "Deliver directly" is written on for an order: the SalesOrder once there is one, else the Draft or Sent order. */
export const deliveryRecordOf = (order: BookOrder): { recordType: RecordType; recordId: string } =>
  order.salesOrderId ? { recordType: 'SalesOrder', recordId: order.salesOrderId } : { recordType: 'PortalOrderRequest', recordId: order.requestId! }

const DELIVER_COLUMNS = { id: true, recordType: true, recordId: true, brandCustomerId: true, name: true, lines: true, postcode: true, city: true, country: true, phone: true, version: true, createdAt: true } as const satisfies Prisma.OrderDeliverToSelect
export type OpenDelivery = Prisma.OrderDeliverToGetPayload<{ select: typeof DELIVER_COLUMNS }>

/** The open "Deliver directly" rows of the given records, by `recordType|recordId`. */
export async function openDeliveriesOf(client: Client, records: readonly { readonly recordType: RecordType; readonly recordId: string }[]): Promise<Map<string, OpenDelivery>> {
  if (records.length === 0) return new Map()
  const rows = await client.orderDeliverTo.findMany({
    where: { endedAt: null, OR: records.map((r) => ({ recordType: r.recordType, recordId: r.recordId })) },
    select: DELIVER_COLUMNS,
  })
  return new Map(rows.map((row) => [`${row.recordType}|${row.recordId}`, row]))
}

/** The open delivery of an order: its SalesOrder's row, else the row of the Draft or Sent order it came from. */
export function deliveryOf(order: BookOrder, deliveries: ReadonlyMap<string, OpenDelivery>): OpenDelivery | null {
  return (order.salesOrderId ? deliveries.get(`SalesOrder|${order.salesOrderId}`) : undefined) ?? (order.requestId ? deliveries.get(`PortalOrderRequest|${order.requestId}`) : undefined) ?? null
}

/** Every record whose delivery row counts for an order (its SalesOrder and its request). */
export const deliveryRecordsOf = (order: BookOrder): { recordType: RecordType; recordId: string }[] => [
  ...(order.salesOrderId ? [{ recordType: 'SalesOrder' as const, recordId: order.salesOrderId }] : []),
  ...(order.requestId ? [{ recordType: 'PortalOrderRequest' as const, recordId: order.requestId }] : []),
]

export const deliveryLineOf = (row: Pick<OpenDelivery, 'lines' | 'postcode' | 'city' | 'country'>): string => addressLineOf(row)

// ---- the book of the brand ----------------------------------------------------------------------------------------------

const CUSTOMER_COLUMNS = {
  id: true,
  name: true,
  kind: true,
  note: true,
  archivedAt: true,
  erasedAt: true,
  version: true,
  createdAt: true,
  contacts: { select: { id: true, name: true, role: true, phone: true, email: true, seq: true, version: true }, orderBy: [{ seq: 'asc' }, { createdAt: 'asc' }] },
  addresses: { select: { id: true, label: true, lines: true, postcode: true, city: true, country: true, isDelivery: true, seq: true, version: true }, orderBy: [{ seq: 'asc' }, { createdAt: 'asc' }] },
  links: { select: { id: true, label: true, url: true, seq: true, version: true }, orderBy: [{ seq: 'asc' }, { createdAt: 'asc' }] },
  orders: { select: { id: true, recordType: true, recordId: true, saleAmount: true, currency: true, version: true, createdAt: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
  // An order or a payment (taken out ones too): Delete moves it to the archive (the guard counts every payment).
  _count: { select: { orders: true, payments: true } },
  payments: {
    where: { takenOutAt: null },
    select: { id: true, customerOrderId: true, amount: true, currency: true, paidOn: true, method: true, note: true, byId: true, version: true, createdAt: true },
    orderBy: [{ paidOn: 'asc' }, { createdAt: 'asc' }],
  },
} as const satisfies Prisma.BrandCustomerSelect
export type CustomerRow = Prisma.BrandCustomerGetPayload<{ select: typeof CUSTOMER_COLUMNS }>

/** The brand's customers (the archive too; the caller filters), by name. */
export const readCustomers = (client: Client, where: Prisma.BrandCustomerWhereInput = {}): Promise<CustomerRow[]> =>
  client.brandCustomer.findMany({ where, select: CUSTOMER_COLUMNS, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: BOOK_CUSTOMERS_MAX })

export async function readCustomer(client: Client, customerId: string): Promise<CustomerRow | null> {
  return client.brandCustomer.findUnique({ where: { id: customerId }, select: CUSTOMER_COLUMNS })
}

/** Money of one customer (sold from its linked orders, received from its payments not taken out). */
export const moneyOfCustomer = (row: Pick<CustomerRow, 'orders' | 'payments'>): BookMoney =>
  moneyOf(
    row.orders.map((order) => order.saleAmount),
    row.payments.map((payment) => payment.amount),
  )

/** One of the brand's orders in the portal's words (the contract's OrderRef), under the record its link names. */
export function orderRefOf(order: BookOrder, record: { readonly recordType: RecordType; readonly recordId: string }) {
  const answer = order.kind === 'ORDER' ? orderLifeOf({ order: { status: order.status as SalesOrderStatus, handStep: order.handStep } }) : orderLifeOf({ request: { status: order.status as RequestStatus } })
  return {
    recordType: record.recordType,
    recordId: record.recordId,
    yourNumber: order.yourNumber?.seq ?? null,
    number: order.customerRef,
    subject: order.subject,
    life: answer.life as OrderLife,
    lifeNote: answer.note as LifeNote | null,
    promisedOn: order.promiseDate,
    shipped: !order.beforeShipping,
  }
}
export type OrderRefView = ReturnType<typeof orderRefOf>

/** The value an order stands for in a history line: its own number, else its subject or reference. */
export const orderValueOf = (order: BookOrder | null): string | number | null => (order ? (order.yourNumber?.seq ?? order.subject ?? order.customerRef ?? null) : null)

/** The people who wrote rows of the book (the brand's own portal people), by id: their display names (partner scope). */
export async function namesOfPeople(client: Client, ids: readonly string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return new Map()
  const rows = await client.user.findMany({ where: { id: { in: unique } }, select: { id: true, displayName: true } })
  return new Map(rows.map((row) => [row.id, row.displayName]))
}

/** The facts the customer views read besides the rows: the orders, the open deliveries, the people's names. */
export interface BookFacts {
  readonly orders: OrderIndex
  readonly deliveries: ReadonlyMap<string, OpenDelivery>
  readonly names: ReadonlyMap<string, string>
}

/** Reads the facts of these customers (one query per table). */
export async function factsOf(client: Client, rows: readonly CustomerRow[]): Promise<BookFacts> {
  const links = rows.flatMap((row) => row.orders)
  const orders = await indexOrders(client, links)
  const deliveries = await openDeliveriesOf(
    client,
    links.flatMap((link) => {
      const order = orders.of(link.recordType as RecordType, link.recordId)
      return order ? deliveryRecordsOf(order) : []
    }),
  )
  const names = await namesOfPeople(client, rows.flatMap((row) => row.payments.map((payment) => payment.byId)))
  return { orders, deliveries, names }
}

const dayText = (value: Date): string => value.toISOString().slice(0, 10)

/**
 * One customer as every screen of the book reads it (the contract's Customer). Money (each saleAmount, the payments, the money) only
 * for a person with the price grain: left out otherwise (the contract marks it too). N22 (session 6): a designer who does not see the
 * contact details reads its people's names and roles, no address and no delivery (`detailsHidden`).
 */
export function customerViewOf(row: CustomerRow, facts: BookFacts, { seesPrices, seesEndCustomers }: Pick<BookReader, 'seesPrices' | 'seesEndCustomers'>) {
  const sum = moneyOfCustomer(row)
  return {
    id: row.id,
    name: row.name,
    kind: row.kind as BrandCustomerKind,
    note: row.note,
    archivedAt: row.archivedAt ? toUtcIso(row.archivedAt) : null,
    erased: row.erasedAt !== null,
    version: row.version,
    archivesOnDelete: row._count.orders > 0 || row._count.payments > 0,
    contacts: seesEndCustomers ? row.contacts : row.contacts.map((contact) => ({ ...contact, phone: null, email: null })),
    ...(seesEndCustomers ? {} : { detailsHidden: true }),
    addresses: (seesEndCustomers ? row.addresses : []).map((address) => ({ ...address, line: addressLineOf(address) })),
    links: row.links,
    orders: row.orders.flatMap((link) => {
      const record = { recordType: link.recordType as RecordType, recordId: link.recordId }
      const order = facts.orders.of(record.recordType, record.recordId)
      if (!order) return []
      const delivery = deliveryOf(order, facts.deliveries)
      return [
        {
          id: link.id,
          version: link.version,
          order: orderRefOf(order, record),
          saleAmount: seesPrices ? asMoney('price', link.saleAmount) : undefined,
          deliverTo: delivery && seesEndCustomers ? { name: delivery.name, lines: delivery.lines, postcode: delivery.postcode, city: delivery.city, country: delivery.country, phone: delivery.phone } : null,
        },
      ]
    }),
    payments: seesPrices
      ? asMoney(
          'price',
          row.payments.map((payment) => ({
            id: payment.id,
            version: payment.version,
            amount: asMoney('price', payment.amount),
            currency: payment.currency,
            paidOn: dayText(payment.paidOn),
            method: payment.method as BrandPaymentMethod,
            note: payment.note,
            byName: facts.names.get(payment.byId) ?? null,
            customerOrderId: payment.customerOrderId,
          })),
        )
      : undefined,
    money: seesPrices
      ? asMoney('price', { sold: asMoney('price', sum.sold), received: asMoney('price', sum.received), open: asMoney('price', sum.sold - sum.received), over: asMoney('price', sum.over), state: sum.state })
      : undefined,
  }
}
export type CustomerView = ReturnType<typeof customerViewOf>

/** The brand's orders no customer has yet ("Link an order…"): confirmed orders of the portal's company and Sent orders, none gone. */
export async function freeOrdersOf(client: Client, companyId: string) {
  const orders = await client.salesOrder.findMany({ where: { companyId, status: { not: 'CANCELLED' } }, select: { id: true }, orderBy: [{ orderDate: 'desc' }, { id: 'asc' }], take: 1000 })
  const requests = await client.portalOrderRequest.findMany({ where: { companyId, status: 'SENT', salesOrderId: null }, select: { id: true }, orderBy: [{ sentAt: 'desc' }, { id: 'asc' }], take: 1000 })
  const records = [...orders.map((row) => ({ recordType: 'SalesOrder' as const, recordId: row.id })), ...requests.map((row) => ({ recordType: 'PortalOrderRequest' as const, recordId: row.id }))]
  const linked = await client.brandCustomerOrder.findMany({ select: { recordType: true, recordId: true } })
  const index = await indexOrders(client, [...records, ...linked])
  // An order counts as linked when its link names it or the Draft or Sent order it came from.
  const taken = new Set(
    linked.flatMap((entry) => {
      const order = index.of(entry.recordType as RecordType, entry.recordId)
      return order ? deliveryRecordsOf(order).map((record) => `${record.recordType}|${record.recordId}`) : []
    }),
  )
  return records.flatMap((record) => {
    const order = index.of(record.recordType, record.recordId)
    if (!order || order.gone || taken.has(`${record.recordType}|${record.recordId}`)) return []
    return [orderRefOf(order, record)]
  })
}

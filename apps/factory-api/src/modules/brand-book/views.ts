import type { FactoryClient, Prisma } from '@nexus/factory-db'
import {
  addressLineOf,
  BOOK_CUSTOMERS_MAX,
  deliveryAddressOf,
  moneyOf,
  type BookMoney,
  type BrandCustomerKind,
  type BrandPaymentMethod,
} from '@nexus/factory-domain/brand-book/rules'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { customerNumberOf, type CustomerNumber } from '@nexus/factory-domain/sales/customer-numbers'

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
    promiseDate: day(order.promiseDate),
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

/** The order link of a customer as every screen of the book shows it. */
export function orderView(link: CustomerRow['orders'][number], customerId: string, orders: OrderIndex, deliveries: ReadonlyMap<string, OpenDelivery>, seesPrices: boolean) {
  const order = orders.of(link.recordType as RecordType, link.recordId)
  const delivery = order ? deliveryOf(order, deliveries) : null
  return {
    linkId: link.id,
    customerId,
    recordType: link.recordType as RecordType,
    recordId: link.recordId,
    version: link.version,
    order,
    /** Null for a person without the price grain (and the contract marks it money). */
    saleAmount: seesPrices ? link.saleAmount : null,
    currency: link.currency,
    deliverDirectly: {
      on: delivery !== null,
      line: delivery ? deliveryLineOf(delivery) : null,
      /** Whether it may still be switched (the order is still before shipping). */
      may: order?.beforeShipping ?? false,
    },
  }
}
export type OrderView = ReturnType<typeof orderView>

/** The grid row of a customer (Your customers: no money). */
export function rowView(row: CustomerRow, orders: OrderIndex, deliveries: ReadonlyMap<string, OpenDelivery>, seesPrices: boolean) {
  const main = row.contacts[0] ?? null
  const delivery = deliveryAddressOf(row.addresses)
  const linked = row.orders.map((link) => orderView(link, row.id, orders, deliveries, seesPrices))
  return {
    id: row.id,
    name: row.name,
    kind: row.kind as BrandCustomerKind,
    archived: row.archivedAt !== null,
    erased: row.erasedAt !== null,
    version: row.version,
    contact: main ? { id: main.id, name: main.name, phone: main.phone, email: main.email, version: main.version } : null,
    delivery: delivery ? { id: delivery.id, line: addressLineOf(delivery), city: delivery.city, isDelivery: delivery.isDelivery } : null,
    orders: { count: linked.length, first: linked[0] ?? null },
  }
}

/** The people who wrote rows of the book (the brand's own portal people), by id: their display names (partner scope). */
export async function namesOfPeople(client: Client, ids: readonly string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return new Map()
  const rows = await client.user.findMany({ where: { id: { in: unique } }, select: { id: true, displayName: true } })
  return new Map(rows.map((row) => [row.id, row.displayName]))
}

/** One payment as the customer's Money tab shows it. */
export const paymentView = (payment: CustomerRow['payments'][number], names: ReadonlyMap<string, string>) => ({
  id: payment.id,
  customerOrderId: payment.customerOrderId,
  amount: payment.amount,
  currency: payment.currency,
  paidOn: day(payment.paidOn)!,
  method: payment.method as BrandPaymentMethod,
  note: payment.note,
  by: { id: payment.byId, name: names.get(payment.byId) ?? null },
  version: payment.version,
  at: toUtcIso(payment.createdAt),
})

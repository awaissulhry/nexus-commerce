import type { FastifyInstance, FastifyRequest } from 'fastify'
import {
  BOOK_AMOUNT_MAX,
  BOOK_WORDS,
  CHANGE_KEYS,
  paymentDayProblem,
  textOrNull,
  type BookPaymentState,
  type BrandCustomerKind,
  type BrandPaymentMethod,
} from '@nexus/factory-domain/brand-book/rules'
import { DomainError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { assertChangeable, assertSeesPrices, bookWrite, customerOf, openBook, refuse, type BookReader, type BookTx } from './access'
import { customerAnswer, linkOut } from './customers'
import { deliveryRecordsOf, indexOrders, moneyOfCustomer, openDeliveriesOf, orderView, readCustomer, readCustomers, type RecordType } from './views'

/**
 * Payments — what the brand's customers owe it (owr-s3-1, step 2; prototype crm.js payPage, payModal, payOffModal, ccPay, ccPayOff;
 * rec.js ccBody Money). The brand's OWN money: "The factory does not see it. It is not the factory price." Only for a person with the
 * price grain (Buyer, Finance, Admin; 403 in words otherwise — the customer's Designer keeps the book without money).
 *
 *   GET  /portal/brand-customers/payments                              the grid: KPIs To receive · Received · Sold · Customers who owe
 *                                                                      (+ paid too much), the chips Not paid · Part paid · Paid in full,
 *                                                                      a row per customer in use with its orders ("You sell it for"),
 *                                                                      totals over every customer in use
 *   POST /portal/brand-customers/:customerId/payments                   Payment received…: full (all that is open) or part; how; the day
 *                                                                      (today or before, not before 2000); a note; maybe for one order.
 *                                                                      More than what is open is NOT refused (a customer may pay too much):
 *                                                                      the answer says how much is paid too much
 *   PATCH /portal/brand-customers/:customerId/payments/:paymentId       the pencil: change it
 *   POST /portal/brand-customers/:customerId/payments/:paymentId/take-out   the cross: taken out (it counts no more, frozen, never
 *                                                                      deleted); its note goes with it (the erase needs no note left)
 */

const STATES_SHOWN: readonly BookPaymentState[] = ['NOT_PAID', 'PART_PAID', 'PAID']

/** GET /portal/brand-customers/payments (see the module's head). */
export async function paymentsGrid(app: FastifyInstance, request: FastifyRequest, query: { readonly state: 'ALL' | 'NOT_PAID' | 'PART_PAID' | 'PAID' }) {
  const reader = await openBook(app, request)
  assertSeesPrices(reader)
  return reader.scoped(async (client) => {
    const all = await readCustomers(client, { archivedAt: null })
    const links = all.flatMap((row) => row.orders)
    const orders = await indexOrders(client, links)
    const deliveries = await openDeliveriesOf(
      client,
      links.flatMap((link) => {
        const order = orders.of(link.recordType as RecordType, link.recordId)
        return order ? deliveryRecordsOf(order) : []
      }),
    )
    const rows = all.map((row) => ({ row, money: moneyOfCustomer(row) }))
    const sum = (pick: (money: (typeof rows)[number]['money']) => number) => rows.reduce((total, entry) => total + pick(entry.money), 0)
    const owing = rows.filter((entry) => entry.money.open > 0)
    const shown = query.state === 'ALL' ? rows : rows.filter((entry) => entry.money.state === query.state)
    const counts = Object.fromEntries(STATES_SHOWN.map((state) => [state, rows.filter((entry) => entry.money.state === state).length])) as Record<'NOT_PAID' | 'PART_PAID' | 'PAID', number>
    const toReceive = owing.reduce((total, entry) => total + entry.money.open, 0)
    return {
      kpis: asMoney('price', { toReceive: asMoney('price', toReceive), received: asMoney('price', sum((m) => m.received)), sold: asMoney('price', sum((m) => m.sold)), owing: owing.length, paidTooMuch: asMoney('price', sum((m) => m.over)) }),
      counts: { ALL: rows.length, ...counts },
      rows: shown.map(({ row, money }) => {
        const main = row.contacts[0] ?? null
        const last = row.payments[row.payments.length - 1] ?? null
        return {
          id: row.id,
          name: row.name,
          kind: row.kind as BrandCustomerKind,
          version: row.version,
          contact: main ? { name: main.name, phone: main.phone, email: main.email } : null,
          orders: row.orders.map((link) => linkOut(orderView(link, row.id, orders, deliveries, true))),
          money: asMoney('price', { sold: asMoney('price', money.sold), received: asMoney('price', money.received), open: asMoney('price', money.open), over: asMoney('price', money.over), state: money.state }),
          lastPayment: asMoney('price', last ? { paidOn: last.paidOn.toISOString().slice(0, 10), amount: asMoney('price', last.amount) } : null),
        }
      }),
      totals: asMoney('price', { sold: asMoney('price', sum((m) => m.sold)), received: asMoney('price', sum((m) => m.received)), open: asMoney('price', toReceive), over: asMoney('price', sum((m) => m.over)) }),
      may: { manage: reader.mayManage, money: reader.seesPrices },
    }
  })
}

/** The customer's page with what it paid too much now (the window warned before the save; round 36). */
async function paymentAnswer(reader: BookReader, book: BookTx, customerId: string) {
  const customer = await customerAnswer(reader, book.tx, customerId)
  const row = await readCustomer(book.tx, customerId)
  return { customer, paidTooMuch: asMoney('price', row ? moneyOfCustomer(row).over : 0) }
}

/** The day a payment came in, checked against today (Europe/Rome) in words. */
function checkDay(reader: BookReader, day: BusinessDate, now: Date): void {
  const problem = paymentDayProblem(day, businessDate(now))
  if (problem === 'FUTURE') throw refuse(reader, 'body/paidOn', BOOK_WORDS.dayFuture)
  if (problem === 'TOO_EARLY') throw refuse(reader, 'body/paidOn', BOOK_WORDS.dayTooEarly)
}

/** An order link of THIS customer (else refused in words), or null for the customer's account as a whole. */
async function orderOfCustomer(reader: BookReader, book: BookTx, customerId: string, customerOrderId: string | null | undefined): Promise<string | null> {
  if (!customerOrderId) return null
  const link = isUuid(customerOrderId) ? await book.tx.brandCustomerOrder.findFirst({ where: { id: customerOrderId, customerId }, select: { id: true } }) : null
  if (!link) throw refuse(reader, 'body/customerOrderId', BOOK_WORDS.paymentOrder)
  return link.id
}

export interface AddPaymentBody {
  readonly full: boolean
  readonly amount?: number | undefined
  readonly paidOn: BusinessDate
  readonly method: BrandPaymentMethod
  readonly note?: string | undefined
  readonly customerOrderId?: string | null | undefined
}

/** POST /portal/brand-customers/:customerId/payments (crm.js ccPay, a new payment). */
export async function addPayment(app: FastifyInstance, request: FastifyRequest, customerId: string, body: AddPaymentBody) {
  const reader = await openBook(app, request)
  assertSeesPrices(reader)
  return bookWrite(reader, async (book) => {
    const head = await customerOf(reader, book.tx, customerId)
    assertChangeable(reader, head)
    const row = (await readCustomer(book.tx, customerId))!
    const before = moneyOfCustomer(row)
    // Full payment: the whole amount still open (crm.js: "Full takes the whole amount that is still open").
    const amount = body.full ? before.open : body.amount
    if (body.full && before.open <= 0) throw refuse(reader, 'body/full', BOOK_WORDS.nothingOpen)
    if (amount === undefined || amount <= 0) throw refuse(reader, 'body/amount', BOOK_WORDS.amountNeeded)
    if (amount > BOOK_AMOUNT_MAX) throw refuse(reader, 'body/amount', BOOK_WORDS.amountRange)
    checkDay(reader, body.paidOn, book.now)
    const customerOrderId = await orderOfCustomer(reader, book, customerId, body.customerOrderId)
    await book.tx.brandCustomerPayment.create({
      data: { id: newId(), partyId: reader.partyId, customerId, customerOrderId, amount, currency: row.orders[0]?.currency ?? 'EUR', paidOn: new Date(`${body.paidOn}T00:00:00.000Z`), method: body.method, note: textOrNull(body.note), byId: reader.userId },
      select: { id: true },
    })
    // "Full payment received" / "Part payment received": from the state before to the amount (a money line).
    await book.change({ customerId, what: amount >= before.open ? CHANGE_KEYS.paymentFull : CHANGE_KEYS.paymentPart, before: before.state, after: amount, money: true })
    return paymentAnswer(reader, book, customerId)
  })
}

export interface PatchPaymentBody {
  readonly version: number
  readonly amount?: number | undefined
  readonly paidOn?: BusinessDate | undefined
  readonly method?: BrandPaymentMethod | undefined
  readonly note?: string | null | undefined
  readonly customerOrderId?: string | null | undefined
}

/** A payment of the customer that still counts (else 404 / refused in words). */
async function livePayment(reader: BookReader, book: BookTx, customerId: string, paymentId: string) {
  const payment = isUuid(paymentId)
    ? await book.tx.brandCustomerPayment.findFirst({ where: { id: paymentId, customerId }, select: { id: true, amount: true, paidOn: true, method: true, note: true, customerOrderId: true, takenOutAt: true, version: true } })
    : null
  if (!payment) throw new NotFoundError(reader.say(BOOK_WORDS.partNotFound))
  if (payment.takenOutAt) throw new DomainError('invalid_state', reader.say(BOOK_WORDS.paymentTakenOut))
  return payment
}

/** PATCH /portal/brand-customers/:customerId/payments/:paymentId (crm.js ccPay, a changed payment: the pencil). */
export async function changePayment(app: FastifyInstance, request: FastifyRequest, customerId: string, paymentId: string, body: PatchPaymentBody) {
  const reader = await openBook(app, request)
  assertSeesPrices(reader)
  return bookWrite(reader, async (book) => {
    const head = await customerOf(reader, book.tx, customerId)
    assertChangeable(reader, head)
    const payment = await livePayment(reader, book, customerId, paymentId)
    const data: Record<string, unknown> = {}
    if (body.amount !== undefined && body.amount !== payment.amount) data.amount = body.amount
    if (body.paidOn !== undefined && body.paidOn !== payment.paidOn.toISOString().slice(0, 10)) {
      checkDay(reader, body.paidOn, book.now)
      data.paidOn = new Date(`${body.paidOn}T00:00:00.000Z`)
    }
    if (body.method !== undefined && body.method !== payment.method) data.method = body.method
    if (body.note !== undefined && textOrNull(body.note) !== payment.note) data.note = textOrNull(body.note)
    if (body.customerOrderId !== undefined) {
      const linkId = await orderOfCustomer(reader, book, customerId, body.customerOrderId)
      if (linkId !== payment.customerOrderId) data.customerOrderId = linkId
    }
    if (Object.keys(data).length === 0) return paymentAnswer(reader, book, customerId)
    await book.bump('BrandCustomerPayment', payment.id, body.version, data)
    await book.change({ customerId, what: CHANGE_KEYS.paymentChanged, before: payment.amount, after: (data.amount as number | undefined) ?? payment.amount, money: true })
    return paymentAnswer(reader, book, customerId)
  })
}

/** POST /portal/brand-customers/:customerId/payments/:paymentId/take-out (crm.js ccPayOff: "Take this payment out?"). */
export async function takeOutPayment(app: FastifyInstance, request: FastifyRequest, customerId: string, paymentId: string, body: { readonly version: number }) {
  const reader = await openBook(app, request)
  assertSeesPrices(reader)
  return bookWrite(reader, async (book) => {
    const head = await customerOf(reader, book.tx, customerId)
    assertChangeable(reader, head)
    const payment = await livePayment(reader, book, customerId, paymentId)
    // Taken out once, then frozen (the guard); its note goes now, so an erase later finds no note left on a frozen row.
    await book.bump('BrandCustomerPayment', payment.id, body.version, { takenOutAt: book.now, note: null })
    await book.change({ customerId, what: CHANGE_KEYS.paymentTakenOut, before: payment.amount, after: null, money: true })
    return paymentAnswer(reader, book, customerId)
  })
}

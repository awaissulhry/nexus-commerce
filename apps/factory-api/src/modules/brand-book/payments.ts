import { portalTimeZone } from '../../platform/portal/clock'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { BOOK_AMOUNT_MAX, BOOK_WORDS, CHANGE_KEYS, paymentDayProblem, textOrNull, type BrandPaymentMethod } from '@nexus/factory-domain/brand-book/rules'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { assertChangeable, assertSeesPrices, bookWrite, customerOf, openBook, refusal, type BookReader, type BookTx } from './access'
import { customerOut } from './customers'
import { moneyOfCustomer, readCustomer } from './views'

/**
 * Payments — what the brand's customers owe it (owr-s3-1, step 2; plan/S3-book-contract.md § 5; prototype crm.js payModal, payOffModal,
 * ccPay, ccPayOff; rec.js ccBody Money). The brand's OWN money: "The factory does not see it. It is not the factory price." Only for a
 * person with the price grain (Buyer, Finance, Admin; 403 in words otherwise — the customer's Designer keeps the book without money).
 * The Payments grid reads the book (GET /portal/brand-book: every customer's payments and money).
 *
 *   POST /portal/brand-book/customers/:id/payments        Payment received…: full (all that is open: NOTHING_OPEN when nothing is) or
 *                                                         part; how; the day (today or before: DAY_IN_FUTURE; not before 2000:
 *                                                         DAY_TOO_EARLY); a note; maybe for one of its orders. More than what is open is
 *                                                         NOT refused (a customer may pay too much): `paidTooMuch` says how much
 *   PATCH /portal/brand-book/payments/:paymentId          the pencil: change it
 *   POST /portal/brand-book/payments/:paymentId/take-out  the cross: taken out (it counts no more, frozen, never deleted); its note goes
 *                                                         with it (an erase later finds no note on a frozen row)
 */

/** `{ customer, paidTooMuch }`: the customer's page and what it paid too much now (the window warned before the save; round 36). */
async function paymentAnswer(reader: BookReader, book: BookTx, customerId: string) {
  const customer = await customerOut(reader, book.tx, customerId)
  const row = await readCustomer(book.tx, customerId)
  return { customer, paidTooMuch: asMoney('price', row ? moneyOfCustomer(row).over : 0) }
}

/** The day a payment came in, checked against today at the company whose portal it is, in words. */
function checkDay(reader: BookReader, day: BusinessDate, now: Date, zone: string): void {
  const problem = paymentDayProblem(day, businessDate(now, zone))
  if (problem === 'FUTURE') throw refusal(reader, 'DAY_IN_FUTURE', BOOK_WORDS.dayFuture)
  if (problem === 'TOO_EARLY') throw refusal(reader, 'DAY_TOO_EARLY', BOOK_WORDS.dayTooEarly)
}

/** An order link of THIS customer (else refused in words), or null for the customer's account as a whole. */
async function orderOfCustomer(reader: BookReader, book: BookTx, customerId: string, customerOrderId: string | null | undefined): Promise<string | null> {
  if (!customerOrderId) return null
  const link = isUuid(customerOrderId) ? await book.tx.brandCustomerOrder.findFirst({ where: { id: customerOrderId, customerId }, select: { id: true } }) : null
  if (!link) throw refusal(reader, 'PAYMENT_ORDER', BOOK_WORDS.paymentOrder)
  return link.id
}

export interface AddPaymentBody {
  readonly full?: boolean | undefined
  readonly amount?: number | undefined
  readonly paidOn: BusinessDate
  readonly method: BrandPaymentMethod
  readonly note?: string | null | undefined
  readonly customerOrderId?: string | null | undefined
}

/** POST /portal/brand-book/customers/:id/payments (crm.js ccPay, a new payment). */
export async function addPayment(app: FastifyInstance, request: FastifyRequest, customerId: string, body: AddPaymentBody) {
  const reader = await openBook(app, request)
  assertSeesPrices(reader)
  const zone = await portalTimeZone(request)
  return bookWrite(reader, async (book) => {
    const head = await customerOf(reader, book.tx, customerId)
    assertChangeable(reader, head)
    const row = (await readCustomer(book.tx, head.id))!
    const before = moneyOfCustomer(row)
    // Full payment: the whole amount still open (crm.js: "Full takes the whole amount that is still open").
    if (body.full && before.open <= 0) throw refusal(reader, 'NOTHING_OPEN', BOOK_WORDS.nothingOpen, 409)
    const amount = body.full ? before.open : body.amount
    if (amount === undefined || amount <= 0) throw refusal(reader, 'AMOUNT_NEEDED', BOOK_WORDS.amountNeeded)
    if (amount > BOOK_AMOUNT_MAX) throw refusal(reader, 'AMOUNT_TOO_BIG', BOOK_WORDS.amountRange)
    checkDay(reader, body.paidOn, book.now, zone)
    const customerOrderId = await orderOfCustomer(reader, book, head.id, body.customerOrderId)
    await book.tx.brandCustomerPayment.create({
      data: { id: newId(), partyId: reader.partyId, customerId: head.id, customerOrderId, amount, currency: row.orders[0]?.currency ?? 'EUR', paidOn: new Date(`${body.paidOn}T00:00:00.000Z`), method: body.method, note: textOrNull(body.note), byId: reader.userId },
      select: { id: true },
    })
    // "Full payment received" / "Part payment received": from the state before to the amount (a money line).
    await book.change({ customerId: head.id, what: amount >= before.open ? CHANGE_KEYS.paymentFull : CHANGE_KEYS.paymentPart, before: before.state, after: amount, money: true })
    return paymentAnswer(reader, book, head.id)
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

/** A payment of a customer of the brand that still counts (else 404 / refused in words). */
async function livePayment(reader: BookReader, book: BookTx, paymentId: string) {
  const payment = isUuid(paymentId)
    ? await book.tx.brandCustomerPayment.findUnique({ where: { id: paymentId }, select: { id: true, customerId: true, amount: true, paidOn: true, method: true, note: true, customerOrderId: true, takenOutAt: true, version: true } })
    : null
  if (!payment) throw new NotFoundError(reader.say(BOOK_WORDS.partNotFound))
  if (payment.takenOutAt) throw refusal(reader, 'TAKEN_OUT', BOOK_WORDS.paymentTakenOut, 409)
  return payment
}

/** PATCH /portal/brand-book/payments/:paymentId (crm.js ccPay, a changed payment: the pencil). */
export async function changePayment(app: FastifyInstance, request: FastifyRequest, paymentId: string, body: PatchPaymentBody) {
  const reader = await openBook(app, request)
  assertSeesPrices(reader)
  const zone = await portalTimeZone(request)
  return bookWrite(reader, async (book) => {
    const payment = await livePayment(reader, book, paymentId)
    const head = await customerOf(reader, book.tx, payment.customerId)
    assertChangeable(reader, head)
    const data: Record<string, unknown> = {}
    if (body.amount !== undefined && body.amount !== payment.amount) data.amount = body.amount
    if (body.paidOn !== undefined && body.paidOn !== payment.paidOn.toISOString().slice(0, 10)) {
      checkDay(reader, body.paidOn, book.now, zone)
      data.paidOn = new Date(`${body.paidOn}T00:00:00.000Z`)
    }
    if (body.method !== undefined && body.method !== payment.method) data.method = body.method
    if (body.note !== undefined && textOrNull(body.note) !== payment.note) data.note = textOrNull(body.note)
    if (body.customerOrderId !== undefined) {
      const linkId = await orderOfCustomer(reader, book, head.id, body.customerOrderId)
      if (linkId !== payment.customerOrderId) data.customerOrderId = linkId
    }
    if (Object.keys(data).length === 0) return paymentAnswer(reader, book, head.id)
    await book.bump('BrandCustomerPayment', payment.id, body.version, data)
    await book.change({ customerId: head.id, what: CHANGE_KEYS.paymentChanged, before: payment.amount, after: (data.amount as number | undefined) ?? payment.amount, money: true })
    return paymentAnswer(reader, book, head.id)
  })
}

/** POST /portal/brand-book/payments/:paymentId/take-out (crm.js ccPayOff: "Take this payment out?"). */
export async function takeOutPayment(app: FastifyInstance, request: FastifyRequest, paymentId: string, body: { readonly version: number }) {
  const reader = await openBook(app, request)
  assertSeesPrices(reader)
  return bookWrite(reader, async (book) => {
    const payment = await livePayment(reader, book, paymentId)
    const head = await customerOf(reader, book.tx, payment.customerId)
    assertChangeable(reader, head)
    // Taken out once, then frozen (the guard); its note goes now, so an erase later finds no note left on a frozen row.
    await book.bump('BrandCustomerPayment', payment.id, body.version, { takenOutAt: book.now, note: null })
    await book.change({ customerId: head.id, what: CHANGE_KEYS.paymentTakenOut, before: payment.amount, after: null, money: true })
    return paymentAnswer(reader, book, head.id)
  })
}

/**
 * A refund Nexus did not see paid is closed here, by proof: a person pressed "I have paid it", or the channel's own
 * record shows the money (24 December 2026). Until then "to be paid on Amazon / on Etsy" is an open job, never REFUNDED.
 *
 *   confirmRefundPaid                a person: who and when, and the amount really paid when it differs.
 *   recordChannelRefund              a refund seen at the channel (eBay return or order, Amazon's returns report, a
 *                                    Shopify message). It closes the open refund of the return, or — when Nexus has none —
 *                                    writes one, so the refund cap counts it.
 *   settleAmazonRefundsFromRecords   Amazon's money records (FinancialTransaction "Refund") close the open refunds of
 *                                    orders we ship, and give the refunds that only the returns report showed their true
 *                                    day (the report has none). Runs after each financial sync and with the returns read.
 *
 *                                    It also closes the returns that Amazon paid by itself, without any refund here.
 *
 * All go through `markPaid`: one transaction that holds the return's row, so a double press or two records close it once.
 * The credit note number follows the rule of a refund Nexus paid itself; a refund that was made at the channel without
 * Nexus takes no number by itself (as before: a person assigns it). Nor does an old one that was called refunded before anybody
 * proved it (paid-before.ts): its day is long over, and the accountant has a list of them.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { auditLogService } from '../audit-log.service.js'
import { publishEvent } from '../../lib/events/publish.js'
import { AnswerReply, answered, type RouteAnswer, type RouteLog } from '../../lib/route-answer.js'
import { goodsTimesToKeep, moneyWhere, NO_CLEAR_ANSWER_STATUSES, TO_BE_PAID_STATUSES } from '../returns/return-facts.js'
import { suppressReviewRequestsForRefund } from '../reviews/review-request.service.js'
import { PAID_BEFORE, wasCalledPaid } from './paid-before.js'
import { ACTIVE_REFUND_STATUSES, refundableOn } from './refundable.js'
import type { ReturnWho } from '../returns/return-actions.service.js'

export type ConfirmedHow = 'PERSON' | 'EBAY_ORDER' | 'EBAY_RETURN' | 'AMAZON_RECORD' | 'AMAZON_REPORT' | 'SHOPIFY'

export interface PaidProof {
  how: ConfirmedHow
  /** When the money went. */
  at: Date
  /** What was paid, in cents; absent = the amount of the refund that waits. */
  amountCents?: number | null
  currencyCode?: string | null
  channelRefundId?: string | null
  /** Kept with the try, for whoever looks later. */
  detail?: Record<string, unknown>
}

const SYSTEM: ReturnWho = { userId: null, ip: null }
const quiet: RouteLog = { warn: (...args) => logger.warn('[refund settle]', { detail: String(args[1] ?? args[0]) }), error: (...args) => logger.error('[refund settle]', { detail: String(args[1] ?? args[0]) }) }
const OPEN = [...TO_BE_PAID_STATUSES, 'UNKNOWN'] as const

class OverCap extends Error {
  constructor(readonly leftCents: number, readonly currencyCode: string, readonly channelOrderId: string) { super('over the cap') }
}

type Marked = { result: 'confirmed' | 'recorded' | 'already' | 'nothing'; refundId: string | null }

/** `refundId`: close exactly this try (a check found it). `onlyOpen`: never write a new refund row. */
async function markPaid(returnId: string, proof: PaidProof, opts: { who?: ReturnWho; log?: RouteLog; refundId?: string; onlyOpen?: boolean; capAmount?: boolean } = {}): Promise<Marked> {
  const who = opts.who ?? SYSTEM
  const log = opts.log ?? quiet
  const seen = await prisma.return.findUnique({ where: { id: returnId }, select: { orderId: true } })
  if (!seen) return { result: 'nothing', refundId: null }
  const done = await prisma.$transaction(async (tx) => {
    // The order first, then the return: the same order of locks as a new refund (issue-refund.service.ts).
    if (seen.orderId) await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${seen.orderId} FOR UPDATE`
    await tx.$queryRaw`SELECT id FROM "Return" WHERE id = ${returnId} FOR UPDATE`
    const ret = await tx.return.findUniqueOrThrow({ where: { id: returnId }, include: { refunds: { orderBy: { createdAt: 'desc' } } } })
    const posted = ret.refunds.find((r) => r.channelStatus === 'POSTED')
    if (posted) {
      if (proof.channelRefundId && !posted.channelRefundId) await tx.refund.update({ where: { id: posted.id }, data: { channelRefundId: proof.channelRefundId } })
      return { ret, refundId: posted.id, result: 'already' as const, amountCents: posted.amountCents, currencyCode: posted.currencyCode, before: false }
    }
    const open = opts.refundId
      ? ret.refunds.find((r) => r.id === opts.refundId)
      : ret.refunds.find((r) => (OPEN as readonly string[]).includes(r.channelStatus))
    // A send is in progress: its own answer decides, not a record read beside it.
    if (!open && ret.refunds.some((r) => r.channelStatus === 'PENDING')) return { ret, refundId: null, result: 'nothing' as const, amountCents: 0, before: false }
    if (!open && opts.onlyOpen) return { ret, refundId: null, result: 'nothing' as const, amountCents: 0, before: false }
    // One of the old ones: closed with its true day, but it takes no number by itself.
    const before = wasCalledPaid(ret) && (!!open || proof.how === 'AMAZON_RECORD')

    const amountCents = proof.amountCents || open?.amountCents || ret.refundCents || 0
    const currencyCode = proof.currencyCode ?? open?.currencyCode ?? ret.currencyCode
    // Two tries without a clear answer, and one of them was paid: a return has one refund that counts (Refund_oneOpenPerReturn), so
    // the others are over first.
    const others = ret.refunds.filter((r) => r.id !== open?.id && (OPEN as readonly string[]).includes(r.channelStatus)).map((r) => r.id)
    if (others.length) await tx.refund.updateMany({ where: { id: { in: others } }, data: { channelStatus: 'FAILED', channelError: 'Another try of this refund was paid. This one is over.' } })
    if (opts.capAmount && ret.orderId && open && amountCents > open.amountCents) {
      const cap = await refundableOn(ret.orderId, tx)
      // The waiting refund is part of what is counted as refunded.
      if (cap && amountCents > cap.leftCents + open.amountCents) throw new OverCap(cap.leftCents + open.amountCents, cap.currencyCode, cap.channelOrderId)
    }
    const paid = {
      channelStatus: 'POSTED' as const, channelPostedAt: proof.at, channelError: null, amountCents, currencyCode,
      confirmedHow: proof.how, confirmedAt: new Date(), confirmedBy: proof.how === 'PERSON' ? who.userId : null,
      ...(proof.channelRefundId ? { channelRefundId: proof.channelRefundId } : {}),
    }
    const refund = open
      ? await tx.refund.update({ where: { id: open.id }, data: paid })
      : await tx.refund.create({ data: { returnId, kind: 'CASH', channel: ret.channel, notes: 'Refunded at the channel, not from Nexus', ...paid } })
    await tx.refundAttempt.create({
      data: {
        refundId: refund.id, outcome: 'CONFIRMED', channelRefundId: proof.channelRefundId ?? null,
        rawResponse: { how: proof.how, at: proof.at.toISOString(), amountCents, currencyCode, ...(proof.detail ?? {}), ...(before ? { [PAID_BEFORE]: true } : {}) } as Prisma.InputJsonValue,
      },
    })
    await tx.return.update({
      where: { id: returnId },
      data: {
        ...goodsTimesToKeep(ret),
        // A return we said no to and the channel paid all the same: it stays rejected, and its money says paid.
        ...(ret.status === 'REJECTED' ? {} : { status: 'REFUNDED' as const }),
        refundStatus: 'REFUNDED', refundCents: amountCents || ret.refundCents, refundedAt: proof.at, channelRefundedAt: proof.at,
        channelRefundError: null, ...(proof.channelRefundId ? { channelRefundId: proof.channelRefundId } : {}),
        version: { increment: 1 },
      },
    })
    return { ret, refundId: refund.id, result: open ? 'confirmed' as const : 'recorded' as const, amountCents, currencyCode, before }
  })
  if (done.result === 'already' || done.result === 'nothing') return { result: done.result, refundId: done.refundId }

  void auditLogService.write({
    ...who, entityType: 'Return', entityId: returnId, action: 'refund-confirmed',
    after: { refundId: done.refundId, how: proof.how, paidAt: proof.at.toISOString(), amountCents: done.amountCents, currencyCode: done.currencyCode, channelRefundId: proof.channelRefundId ?? null },
  })
  await afterMoneyMoved(log, { refundId: done.refundId!, returnId, orderId: done.ret.orderId, channel: done.ret.channel, outcome: 'SKIPPED' }, done.ret.rmaNumber, done.result === 'confirmed' && !done.before)
  return { result: done.result, refundId: done.refundId }
}

/**
 * What follows once the money really moved: the event, no review request to a refunded buyer, and the credit note
 * number. The refund already went through: nothing here turns it into a failure.
 */
export async function afterMoneyMoved(
  log: RouteLog,
  payload: { refundId: string; returnId: string; orderId: string | null; channel: string; outcome: 'OK' | 'SKIPPED' },
  rmaNumber: string | null,
  creditNote: boolean,
): Promise<void> {
  try {
    await publishEvent(prisma, 'refund.issued', payload)
  } catch (err) {
    log.error({ err, refundId: payload.refundId }, 'refund.issued event write failed')
  }
  await askNoReview(log, payload.orderId, rmaNumber)
  if (!creditNote) return
  // F1.4 — the Italian nota di credito number, taken when value actually moves. Errors do not block the refund; a
  // person can take the number later.
  void (async () => {
    try {
      const { assignCreditNoteNumber } = await import('../credit-note.service.js')
      await assignCreditNoteNumber(payload.refundId)
    } catch (e: any) {
      log.error({ refundId: payload.refundId, err: e?.message }, 'credit-note auto-assign failed')
    }
  })()
}

/** A buyer who gets the money back is not asked for a review (2026-10-02). */
export async function askNoReview(log: RouteLog, orderId: string | null, rmaNumber: string | null): Promise<void> {
  if (!orderId) return
  try {
    await suppressReviewRequestsForRefund(orderId, rmaNumber)
  } catch (err) {
    log.error({ err, orderId }, 'review-request suppression after a refund failed')
  }
}

/** A refund the channel shows for this return. */
export const recordChannelRefund = (returnId: string, proof: PaidProof): Promise<Marked> => markPaid(returnId, proof)
/** The try a check found at the channel. */
export const confirmFoundRefund = (returnId: string, refundId: string, proof: PaidProof, who?: ReturnWho, log?: RouteLog): Promise<Marked> => markPaid(returnId, proof, { refundId, who, log })

export interface ConfirmPaidBody {
  /** When it was paid (ISO); absent = now. */
  paidAt?: string
  /** What was really paid, in cents, when it is not the amount that waits. */
  amountCents?: number
  /** The number the channel shows for it. */
  reference?: string
}

/** POST /fulfillment/returns/:id/refund/confirm-paid — a person says: I have paid it on the channel. */
export async function confirmRefundPaid(id: string, body: ConfirmPaidBody, who: ReturnWho, log: RouteLog): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  const ret = await prisma.return.findUnique({ where: { id }, include: { refunds: { select: { id: true, channelStatus: true, amountCents: true } } } })
  if (!ret) return reply.code(404).send({ error: 'Return not found' })
  const at = body.paidAt ? new Date(body.paidAt) : new Date()
  if (Number.isNaN(at.getTime()) || at.getTime() > Date.now() + 60_000) return reply.code(400).send({ error: 'The day of the payment cannot be read, or it is in the future.', code: 'BAD_DATE' })
  if (body.amountCents !== undefined && (!Number.isInteger(body.amountCents) || body.amountCents <= 0)) return reply.code(400).send({ error: 'The amount paid is a whole number of cents above 0.', code: 'BAD_AMOUNT' })
  if (!ret.refunds.some((r) => r.channelStatus === 'POSTED' || (OPEN as readonly string[]).includes(r.channelStatus))) {
    const sending = ret.refunds.some((r) => (NO_CLEAR_ANSWER_STATUSES as readonly string[]).includes(r.channelStatus))
    return reply.code(409).send(sending
      ? { error: 'This refund is being sent right now. Wait for its answer.', code: 'REFUND_IN_PROGRESS' }
      : { error: 'No refund waits to be paid on this return. Enter the amount first.', code: 'NOTHING_TO_CONFIRM' })
  }
  try {
    const marked = await markPaid(id, { how: 'PERSON', at, amountCents: body.amountCents, channelRefundId: body.reference?.trim() || null }, { who, log, onlyOpen: true, capAmount: true })
    // Between the look above and the lock somebody sent it again: that send's own answer decides.
    if (marked.result === 'nothing') return reply.code(409).send({ error: 'This refund is being sent right now. Wait for its answer.', code: 'REFUND_IN_PROGRESS' })
    const updated = await prisma.return.findUniqueOrThrow({ where: { id } })
    return answered({ ...updated, refundId: marked.refundId, channelOutcome: 'CONFIRMED', alreadyPaid: marked.result === 'already', money: 'paid' })
  } catch (err) {
    if (err instanceof OverCap) {
      return reply.code(400).send({ error: `That is more than can be refunded on order ${err.channelOrderId}: ${(err.leftCents / 100).toFixed(2)} ${err.currencyCode}. Nothing was changed.`, code: 'OVER_REFUNDABLE', refundableCents: err.leftCents })
    }
    throw err
  }
}

/**
 * Amazon's own money records close the open refunds of orders we ship. One record closes one refund, the oldest first;
 * a record from before the buyer asked belongs to something else. The amount stays the one a person decided: Amazon's
 * record can hold the price without its tax.
 *
 * A refund that Amazon's returns report showed (AMAZON_REPORT) gets the day of its record: the numbers of the day and the last day of
 * a SAFE-T claim stand on it. Without this a first read put the refunds of 45 days on one day.
 */
export async function settleAmazonRefundsFromRecords(): Promise<{ open: number; settled: number; dated: number; closed: number }> {
  const open = await prisma.refund.findMany({
    where: { channelStatus: { in: [...TO_BE_PAID_STATUSES] }, return: { channel: 'AMAZON', isFbaReturn: false, orderId: { not: null }, refunds: { none: { channelStatus: 'POSTED' } } } },
    orderBy: { createdAt: 'asc' },
    select: { id: true, returnId: true, amountCents: true, currencyCode: true, return: { select: { orderId: true, createdAt: true, requestedAt: true } } },
  })
  const counters = { open: open.length, settled: 0, dated: 0, closed: 0 }
  const recordsOf = (attempts: Array<{ rawResponse: unknown }>) => attempts.flatMap((a) => { const raw = a.rawResponse as { financialTransactionId?: string; financialTransactionIds?: string[] } | null; return [raw?.financialTransactionId, ...(raw?.financialTransactionIds ?? [])].filter((id): id is string => !!id) })
  const recordOf = (attempts: Array<{ rawResponse: unknown }>) => recordsOf(attempts)[0]
  // Amazon writes its record within days: after that nobody waits for it any more.
  const undated = (await prisma.refund.findMany({
    where: { channelStatus: 'POSTED', confirmedHow: 'AMAZON_REPORT', confirmedAt: { gte: new Date(Date.now() - 60 * 86_400_000) }, return: { channel: 'AMAZON', isFbaReturn: false, orderId: { not: null } } },
    select: { return: { select: { orderId: true } }, attempts: { select: { rawResponse: true } } },
  })).filter((r) => !recordOf(r.attempts))
  const orderIds = [...new Set([...open, ...undated].map((r) => r.return.orderId!))]
  for (const orderId of orderIds) {
    const [records, paid] = await Promise.all([
      prisma.financialTransaction.findMany({ where: { orderId, transactionType: 'Refund' }, orderBy: { transactionDate: 'asc' }, select: { id: true, transactionDate: true, amount: true, currencyCode: true } }),
      prisma.refund.findMany({ where: { return: { orderId }, channelStatus: 'POSTED' }, orderBy: { createdAt: 'asc' }, select: { id: true, returnId: true, confirmedHow: true, channelPostedAt: true, attempts: { select: { rawResponse: true } }, return: { select: { createdAt: true, requestedAt: true } } } }),
    ])
    const used = new Set(paid.flatMap((r) => recordsOf(r.attempts)))
    const free = records.filter((record) => !used.has(record.id))
    const canBelong = (record: { transactionDate: Date }, ret: { createdAt: Date; requestedAt: Date | null }) => record.transactionDate.getTime() >= (ret.requestedAt ?? ret.createdAt).getTime() - 86_400_000
    /** Take the first record that can belong to this return: not older than the day the buyer told us (one day of slack). */
    const take = (ret: { createdAt: Date; requestedAt: Date | null }) => {
      const i = free.findIndex((record) => canBelong(record, ret))
      return i < 0 ? null : free.splice(i, 1)[0]
    }
    // A refund a person confirmed has its record too, once Amazon writes it: it is not free for another refund.
    for (const refund of paid) {
      if (recordOf(refund.attempts)) continue
      const record = take(refund.return)
      if (refund.confirmedHow !== 'AMAZON_REPORT') continue
      // Two parcels, one payment: the second one has no record of its own, but its day is known.
      const day = record ?? records.filter((r) => canBelong(r, refund.return)).at(-1)
      if (day && await putDay(refund, day.transactionDate, record?.id ?? null)) counters.dated++
    }
    for (const refund of open.filter((r) => r.return.orderId === orderId)) {
      const record = take(refund.return)
      if (!record) continue
      const marked = await markPaid(refund.returnId, {
        how: 'AMAZON_RECORD', at: record.transactionDate,
        detail: { financialTransactionId: record.id, amazonAmount: String(record.amount), amazonCurrency: record.currencyCode },
      }, { refundId: refund.id })
      if (marked.result === 'confirmed') counters.settled++
    }
  }
  // After the refunds above: their records are not free any more.
  counters.closed = await closeWhatAmazonPaid()
  if (counters.settled || counters.dated || counters.closed) logger.info('refund settle: closed or dated by Amazon\'s money records', counters)
  return counters
}

/**
 * Amazon pays buyers by itself also when we ship, and then nobody here made a refund: the return waited for its money for ever, and a
 * person could pay it a second time. When Amazon's list shows all that is to pay, the return is closed with the day of that list. Not
 * all of it: the return stays open, and its row asks for the rest alone (desk/facts.ts, paidThereCents).
 *
 * No credit note number (the return was refunded at the channel, not from Nexus) and no word to the buyer.
 */
async function closeWhatAmazonPaid(): Promise<number> {
  const { readDesk } = await import('../returns/desk/facts.js')
  const { desks } = await readDesk({
    AND: [{ channel: 'AMAZON', isFbaReturn: false, closedAt: null, order: { financialTransactions: { some: { transactionType: 'Refund' } } }, refunds: { none: { channelStatus: { in: [...ACTIVE_REFUND_STATUSES] } } } }, moneyWhere('open')],
  }, { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 1_000 })
  const orders = new Map<string, typeof desks>()
  for (const desk of desks) if (desk.row.order) orders.set(desk.row.order.id, [...(orders.get(desk.row.order.id) ?? []), desk])
  let closed = 0
  for (const [orderId, waiting] of orders) {
    try {
      // Another return of this order waits too, and is not in this list (it is new, or a try stands open): nobody can say whose money it is.
      const left = waiting[0].left
      if (!left || left.waiting !== waiting.length || waiting.some((d) => !d.row.paid)) continue
      const from = new Date(Math.min(...waiting.map((d) => new Date(d.row.askedAt).getTime())) - 86_400_000)
      const there = left.nameless(from)
      // What is to pay for each, before what went back already is taken off.
      const due = waiting.map(({ amount }) => Math.max(0, amount.pieces.reduce((n, p) => n + p.cents, 0) + amount.firstShippingCents - amount.wayBackCents - amount.feeCents))
      const all = due.reduce((n, cents) => n + cents, 0)
      // Two cents: the VAT of an old record is worked out (refundable.ts, recordCents).
      if (there <= 0 || there < all - 2) continue
      const records = await prisma.financialTransaction.findMany({ where: { orderId, transactionType: 'Refund', transactionDate: { gte: from } }, orderBy: [{ transactionDate: 'asc' }, { id: 'asc' }], select: { id: true, transactionDate: true, amount: true, currencyCode: true } })
      const known = await prisma.refundAttempt.findMany({ where: { refund: { return: { orderId } } }, select: { rawResponse: true } })
      const free = records.filter((r) => !known.some((a) => JSON.stringify(a.rawResponse ?? '').includes(r.id)))
      if (!free.length) continue
      for (const [i, desk] of waiting.entries()) {
        // One record for one return, the oldest first; the last return holds all that are over.
        const own = free.filter((_, k) => Math.min(k, waiting.length - 1) === i)
        const last = own.at(-1) ?? free.at(-1)!
        const marked = await markPaid(desk.row.id, {
          how: 'AMAZON_RECORD', at: last.transactionDate, amountCents: due[i] + (i === 0 ? there - all : 0), currencyCode: desk.row.paid!.currency,
          detail: { financialTransactionIds: own.map((r) => r.id), amazonAmount: String(own.reduce((n, r) => n + Number(r.amount), 0)), amazonCurrency: last.currencyCode },
        })
        // What was to pay, so that a smaller sum later shows what is left (desk/pay.ts, restOf).
        if (marked.refundId && marked.result === 'recorded') { await prisma.refund.updateMany({ where: { id: marked.refundId }, data: { breakdown: { dueCents: due[i] } } }); closed++ }
      }
    } catch (error) {
      logger.error('refund settle: a return that Amazon paid could not be closed', { orderId, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return closed
}

/** The true day of a refund the returns report showed. `recordId` is kept with it: that record belongs to no other refund. */
async function putDay(refund: { id: string; returnId: string; channelPostedAt: Date | null }, at: Date, recordId: string | null): Promise<boolean> {
  const moves = refund.channelPostedAt?.getTime() !== at.getTime()
  if (!moves && !recordId) return false
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Return" WHERE id = ${refund.returnId} FOR UPDATE`
    const { count } = await tx.refund.updateMany({ where: { id: refund.id, channelStatus: 'POSTED', channelPostedAt: refund.channelPostedAt }, data: { channelPostedAt: at } })
    if (!count) return
    if (moves) await tx.return.update({ where: { id: refund.returnId }, data: { refundedAt: at, channelRefundedAt: at, version: { increment: 1 } } })
    if (!recordId) return
    // On the note of the proof, not as another try: nothing was tried.
    const proof = await tx.refundAttempt.findFirst({ where: { refundId: refund.id }, orderBy: { attemptedAt: 'desc' }, select: { id: true, rawResponse: true } })
    const known = { ...((proof?.rawResponse as Prisma.JsonObject | null) ?? { how: 'AMAZON_REPORT' }), at: at.toISOString(), financialTransactionId: recordId }
    if (proof) await tx.refundAttempt.update({ where: { id: proof.id }, data: { rawResponse: known } })
    else await tx.refundAttempt.create({ data: { refundId: refund.id, outcome: 'CONFIRMED', rawResponse: known } })
  })
  return moves
}

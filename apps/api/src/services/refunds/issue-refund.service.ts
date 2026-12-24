/**
 * MCP full control 07 O12 — a return's refund, moved out of routes/returns.routes.ts (POST /fulfillment/returns/:id/refund)
 * so the Returns page and Claude's `issue-refund` run the same code. It answers with a RouteAnswer, proven by
 * routes/return-actions-parity.vitest.test.ts and routes/return-refund-rules.vitest.test.ts.
 *
 * R5.1 — every try creates a Refund row and a RefundAttempt row; Return.refund* is a write-through cache. One refund at
 * a time per return: checked under the return's row lock, with a partial unique index underneath.
 *
 * What a refund can become (24 December 2026 — money is said to be paid only when it is):
 *   paid        the channel took it (eBay, Shopify), or a person recorded one made elsewhere ("Mark only").
 *   to be paid  Amazon orders we ship, Etsy, WooCommerce: Nexus sends nothing. The refund waits as MANUAL_REQUIRED, the
 *               return is NOT refunded, and settle-refund.service.ts closes it by proof.
 *   unknown     the channel gave no clear answer: money may have moved. Never sent again without a look at the channel
 *               (retry.service.ts → `resolveEarlierTry`).
 *   failed      a clear no. Nothing moved; it can be sent again.
 *
 * `sendRefund` is the one door to the channel, for the first try and for every later one: the same cap (what the order
 * paid less what went back, by Nexus or at the channel — refundable.ts), the same order lock, the same checks.
 */

import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { auditLogService } from '../audit-log.service.js'
import { AnswerReply, RouteAnswer, answered, type RouteLog } from '../../lib/route-answer.js'
import type { ReturnWho } from '../returns/return-actions.service.js'
import { channelMoneyPage, GOODS_NOT_HERE, goodsOf, goodsTimesToKeep, moneyOf, SWAP_STANDS, TO_BE_PAID_STATUSES } from '../returns/return-facts.js'
import { normalizeMarketplaceCode } from '../../utils/marketplace-code.js'
import { ACTIVE_REFUND_STATUSES, refundableOn, type Refundable } from './refundable.js'
import { afterMoneyMoved, askNoReview, confirmRefundPaid } from './settle-refund.service.js'
import { AMAZON_PAYS_WORDS, NO_ANSWER_WORDS, publishRefundToChannel, refundDryRunMessage, type RefundPublishResult } from './refund-publisher.service.js'

export { ACTIVE_REFUND_STATUSES, refundableOn, type Refundable } from './refundable.js'

const money = (cents: number, currency: string) => `${(cents / 100).toFixed(2)} ${currency}`

/** A refusal from inside the locked transaction: nothing was written, nothing was sent. */
class RefundRefused extends Error {
  constructor(readonly status: number, readonly body: Record<string, unknown>) {
    super(String(body.error))
  }
}

export interface RefundBody {
  /** The amount to refund, in cents. Required (or staged on Return.refundCents first). */
  refundCents?: number
  kind?: 'CASH' | 'STORE_CREDIT' | 'EXCHANGE'
  /** True when the refund was already issued in the channel's back office and Nexus only records it. */
  skipChannelPush?: boolean
  /** Channel-reason text override (eBay's `comment`, …). */
  reason?: string
  // RX.3 — per-line allocation + order-level fee breakdown. amountCents stays the NET moved to the buyer.
  perLineAmounts?: Record<string, number>
  grossCents?: number
  restockingFeeCents?: number
  returnShippingFeeCents?: number
}

/** A PENDING row this old did not get its answer written (the process stopped): nobody knows if the money moved. */
const SEND_TAKES_MINUTES = 5

/** Turn sends that died without an answer into "unknown", so nobody can send them again blindly. */
export async function noteLostSends(returnId?: string): Promise<number> {
  const lost = await prisma.refund.findMany({
    where: { ...(returnId ? { returnId } : {}), channelStatus: 'PENDING', createdAt: { lt: new Date(Date.now() - SEND_TAKES_MINUTES * 60_000) } },
    select: { id: true, returnId: true, channel: true },
  })
  for (const row of lost) {
    const words = NO_ANSWER_WORDS(channelName(row.channel))
    const changed = await prisma.refund.updateMany({ where: { id: row.id, channelStatus: 'PENDING' }, data: { channelStatus: 'UNKNOWN', channelError: words } })
    if (changed.count) await prisma.return.update({ where: { id: row.returnId }, data: { refundStatus: 'CHANNEL_UNKNOWN', channelRefundError: words, version: { increment: 1 } } })
  }
  return lost.length
}

export const channelName = (channel: string) => ({ EBAY: 'eBay', AMAZON: 'Amazon', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce' })[channel.toUpperCase()] ?? channel

export interface SendRefundInput {
  returnId: string
  amountCents: number
  kind: NonNullable<RefundBody['kind']>
  reason: string | null
  perLineAmounts: Record<string, number> | null
  notes: string | null
  actor: string | null
  who: ReturnWho
  /** Recorded only: the money went at the channel already. */
  skipChannelPush?: boolean
  /** What the channel shows as refunded on this order, when it was just asked. */
  seenAtChannelCents?: number
  /** An earlier try without a clear answer that a look at the channel proved unpaid: closed as failed in the same step. */
  replaces?: { refundId: string; words: string }
  /** The words of the audit line ("refund", "refund-retry-manual", …). */
  audit?: { action: string; metadata?: Record<string, unknown> }
}

/**
 * Send (or record) one refund of a return. Every check that protects money runs here, under the order's and the
 * return's row lock, whoever calls: two refunds of one order at the same moment are taken one after the other
 * (refund-cap-postgres.vitest.test.ts).
 */
export async function sendRefund(input: SendRefundInput, log: RouteLog): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  const { returnId: id, amountCents, who } = input
  const seen = await prisma.return.findUnique({ where: { id }, select: { orderId: true, refundCents: true, channel: true, rmaNumber: true } })
  if (!seen) return reply.code(404).send({ error: 'Return not found' })

  let refund: { id: string }
  let goodsHere = true
  try {
    refund = await prisma.$transaction(async (tx) => {
      if (seen.orderId) await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${seen.orderId} FOR UPDATE`
      await tx.$queryRaw`SELECT id FROM "Return" WHERE id = ${id} FOR UPDATE`
      const ret = await tx.return.findUniqueOrThrow({ where: { id }, include: { refunds: { select: { id: true, channelStatus: true } }, swaps: { select: { state: true } } } })
      goodsHere = goodsAreHere(ret)
      if (ret.status === 'REJECTED') throw new RefundRefused(409, { error: 'This return was rejected. Nothing was refunded.', code: 'RETURN_REJECTED' })
      const stands = noMoneyWhile(ret)
      if (stands) throw new RefundRefused(409, stands)
      if (input.replaces) await tx.refund.updateMany({ where: { id: input.replaces.refundId, channelStatus: 'UNKNOWN' }, data: { channelStatus: 'FAILED', channelError: input.replaces.words } })
      const active = ret.refunds.find((r) => r.id !== input.replaces?.refundId && (ACTIVE_REFUND_STATUSES as readonly string[]).includes(r.channelStatus))
      if (active) throw new RefundRefused(409, activeRefusal(active, ret.channel))
      if (seen.orderId) {
        const cap = await refundableOn(seen.orderId, tx, input.seenAtChannelCents)
        if (cap && amountCents > cap.leftCents) throw new RefundRefused(400, overRefundable(cap, amountCents))
      }
      // In the money of the order. A return made before 2 October 2026 says EUR whatever its order was paid in.
      const paidIn = seen.orderId ? (await tx.order.findUnique({ where: { id: seen.orderId }, select: { currencyCode: true } }))?.currencyCode : null
      const currencyCode = paidIn || ret.currencyCode || 'EUR'
      // Stage the cache so the channel publisher (which reads ret.refundCents) sees the amount we intend to issue.
      if (ret.refundCents !== amountCents || ret.currencyCode !== currencyCode) await tx.return.update({ where: { id }, data: { refundCents: amountCents, currencyCode } })
      return tx.refund.create({
        data: {
          returnId: id, amountCents, currencyCode, kind: input.kind, reason: input.reason,
          perLineAmounts: (input.perLineAmounts ?? undefined) as Prisma.InputJsonValue | undefined, notes: input.notes, channel: ret.channel,
          channelStatus: 'PENDING', actor: input.actor,
        },
        select: { id: true },
      })
    })
  } catch (err: any) {
    if (err instanceof RefundRefused) return reply.code(err.status).send(err.body)
    // The unique index under the lock (F1.1).
    if (err?.code === 'P2002') return reply.code(409).send({ error: 'A refund is already in progress for this return (concurrent attempt)', code: 'REFUND_IN_PROGRESS' })
    throw err
  }

  const base = { refundId: refund.id, returnId: id, orderId: seen.orderId, channel: seen.channel }
  const audit = (after: Record<string, unknown>, action = input.audit?.action ?? 'refund') => void auditLogService.write({ ...who, entityType: 'Return', entityId: id, action, after, metadata: input.audit?.metadata })
  /** The return as it is now, with the two facts and the money page: a page never has to guess. */
  const answerOf = async (updated: Record<string, unknown>, extra: Record<string, unknown>) => {
    const facts = await prisma.return.findUniqueOrThrow({ where: { id }, include: { refunds: { select: { channelStatus: true } }, swaps: { select: { state: true } } } })
    return { ...updated, refundId: refund.id, ...extra, goods: goodsOf(facts), money: moneyOf(facts), beforeGoods: !goodsHere }
  }

  // Recorded only: refunded in the channel's back office already. Refund POSTED, Return REFUNDED.
  if (input.skipChannelPush) {
    const now = new Date()
    await prisma.refundAttempt.create({ data: { refundId: refund.id, outcome: 'SKIPPED' } })
    await prisma.refund.update({ where: { id: refund.id }, data: { channelStatus: 'POSTED', channelPostedAt: now, confirmedHow: 'PERSON', confirmedAt: now, confirmedBy: who.userId } })
    const updated = await markReturnRefunded(id, { refundedAt: now })
    audit({ status: updated.status, refundId: refund.id, refundCents: amountCents, channelOutcome: 'SKIPPED' })
    // An exchange moves no money: it takes no credit note number.
    await afterMoneyMoved(log, { ...base, outcome: 'SKIPPED' }, seen.rmaNumber, input.kind !== 'EXCHANGE')
    return answered(await answerOf(updated, { channelOutcome: 'SKIPPED' }))
  }

  const t0 = Date.now()
  const sumPerLine = Object.values(input.perLineAmounts ?? {}).reduce((a, b) => a + b, 0)
  let publish: RefundPublishResult
  try {
    publish = await publishRefundToChannel({
      returnId: id,
      reasonText: input.reason ?? undefined,
      // Only line-level amounts that reconcile to the net total.
      ...(input.perLineAmounts && sumPerLine === amountCents ? { itemAmountsCents: input.perLineAmounts } : {}),
    })
  } catch (err) {
    // The publisher does not throw. If it ever does, nobody knows what the channel did.
    log.error({ err, refundId: refund.id }, 'refund publisher threw')
    publish = { outcome: 'UNKNOWN', error: NO_ANSWER_WORDS(channelName(seen.channel)) }
  }
  await prisma.refundAttempt.create({
    data: {
      refundId: refund.id, outcome: publish.outcome, channelRefundId: publish.channelRefundId ?? null, errorMessage: publish.error ?? null, durationMs: Date.now() - t0,
      // `clearNo`: this code saw the channel refuse it (rows written before could hold a timeout under FAILED).
      rawResponse: { outcome: publish.outcome, channelRefundId: publish.channelRefundId ?? null, channelMessage: publish.channelMessage ?? null, ...(publish.outcome === 'FAILED' ? { clearNo: true } : {}) } as Prisma.InputJsonValue,
    },
  })

  switch (publish.outcome) {
    // The channel's refund switch was turned off meanwhile: nothing moved, nothing stays recorded.
    case 'DRY_RUN': {
      await prisma.refund.delete({ where: { id: refund.id } })
      if (seen.refundCents !== amountCents) await prisma.return.update({ where: { id }, data: { refundCents: seen.refundCents } })
      return answered({ ...(await prisma.return.findUnique({ where: { id } })), refundId: null, channelOutcome: 'DRY_RUN', channelMessage: publish.channelMessage })
    }
    case 'FAILED':
    case 'UNKNOWN': {
      const unknown = publish.outcome === 'UNKNOWN'
      const words = publish.error ?? 'Unknown channel error'
      await prisma.refund.update({ where: { id: refund.id }, data: { channelStatus: unknown ? 'UNKNOWN' : 'FAILED', channelError: words } })
      const updated = await prisma.return.update({ where: { id }, data: { refundStatus: unknown ? 'CHANNEL_UNKNOWN' : 'CHANNEL_FAILED', channelRefundError: words, version: { increment: 1 } } })
      audit({ refundId: refund.id, refundStatus: updated.refundStatus, channelError: words, channelOutcome: publish.outcome }, input.audit?.action ?? (unknown ? 'refund-unknown' : 'refund-failed'))
      return reply.code(502).send(await answerOf(updated, { channelOutcome: publish.outcome, channelError: words, error: words, moneyPage: publish.moneyPage ?? null, ...(unknown ? { outcomeUnknown: true } : {}) }))
    }
    case 'OK_MANUAL_REQUIRED':
    case 'NOT_IMPLEMENTED': {
      // Nothing was paid: an open job, with its page, until settle-refund closes it.
      await prisma.refund.update({ where: { id: refund.id }, data: { channelStatus: 'MANUAL_REQUIRED' } })
      const updated = await prisma.return.update({ where: { id }, data: { refundStatus: 'CHANNEL_MANUAL', channelRefundError: null, version: { increment: 1 } } })
      audit({ status: updated.status, refundId: refund.id, refundCents: amountCents, channelOutcome: publish.outcome }, input.audit?.action ?? 'refund-to-be-paid')
      await askNoReview(log, seen.orderId, seen.rmaNumber)
      return answered(await answerOf(updated, { channelOutcome: publish.outcome, channelMessage: publish.channelMessage, moneyPage: publish.moneyPage ?? null }))
    }
    default: {
      const now = new Date()
      await prisma.refund.update({ where: { id: refund.id }, data: { channelStatus: 'POSTED', channelRefundId: publish.channelRefundId ?? null, channelPostedAt: now } })
      const updated = await markReturnRefunded(id, { refundedAt: now, channelRefundId: publish.channelRefundId ?? null, channelRefundedAt: now })
      audit({ status: updated.status, refundId: refund.id, refundCents: amountCents, channelOutcome: 'OK', channelRefundId: publish.channelRefundId })
      await afterMoneyMoved(log, { ...base, outcome: 'OK' }, seen.rmaNumber, true)
      return answered(await answerOf(updated, { channelOutcome: 'OK', channelMessage: publish.channelMessage, channelRefundId: publish.channelRefundId }))
    }
  }
}

const goodsAreHere = (row: Parameters<typeof goodsOf>[0]) => ![...GOODS_NOT_HERE, 'none'].includes(goodsOf(row))

/** The money is paid: REFUNDED, and the goods' own times are kept (the word replaces the goods step in `status`). */
async function markReturnRefunded(id: string, data: Prisma.ReturnUpdateInput) {
  const ret = await prisma.return.findUniqueOrThrow({ where: { id } })
  return prisma.return.update({
    where: { id },
    data: { ...goodsTimesToKeep(ret), status: 'REFUNDED', refundStatus: 'REFUNDED', channelRefundError: null, ...data, version: { increment: 1 } },
  })
}

function overRefundable(cap: Refundable, amountCents: number) {
  if (!cap.paidCents) return { error: `The channel sent no total for order ${cap.channelOrderId}, so Nexus does not know what the buyer paid. Read the order again, or pay it on the page of the channel. Nothing was refunded.`, code: 'NO_TOTAL', refundableCents: 0, paidCents: 0, refundedCents: cap.refundedCents }
  return {
    error: `Refund of ${money(amountCents, cap.currencyCode)} is more than is still refundable on order ${cap.channelOrderId}: ${money(cap.leftCents, cap.currencyCode)} (paid ${money(cap.paidCents, cap.currencyCode)}, refunded ${money(cap.refundedCents, cap.currencyCode)}). Nothing was refunded.`,
    code: 'OVER_REFUNDABLE',
    refundableCents: cap.leftCents,
    paidCents: cap.paidCents,
    refundedCents: cap.refundedCents,
  }
}

/** Closed without a payment, or another size goes out (then money AND goods would leave). Asked early, and again under the lock. */
function noMoneyWhile(ret: { closedAt: Date | null; swaps: Array<{ state: string }> }): { error: string; code: string } | null {
  if (ret.closedAt) return { error: 'This return was closed without a payment. Open it again first. Nothing was refunded.', code: 'RETURN_CLOSED' }
  return ret.swaps.some((s) => (SWAP_STANDS as readonly string[]).includes(s.state)) ? { error: 'Another size goes to this buyer, so no money goes back. Stop the swap first. Nothing was refunded.', code: 'SWAP_STANDS' } : null
}

/** Why a return with this refund takes no other one now. */
function activeRefusal(active: { id: string; channelStatus: string }, channel: string) {
  const refusal = { existingRefundId: active.id, existingRefundStatus: active.channelStatus }
  const name = channelName(channel)
  if ((TO_BE_PAID_STATUSES as readonly string[]).includes(active.channelStatus)) {
    return { ...refusal, error: `This refund waits to be paid on ${name}. Pay it there, then confirm it here. Nothing was sent.`, code: 'REFUND_TO_BE_PAID' }
  }
  if (active.channelStatus === 'UNKNOWN') {
    return { ...refusal, error: `${name} did not answer the first time. Check the order on ${name} before you send it again.`, code: 'REFUND_UNKNOWN' }
  }
  return { ...refusal, error: 'A refund is already in progress or completed for this return', code: active.channelStatus === 'POSTED' ? 'ALREADY_REFUNDED' : 'REFUND_IN_PROGRESS' }
}

/** POST /fulfillment/returns/:id/refund. `actor` is the signed-in person (a tool: its user). */
export async function issueRefund(id: string, body: RefundBody, actor: string | null, who: ReturnWho, log: RouteLog): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  try {
    await noteLostSends(id)
    // Resolve the Return so we know channel + currency.
    const ret = await prisma.return.findUnique({
      where: { id },
      select: {
        id: true, channel: true, refundCents: true, orderId: true, status: true, isFbaReturn: true,
        items: { select: { id: true } },
        order: { select: { fulfillmentMethod: true } },
        refunds: { select: { id: true, channelStatus: true }, orderBy: { createdAt: 'desc' } }, closedAt: true, swaps: { select: { state: true } },
      },
    })
    if (!ret) return reply.code(404).send({ error: 'Return not found' })

    const active = ret.refunds.find((r) => (ACTIVE_REFUND_STATUSES as readonly string[]).includes(r.channelStatus) && !(r.channelStatus === 'NOT_IMPLEMENTED' && ret.refunds.some((o) => o.channelStatus === 'POSTED')))
    // "Mark only" on a refund that waits = "I have paid it".
    if (active && body.skipChannelPush && [...TO_BE_PAID_STATUSES, 'UNKNOWN'].includes(active.channelStatus as 'UNKNOWN')) {
      return confirmRefundPaid(id, { amountCents: typeof body.refundCents === 'number' && body.refundCents > 0 ? body.refundCents : undefined }, who, log)
    }
    if (active) return reply.code(409).send(activeRefusal(active, ret.channel))
    // Store credit and an exchange are made outside Nexus: sent to the channel they would pay the buyer real money.
    if (body.kind && body.kind !== 'CASH' && !body.skipChannelPush) return reply.code(409).send({ error: `Nexus cannot make ${body.kind === 'EXCHANGE' ? 'an exchange' : 'store credit'}. Make it on ${channelName(ret.channel)}, then note it here. Nothing was sent.`, code: 'NOT_A_PAYMENT' })
    if (ret.status === 'REJECTED') return reply.code(409).send({ error: 'This return was rejected. Nothing was refunded.', code: 'RETURN_REJECTED' })
    const stands = noMoneyWhile(ret)
    if (stands) return reply.code(409).send(stands)
    if (!body.skipChannelPush && (ret.isFbaReturn || (ret.channel === 'AMAZON' && /^(FBA|AFN)$/i.test(ret.order?.fulfillmentMethod?.trim() ?? '')))) {
      return reply.code(409).send({ error: AMAZON_PAYS_WORDS, code: 'AMAZON_REFUNDS' })
    }

    // The amount: the body's, else the one staged on Return.refundCents.
    const amountCents = typeof body.refundCents === 'number' && body.refundCents > 0
      ? Math.round(body.refundCents)
      : ret.refundCents
    if (!amountCents || amountCents <= 0) {
      return reply.code(400).send({ error: 'refundCents required (or stage on Return first)' })
    }

    // RX.3 — validate + normalise the per-line allocation. It is forwarded to the channel only when it sums exactly
    // to the net amount, so a channel push can never disagree with the total marked refunded.
    let perLineAmounts: Record<string, number> | null = null
    if (body.perLineAmounts && typeof body.perLineAmounts === 'object') {
      const validIds = new Set(ret.items.map((i) => i.id))
      const norm: Record<string, number> = {}
      for (const [k, v] of Object.entries(body.perLineAmounts)) {
        if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) continue
        if (!validIds.has(k)) {
          return reply.code(400).send({ error: `perLineAmounts references unknown return item ${k}` })
        }
        norm[k] = Math.round(v)
      }
      if (Object.keys(norm).length) perLineAmounts = norm
    }

    // A channel whose refund switch is off: a dry run moves no money, so nothing is recorded and the return stays as it
    // was (2026-10-02, 100 % honest UI). Recording one done elsewhere (skipChannelPush) is not a dry run.
    const dryRun = body.skipChannelPush ? null : refundDryRunMessage(ret.channel)
    if (dryRun) {
      const unchanged = await prisma.return.findUnique({ where: { id } })
      return answered({ ...unchanged, refundId: null, channelOutcome: 'DRY_RUN', channelMessage: dryRun })
    }

    // Look at the channel before anything is sent. After an earlier try it decides (found = paid, not readable = no);
    // before the first try it only makes the cap true: money the channel shows as refunded counts.
    let seenAtChannelCents = 0
    if (!body.skipChannelPush && ret.orderId) {
      const { resolveEarlierTry } = await import('./retry.service.js')
      const earlier = await resolveEarlierTry(id, who, log)
      if (earlier.done) return earlier.done
      seenAtChannelCents = earlier.seenAtChannelCents
    }

    // RX.3 — fee breakdown note for the fiscal/audit trail. The net (amountCents) is authoritative.
    const feeParts: string[] = []
    const c = (cents: number) => `€${(cents / 100).toFixed(2)}`
    if (typeof body.grossCents === 'number' && body.grossCents > amountCents) feeParts.push(`gross ${c(body.grossCents)}`)
    if (typeof body.restockingFeeCents === 'number' && body.restockingFeeCents > 0) feeParts.push(`restocking −${c(body.restockingFeeCents)}`)
    if (typeof body.returnShippingFeeCents === 'number' && body.returnShippingFeeCents > 0) feeParts.push(`return shipping −${c(body.returnShippingFeeCents)}`)
    const feeNote = feeParts.length ? `Net ${c(amountCents)} (${feeParts.join(', ')})` : null

    return await sendRefund({
      returnId: id, amountCents, kind: body.kind ?? 'CASH', reason: body.reason ?? null, perLineAmounts, notes: feeNote, actor, who,
      skipChannelPush: body.skipChannelPush, seenAtChannelCents,
    }, log)
  } catch (error: any) {
    return reply.code(500).send({ error: error?.message ?? String(error) })
  }
}

/** Where a person pays or checks the refund of this return on its channel. */
export const moneyPageOfReturn = (ret: { channel: string; marketplace: string | null; order?: { channelOrderId: string | null; marketplace?: string | null } | null }) =>
  channelMoneyPage({ channel: ret.channel, marketplace: normalizeMarketplaceCode(ret.marketplace ?? ret.order?.marketplace, 'IT'), channelOrderId: ret.order?.channelOrderId })

/**
 * Messages › Automatic — the runs: one row per order and kind of message, the queue AND the log. What stops one, and how a
 * run follows its message once a person (or a channel) has decided.
 *
 *   stopRuns     planned messages and drafts nobody touched go away; the parcels that waited for them ship as ordered. A
 *                draft a person wrote in stays in its chat. A message on its way is let go: nobody can take it back.
 *   settleRuns   every 2 minutes: sent, refused by the channel, not sent in time, answered, "no answer: tell me". It only
 *                writes the log. An answer of a buyer changes no order, no parcel and no stock.
 *
 * Every step is one conditional update, so two runners at once, or one that died in the middle, end the same.
 */
import type { Prisma } from '@prisma/client'
import type { RuleKind } from '@nexus/shared/messages'
import { readSizeAnswer } from '@nexus/shared/size-answer'
import prisma from '../../../db.js'
import { threadChanged } from '../../message-events.service.js'
import { ASKED_KINDS, endOrderWait, waitOf, WAIT_SELECT } from '../../fulfillment/order-wait.js'
import { sizeOfVariant } from '../../reviews/review-fit.js'
import { NOTICE } from '../thread-facts.js'
import { recount } from '../thread-store.js'
import { CANCEL_ASKED_WORDS, overOf, type NoReason } from './decide.js'
import { baseFacts, ORDER_FACTS_SELECT } from './facts.js'

type Tx = Prisma.TransactionClient
export const ENGINE = 'message-rules'
export const RELEASED = 'Somebody released the parcel: it ships as ordered.'
/** What the pack station reads while the parcel waits. */
export const WAIT_REASON: Record<string, { draft: string; sent: string }> = {
  SIZE_CHECK: { draft: 'The size question to the buyer is a draft: send it, or release the parcel', sent: 'We asked the buyer if the size is right' },
  ADDRESS_CHECK: { draft: 'The address question to the buyer is a draft: send it, or release the parcel', sent: 'We asked the buyer for the address' },
}
const lockThread = (tx: Tx, id: string) => tx.$queryRaw`SELECT id FROM "BuyerThread" WHERE id = ${id} FOR UPDATE`

export interface StopWhy { reason: NoReason; words: string; actor: string; state?: 'SKIPPED' | 'REFUSED' }
/**
 * Ends one run that has not gone out; true = it was stopped now. Message, wait and log change together. It takes the chat
 * and then the run, as Send, "Do not send" and the runner do: a draft that is being written at this moment is seen, and
 * goes too. A message a person sent stays a sent one, also in its 10 seconds.
 */
export async function stopRun(runId: string, why: StopWhy): Promise<boolean> {
  for (let round = 0; round < 5; round++) {
    const answer = await prisma.$transaction(async (tx): Promise<{ again?: boolean; threadId?: string | null } | null> => {
      const seen = await tx.messageRuleRun.findUnique({ where: { id: runId }, select: { threadId: true } })
      if (seen?.threadId) await lockThread(tx, seen.threadId)
      const [run] = await tx.$queryRaw<{ orderId: string; threadId: string | null; state: string }[]>`SELECT "orderId", "threadId", state FROM "MessageRuleRun" WHERE id = ${runId} FOR UPDATE`
      if (!run || !['PLANNED', 'DRAFT'].includes(run.state)) return null
      if (run.threadId !== seen?.threadId) return { again: true }
      const message = await tx.buyerMessage.findFirst({ where: { runId, deletedAt: null }, orderBy: { createdAt: 'desc' }, select: { id: true, status: true, savedByUserId: true, sentByUserId: true } })
      if (message && ['SENDING', 'SENT', 'UNKNOWN'].includes(message.status)) return null
      if (message?.status === 'QUEUED') {
        if (message.sentByUserId) return null
        // One that goes by itself is taken back while its 10 seconds run; the sender claims it the same way, so one of the two wins.
        const back = await tx.$queryRaw<{ id: string }[]>`UPDATE "BuyerMessage" SET status = 'DRAFT', "sendAfter" = NULL, "sendKey" = NULL, "updatedAt" = (clock_timestamp() AT TIME ZONE 'UTC') WHERE id = ${message.id} AND status = 'QUEUED' RETURNING id`
        if (!back.length) return null
      }
      await tx.messageRuleRun.update({ where: { id: runId }, data: { state: why.state ?? 'SKIPPED', reason: why.reason, reasonWords: why.words } })
      if (message && ['DRAFT', 'QUEUED'].includes(message.status) && !message.savedByUserId) await tx.buyerMessage.deleteMany({ where: { id: message.id, status: 'DRAFT' } })
      await endOrderWait(tx, { orderId: run.orderId, runId, actor: why.actor, why: why.words })
      if (run.threadId) await recount(tx, run.threadId)
      return { threadId: run.threadId }
    })
    if (!answer) return false
    if (answer.again) continue
    if (answer.threadId) threadChanged(answer.threadId)
    return true
  }
  return false
}

/** Stops what has not gone out yet: all of it, or one rule's. Answers how many. */
export async function stopRuns(which: { ruleId?: string }, why: StopWhy): Promise<number> {
  const runs = await prisma.messageRuleRun.findMany({ where: { state: { in: ['PLANNED', 'DRAFT'] }, ...(which.ruleId ? { ruleId: which.ruleId } : {}) }, select: { id: true } })
  let stopped = 0
  for (const run of runs) if (await stopRun(run.id, why)) stopped++
  return stopped
}

export interface RunMessage { status: string; error: string | null; errorCode: string | null }
/** What a run is once its message was decided; null = nothing new. PURE: the page shows it at once, the job writes it down. */
export function runAfter(state: string, message: RunMessage | null): { state: 'SENT' | 'REFUSED'; reason: NoReason | null; words: string | null } | null {
  if (!message || state === 'SKIPPED') return null
  if (message.status === 'SENT') return state === 'SENT' ? null : { state: 'SENT', reason: null, words: null }
  if (state === 'REFUSED') return null
  if (message.status === 'SUPPRESSED') return { state: 'REFUSED', reason: 'OPTED_OUT', words: 'This buyer does not want messages. It ships as ordered.' }
  // Our own switches and a press that broke are no "no" of the channel: a person can press again.
  if (message.status === 'FAILED' && !['BROKE', 'ACTION', 'ROUTE_CHANGED', 'SENDING_OFF'].includes(message.errorCode ?? '')) return { state: 'REFUSED', reason: 'REFUSED', words: message.error ?? 'The channel refused it.' }
  return null
}

const PRODUCT_SIZE = { select: { parentId: true, variantAttributes: true, categoryAttributes: true } } as const

export async function settleRuns(now = new Date()): Promise<{ sent: number; refused: number; late: number; answered: number; told: number }> {
  const done = { sent: 0, refused: 0, late: 0, answered: 0, told: 0 }
  // 1. Messages that were decided since: sent, or refused by the channel. A REFUSED one that went out after all is SENT.
  const open = await prisma.messageRuleRun.findMany({ where: { state: { in: ['PLANNED', 'DRAFT', 'REFUSED'] }, messages: { some: { status: { in: ['SENT', 'FAILED', 'SUPPRESSED'] } } } }, take: 500, select: { id: true, state: true, kind: true, orderId: true, threadId: true, messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { status: true, error: true, errorCode: true } } } })
  for (const run of open) {
    const next = runAfter(run.state, run.messages[0] ?? null)
    if (!next) continue
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.messageRuleRun.updateMany({ where: { id: run.id, state: run.state }, data: { state: next.state, reason: next.reason, reasonWords: next.words } })
      if (!count) return
      if (next.state === 'REFUSED') { done.refused++; await endOrderWait(tx, { orderId: run.orderId, runId: run.id, actor: ENGINE, why: next.words ?? 'refused' }); return }
      done.sent++
      if (WAIT_REASON[run.kind]) await tx.order.updateMany({ where: { id: run.orderId, shipSnoozeRunId: run.id }, data: { shipSnoozeReason: WAIT_REASON[run.kind].sent } })
    })
  }
  // 2. A draft nobody sent in time: the words "answer until …" are past, so it goes and the log says why.
  const late = await prisma.messageRuleRun.findMany({ where: { state: { in: ['PLANNED', 'DRAFT'] }, lastMoment: { lte: now } }, take: 500, select: { id: true, messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { status: true } } } })
  for (const run of late) {
    const off = run.messages[0]?.status === 'DRY_RUN'
    if (await stopRun(run.id, { ...(off ? { reason: 'SENDING_OFF', words: 'Not sent: sending was off. It ships as ordered.' } : { reason: 'NOT_SENT_IN_TIME', words: 'Nobody sent it in time. It ships as ordered.' }), actor: ENGINE })) done.late++
  }
  // 3. The buyer answered: the log says what they wrote, by the word rules alone. A person decides what follows.
  const asked = await prisma.messageRuleRun.findMany({
    where: { state: 'SENT', answeredAt: null, thread: { lastInAt: { not: null } } }, take: 500,
    select: { id: true, kind: true, orderItemId: true, threadId: true, messageId: true, updatedAt: true, messages: { where: { status: 'SENT' }, orderBy: { createdAt: 'desc' }, take: 1, select: { sentAt: true } }, order: { select: { items: { select: { id: true, productId: true, product: PRODUCT_SIZE } } } } },
  })
  for (const run of asked) {
    // Two orders in one question (same-buyer.ts): the message is the other run's, and "la L" may mean either order.
    const several = !!run.messageId && (await prisma.messageRuleRun.count({ where: { messageId: run.messageId, state: { in: ['DRAFT', 'SENT'] } } })) > 1
    const since = run.messages[0]?.sentAt ?? (several ? (await prisma.buyerMessage.findUnique({ where: { id: run.messageId! }, select: { sentAt: true } }))?.sentAt : null) ?? run.updatedAt
    const reply = await prisma.buyerMessage.findFirst({ where: { threadId: run.threadId, direction: 'IN', via: { not: NOTICE }, deletedAt: null, OR: [{ channelAt: { gte: since } }, { channelAt: null, createdAt: { gte: since } }] }, orderBy: { createdAt: 'asc' }, select: { body: true, language: true, channelAt: true, createdAt: true } })
    if (!reply) continue
    const read = several ? { kind: 'UNCLEAR' as const, size: null } : run.kind === 'SIZE_CHECK' ? await answerOf(run.order.items, run.orderItemId, reply) : null
    const { count } = await prisma.messageRuleRun.updateMany({ where: { id: run.id, answeredAt: null }, data: { answeredAt: reply.channelAt ?? reply.createdAt, ...(read ? { answer: read.kind === 'QUESTION' ? 'UNCLEAR' : read.kind, answerSize: read.size ?? null } : {}) } })
    done.answered += count
  }
  // 4. No answer until the end of the wait. "Tell me" puts the chat on top once; else it ships as ordered, as the page says.
  const silent = await prisma.messageRuleRun.findMany({ where: { state: 'SENT', answeredAt: null, reason: null, waitUntil: { lte: now }, rule: { onSilence: 'TELL_ME' } }, take: 200, select: { id: true, threadId: true } })
  for (const run of silent) {
    await prisma.$transaction(async (tx) => {
      if (run.threadId) await lockThread(tx, run.threadId)
      const { count } = await tx.messageRuleRun.updateMany({ where: { id: run.id, reason: null }, data: { reason: 'NO_ANSWER', reasonWords: 'No answer. The chat stands in “To answer”.' } })
      if (!count || !run.threadId) return
      done.told++
      await recount(tx, run.threadId, { state: 'TO_ANSWER', doneAt: null, doneBy: null, doneAs: null, snoozedUntil: null })
    })
    if (run.threadId) threadChanged(run.threadId)
  }
  // 5. Somebody released the parcel while the question was still a draft: "answer until …" is not true any more.
  const drafts = await prisma.messageRuleRun.findMany({ where: { state: { in: ['PLANNED', 'DRAFT'] }, waitUntil: { gt: now } }, take: 1000, select: { id: true, order: { select: { ...WAIT_SELECT, shipSnoozeRunId: true } } } })
  // A cancel is asked: the buyer must not get a question about an order that may be gone. (Any kind, also one without a wait.)
  const gone = await prisma.messageRuleRun.findMany({ where: { state: { in: ['PLANNED', 'DRAFT'] }, order: { cancelOpen: { not: null } } }, take: 1000, select: { id: true } })
  for (const run of gone) await stopRun(run.id, { reason: 'CANCEL_OPEN', words: CANCEL_ASKED_WORDS, actor: ENGINE })
  // A ready draft whose order went on without it: cancelled, left, a label, a return. (A planned one is asked again before it is written.)
  const ready = await prisma.messageRuleRun.findMany({ where: { state: 'DRAFT', order: { cancelOpen: null } }, orderBy: { id: 'asc' }, take: 1000, select: { id: true, kind: true, order: { select: ORDER_FACTS_SELECT } } })
  for (const run of ready) {
    const over = overOf(run.kind as RuleKind, baseFacts(run.order, now))
    if (over) await stopRun(run.id, { ...over, actor: ENGINE })
  }
  for (const run of drafts) if (run.order.shipSnoozeRunId !== run.id || !waitOf(run.order, now)) await stopRun(run.id, { reason: 'PUT_ASIDE', words: RELEASED, actor: ENGINE })
  // 6. The safety net: a wait whose question is gone holds no parcel.
  const waiting = await prisma.order.findMany({ where: { shipSnoozeKind: { in: [...ASKED_KINDS] }, shipSnoozedUntil: { gt: now }, shipSnoozeRunId: { not: null } }, take: 1000, select: { id: true, shipSnoozeRunId: true } })
  const alive = new Set((waiting.length ? await prisma.messageRuleRun.findMany({ where: { id: { in: waiting.map((o) => o.shipSnoozeRunId!) }, state: { in: ['PLANNED', 'DRAFT', 'SENT'] } }, select: { id: true } }) : []).map((r) => r.id))
  for (const order of waiting) if (!alive.has(order.shipSnoozeRunId!)) await prisma.$transaction((tx) => endOrderWait(tx, { orderId: order.id, runId: order.shipSnoozeRunId!, actor: ENGINE, why: 'its question is gone' }))
  return done
}

/** The sizes this product has, for the word rules: an answer may name one the buyer did not order. */
async function answerOf(items: { id: string; productId: string | null; product: { parentId: string | null; variantAttributes: unknown; categoryAttributes: unknown } | null }[], itemId: string | null, reply: { body: string; language: string }) {
  const line = items.find((i) => i.id === itemId) ?? items[0]
  if (!line?.product) return null
  const family = line.product.parentId ? await prisma.product.findMany({ where: { parentId: line.product.parentId, deletedAt: null }, select: { variantAttributes: true, categoryAttributes: true } }) : [line.product]
  const sizes = [...new Set(family.flatMap((p) => sizeOfVariant(p) ?? []))]
  const ordered = items.filter((i) => i.product && (i.product.parentId ?? i.productId) === (line.product!.parentId ?? line.productId)).flatMap((i) => sizeOfVariant(i.product!) ?? [])
  return sizes.length && ordered.length ? readSizeAnswer({ text: reply.body, language: reply.language, ordered: [...new Set(ordered)], sizes }) : null
}

/** Messages › Automatic — what a person does with one line of the log: send its draft, or stop it. */
import { blockOf } from '@nexus/shared/message-check'
import type { RuleKind } from '@nexus/shared/messages'
import prisma from '../../../db.js'
import { loadPanelOrder } from '../order-panel.js'
import { checkText, deleteDraft, queueSend, sendAgain, type Queued } from '../send.service.js'
import { MessageRefusal, refuse } from '../refusal.js'
import { NOTICE } from '../thread-facts.js'
import { composerFor, readThreadRow } from '../thread-read.js'
import { CANCEL_ASKED_WORDS, overOf } from './decide.js'
import { baseFacts, ORDER_FACTS_SELECT } from './facts.js'
import { stopRun } from './run-store.js'

/** The draft of one line, when a person may send it now; else the reason. */
export async function readyRun(runId: string, now = new Date()) {
  const run = await prisma.messageRuleRun.findFirst({ where: { id: runId }, select: { state: true, kind: true, threadId: true, messageId: true, lastMoment: true, order: { select: ORDER_FACTS_SELECT }, messages: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 1, select: { id: true, status: true, body: true, bodyEn: true, language: true, savedByUserId: true } } } })
  const message = run?.messages[0]
  if (run?.state === 'DRAFT' && run.messageId && !message) return refuse('HELD', 'This order stands in the question about another order of the same buyer. Send that one: it asks for both.')
  if (!run || !run.threadId || !message) return refuse('NOT_FOUND', 'This message is not there any more.')
  if (run.state !== 'DRAFT') refuse('TOO_LATE', run.state === 'SENT' ? 'It was sent already.' : 'This message was stopped.')
  if (run.lastMoment && run.lastMoment <= now) refuse('TOO_LATE', 'Too late for this question: the parcel ships as ordered.')
  if (run.order.cancelOpen) refuse('HELD', `${CANCEL_ASKED_WORDS} Wait for the answer.`)
  const over = overOf(run.kind as RuleKind, baseFacts(run.order, now))
  if (over) refuse('TOO_LATE', `${over.words} Nothing was sent.`)
  return { threadId: run.threadId, order: run.order, message }
}

/** Why this draft cannot reach its buyer now, in words; null = it can. The press itself is judged once more (queueSend). Nothing is written. */
export async function sendProblem(runId: string, now = new Date()): Promise<string | null> {
  try {
    const { threadId, message } = await readyRun(runId, now)
    if (['QUEUED', 'SENDING'].includes(message.status)) return 'It is on its way already.'
    if (message.status === 'UNKNOWN') return 'Nexus is not sure whether it went out. A person looks at the chat first.'
    const thread = await readThreadRow(threadId)
    if (!thread || thread.deletedAt) return 'Its chat is not here any more.'
    const composer = await composerFor(thread, await loadPanelOrder(thread.orderId), now)
    if (composer.held) return composer.held
    if (!composer.live) return 'Nobody can send this from Nexus. Copy the words in the chat.'
    // A question that nobody asked for must not go over a buyer who wrote: queueSend refuses it as "the buyer wrote again".
    if (await prisma.buyerMessage.count({ where: { threadId, direction: 'IN', via: { not: NOTICE }, deletedAt: null } })) return 'The buyer wrote in this chat. Read it, then answer there.'
    return blockOf(checkText({ text: message.body, route: composer.route, language: composer.language, proactive: !thread.lastInAt, keep: composer.keep }))?.words ?? null
  } catch (error) {
    if (error instanceof MessageRefusal) return error.message
    throw error
  }
}

/** "Send" beside a draft: the same door as the write box, with its checks, its locks and its 10 seconds. `text` = only while the draft says exactly this. */
export async function sendRun(runId: string, ctx: { actor: string | null; sendKey: string; /** The approval of Claude it belongs to. */ approvalId?: string | null }, now = new Date(), text?: string): Promise<Queued & { threadId: string }> {
  const { threadId, message } = await readyRun(runId, now)
  if (text !== undefined && message.body !== text) refuse('VERSION', 'The words of this draft changed since they were read. Read it again.')
  const context = { ...ctx, via: 'rule' as const, runId }
  const queued = message.status === 'DRAFT' ? await queueSend(threadId, { text: message.body, textEn: message.bodyEn, language: message.language, draftId: message.id, seenMessageId: null }, context) : await sendAgain(message.id, { seenMessageId: null }, context)
  return { ...queued, threadId }
}

/** "Stop": nothing goes to this buyer, and the parcel ships as ordered. */
export async function stopOne(runId: string, actor: string): Promise<void> {
  const run = await prisma.messageRuleRun.findFirst({ where: { id: runId }, select: { state: true, threadId: true, messages: { where: { status: 'DRAFT', deletedAt: null }, take: 1, select: { id: true } } } })
  if (!run) return refuse('NOT_FOUND', 'This message is not there any more.')
  // A draft goes the way "Delete draft" in the chat goes, also when a person wrote in it: they press it here themselves.
  if (run.state === 'DRAFT' && run.threadId && run.messages[0]) return deleteDraft(run.threadId, run.messages[0].id, actor)
  if (!(await stopRun(runId, { reason: 'STOPPED', words: 'You stopped it. It ships as ordered.', actor }))) refuse('TOO_LATE')
}

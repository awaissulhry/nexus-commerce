/** Messages › Automatic — what a person does with one line of the log: send its draft, or stop it. */
import type { RuleKind } from '@nexus/shared/messages'
import prisma from '../../../db.js'
import { deleteDraft, queueSend, sendAgain, type Queued } from '../send.service.js'
import { refuse } from '../refusal.js'
import { CANCEL_ASKED_WORDS, overOf } from './decide.js'
import { baseFacts, ORDER_FACTS_SELECT } from './facts.js'
import { stopRun } from './run-store.js'

/** "Send" beside a draft: the same door as the write box, with its checks, its locks and its 10 seconds. */
export async function sendRun(runId: string, ctx: { actor: string | null; sendKey: string }, now = new Date()): Promise<Queued & { threadId: string }> {
  const run = await prisma.messageRuleRun.findFirst({ where: { id: runId }, select: { state: true, kind: true, threadId: true, messageId: true, lastMoment: true, order: { select: ORDER_FACTS_SELECT }, messages: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 1, select: { id: true, status: true, body: true, bodyEn: true, language: true } } } })
  const message = run?.messages[0]
  if (run?.state === 'DRAFT' && run.messageId && !message) return refuse('HELD', 'This order stands in the question about another order of the same buyer. Send that one: it asks for both.')
  if (!run || !run.threadId || !message) return refuse('NOT_FOUND', 'This message is not there any more.')
  if (run.state !== 'DRAFT') refuse('TOO_LATE', run.state === 'SENT' ? 'It was sent already.' : 'This message was stopped.')
  if (run.lastMoment && run.lastMoment <= now) refuse('TOO_LATE', 'Too late for this question: the parcel ships as ordered.')
  if (run.order.cancelOpen) refuse('HELD', `${CANCEL_ASKED_WORDS} Wait for the answer.`)
  const over = overOf(run.kind as RuleKind, baseFacts(run.order, now))
  if (over) refuse('TOO_LATE', `${over.words} Nothing was sent.`)
  const context = { ...ctx, via: 'rule' as const, runId }
  const queued = message.status === 'DRAFT' ? await queueSend(run.threadId, { text: message.body, textEn: message.bodyEn, language: message.language, draftId: message.id, seenMessageId: null }, context) : await sendAgain(message.id, { seenMessageId: null }, context)
  return { ...queued, threadId: run.threadId }
}

/** "Stop": nothing goes to this buyer, and the parcel ships as ordered. */
export async function stopOne(runId: string, actor: string): Promise<void> {
  const run = await prisma.messageRuleRun.findFirst({ where: { id: runId }, select: { state: true, threadId: true, messages: { where: { status: 'DRAFT', deletedAt: null }, take: 1, select: { id: true } } } })
  if (!run) return refuse('NOT_FOUND', 'This message is not there any more.')
  // A draft goes the way "Delete draft" in the chat goes, also when a person wrote in it: they press it here themselves.
  if (run.state === 'DRAFT' && run.threadId && run.messages[0]) return deleteDraft(run.threadId, run.messages[0].id, actor)
  if (!(await stopRun(runId, { reason: 'STOPPED', words: 'You stopped it. It ships as ordered.', actor }))) refuse('TOO_LATE')
}

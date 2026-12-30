/**
 * Messages — the ONE way a message of the Messages area leaves Nexus.
 *
 *   queueSend   a press on Send: the row is QUEUED and leaves 10 seconds later (database clock). Closing the page stops
 *               nothing. The same press twice (sendKey) is one row.
 *   undoSend    QUEUED → DRAFT while the 10 seconds run; after that 409 TOO_LATE. Undo and claim exclude each other in the
 *               database, so a message is never both taken back and sent.
 *   deliver     the worker's (or the minute tick's) claim: QUEUED → SENDING in one statement. Whoever changes the row owns
 *               the one call to the wire; everybody else gets nothing. An answer that never came is UNKNOWN, never sent again.
 *   sendAgain   a person's press on a message that surely did not go out.   resolveMessage   "it went out" / "it did not".
 *
 * A switch per channel stands before the wire, born Off (message-ways.ts). While it is off a press makes a DRY_RUN row at once ("Not
 * sent: sending is off") and nothing is called. What was queued BEFORE a person switched it on never leaves: it is a draft again.
 * A message that goes by itself (automation/runner.ts) is asked once more right before the wire: automation/gate.ts.
 * An answer of Claude in a chat (agents/tools/buyer-answer.tools.ts) goes this way too: `queueSend` with `atOnce`, then `deliver`. The 10 seconds
 * stood before it already (the window of its approval), it never leaves over a message of ours it did not see, and the same words never leave twice
 * in a day. Claude's NEW message about an order has its own door (comms/buyer-message.service.ts) and ends in the same `finishSend`.
 */
import { Prisma } from '@prisma/client'
import { ROUTE_RULES, checkMessage, type CheckIssue } from '@nexus/shared/message-check'
import { withoutPerson } from '@nexus/shared/message-privacy'
import type { MessageAction, MessageRoute, SendRequest } from '@nexus/shared/messages'
import { SIZE_STEP_IDS } from '@nexus/shared/size-steps'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { endOrderWait } from '../fulfillment/order-wait.js'
import { threadChanged } from '../message-events.service.js'
import { readNumberForBuyer } from '../orders/number-for-buyer.js'
import { ADAPTERS } from './adapters/index.js'
import type { OutgoingFile, OutgoingMessage } from './adapters/types.js'
import { forgetFiles } from './message-files.js'
import { readRouteState } from './message-ways.js'
import { cancelForBuyer, cancelProblem } from './order-cancel.js'
import { changeForBuyer, readChange, type CarriedChange } from './order-size.js'
import { loadPanelOrder, type PanelOrder } from './order-panel.js'
import { MessageRefusal, refuse } from './refusal.js'
import { finishSend, lockChatOf, settleThread } from './send-outcome.js'
import { confirmSize } from './size-card.js'
import { composerFor, COPIED, readThreadRow } from './thread-read.js'
import { NOTICE } from './thread-facts.js'
import { recount, usableEmail } from './thread-store.js'

export const UNDO_SECONDS = 10
/** A row in SENDING for longer than this lost its process: nobody knows whether the channel got it. */
export const STUCK_AFTER_MS = 5 * 60_000

/** `canCancel`, `canChange` = this person has the right to cancel or to change orders; not said = no (a rule never has it). */
export interface SendContext {
  actor: string | null; sendKey: string; via: 'app' | 'rule' | 'claude'; runId?: string | null; canCancel?: boolean; canChange?: boolean
  /** The approval of Claude this message belongs to. */
  approvalId?: string | null
  /** No 10 seconds: the caller calls `deliver` itself. If it dies before that, the minute tick carries the row. */
  atOnce?: boolean
  /** How many messages of ours the writer had seen in the chat (`ownMessages`): one more since then stops this one. Not said = not asked. */
  ownSeen?: number
}
export interface Queued { messageId: string; undoUntil: string | null; status: string }

type Tx = Prisma.TransactionClient
const lock = (tx: Tx, threadId: string) => tx.$queryRaw`SELECT id FROM "BuyerThread" WHERE id = ${threadId} FOR UPDATE`
export const databaseNow = async (tx: Tx): Promise<Date> => (await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`)[0].now
const newestIncoming = (tx: Tx, threadId: string) => tx.buyerMessage.findFirst({ where: { threadId, direction: 'IN', via: { not: NOTICE }, deletedAt: null }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true } })
/** What went out in a chat, or may have: a second answer over it would surprise the buyer. A draft and "not sent" reached nobody. */
export const WENT = ['QUEUED', 'SENDING', 'SENT', 'UNKNOWN', 'PENDING']
export const ownMessages = (threadId: string, db: Tx | typeof prisma = prisma): Promise<number> => db.buyerMessage.count({ where: { threadId, direction: 'OUT', status: { in: WENT }, deletedAt: null } })
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
/** The same words in this chat in the last 24 hours, sent or perhaps sent. Claude asks again when an answer got lost on the way to it: the buyer must not read it twice. */
export async function saidAlready(threadId: string, text: string, db: Tx | typeof prisma = prisma): Promise<{ id: string; at: Date } | null> {
  const since = new Date(Date.now() - 86_400_000)
  const rows = await db.buyerMessage.findMany({ where: { threadId, direction: 'OUT', status: { in: WENT }, deletedAt: null, OR: [{ createdAt: { gte: since } }, { sentAt: { gte: since } }] }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, body: true, sentAt: true, createdAt: true } })
  const hit = rows.find((row) => oneLine(row.body) === oneLine(text))
  return hit ? { id: hit.id, at: hit.sentAt ?? hit.createdAt } : null
}
export const SAID_ALREADY = 'These words went to this buyer already in the last 24 hours. They do not go a second time.'
export const WE_WROTE = 'Another message of ours went out in this chat in the meantime. Read the chat again first.'
/** Claude's own key. A message a person sends again carries the person's key. */
export const CLAUDE_KEY = 'claude:'
const undoOf = (row: { status: string; sendAfter: Date | null }) => (row.status === 'QUEUED' ? row.sendAfter?.toISOString() ?? null : null)

const ACTIONS: MessageAction[] = ['RELEASE', 'CANCEL_ORDER', 'CHANGE_SIZE']

function readRequest(input: Record<string, unknown>): SendRequest {
  const text = typeof input.text === 'string' ? input.text.replace(/\r\n?/g, '\n').trim() : refuse('BAD_INPUT')
  const optional = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null)
  const action = input.action == null ? null : ACTIONS.find((a) => a === input.action) ?? refuse('BAD_INPUT')
  const change = action === 'CHANGE_SIZE' ? { toProductId: optional((input.change as { toProductId?: unknown } | null | undefined)?.toProductId) ?? '' } : null
  // Not said = every file on the draft goes; a list = exactly these, the others are taken off.
  const fileIds = Array.isArray(input.fileIds) ? [...new Set(input.fileIds.filter((id): id is string => typeof id === 'string'))] : undefined
  return { ...(fileIds ? { fileIds } : {}), text, textEn: optional(input.textEn), language: optional(input.language)?.slice(0, 8) ?? 'und', seenMessageId: optional(input.seenMessageId), templateId: optional(input.templateId), action, change, draftId: optional(input.draftId), copied: input.copied === true }
}

/** What stops this text on this route, as the page's check line says it. */
export function checkText(input: { text: string; route: MessageRoute; language: string | null; proactive: boolean; files?: number; keep?: string[] }): CheckIssue[] {
  return checkMessage({ files: input.files, keep: input.keep, text: input.text, route: input.route, language: input.language === 'und' ? null : input.language, proactive: input.proactive })
}
function mustPass(issues: CheckIssue[]): void {
  const blocks = issues.filter((issue) => issue.level === 'block')
  if (blocks.length) refuse('CHECK', blocks[0].words, { issues })
}

/** Our files on one message. */
const filesOf = (db: Tx | typeof prisma, messageId: string | null | undefined) => (messageId ? db.buyerMessageFile.findMany({ where: { messageId, origin: 'US', deletedAt: null }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true, mime: true, storageKey: true } }) : Promise.resolve([]))

/** "Cancel and send" needs the right to cancel orders and a channel that takes the cancel now; else nothing is queued. */
function mayCancel(action: string | null, order: PanelOrder | null, ctx: SendContext): void {
  if (action !== 'CANCEL_ORDER') return
  if (!ctx.canCancel) refuse('HELD', 'Only a person with the right to cancel orders can do this. Ask an owner.')
  const problem = cancelProblem(order)
  if (problem) refuse('HELD', problem)
}

/** "Change the size and send" needs the right to change orders and a size that is free now; else nothing is queued. */
async function mayChange(action: string | null, order: PanelOrder | null, toProductId: string | null | undefined, ctx: SendContext, copied = false): Promise<CarriedChange | null> {
  if (action !== 'CHANGE_SIZE') return null
  if (!ctx.canChange) refuse('HELD', 'Only a person with the right to change orders can do this. Ask an owner.')
  // A copied text never leaves from here, so it could carry nothing.
  if (copied) refuse('HELD', 'Press “Change size” in the order first, then copy your answer.')
  const read = await readChange(order, toProductId)
  return 'held' in read ? refuse('HELD', read.held) : read.change
}

/** Puts the job on the send queue; without Redis or workers the minute tick carries the row (jobs/messages-tick.job.ts). */
export async function enqueue(messageId: string, sendAfter: Date): Promise<void> {
  try {
    const { addJobSafely, buyerMessageSendQueue } = await import('../../lib/queue.js')
    const delay = Math.max(0, sendAfter.getTime() - Date.now()) + 250
    await addJobSafely(buyerMessageSendQueue, 'send', { messageId }, { jobId: `buyer-message-send-${messageId}-${sendAfter.getTime()}`, delay, attempts: 1, removeOnComplete: true, removeOnFail: true })
  } catch (error) {
    logger.warn('messages: a queued message waits for the minute tick', { messageId, error: error instanceof Error ? error.message : String(error) })
  }
}

/** The row the same press made before; null = a new press. A key that belongs to another message is refused. */
async function samePress(sendKey: string, mine: { threadId?: string; messageId?: string }): Promise<Queued | null> {
  const row = await prisma.buyerMessage.findUnique({ where: { sendKey } as never, select: { id: true, status: true, sendAfter: true, threadId: true } })
  if (!row) return null
  if ((mine.threadId && row.threadId !== mine.threadId) || (mine.messageId && row.id !== mine.messageId)) refuse('BAD_INPUT', 'This key was used for another message.')
  return { messageId: row.id, undoUntil: undoOf(row), status: row.status }
}

/** A press on Send (or an automatic message). Answers the row it made, or the row the same press made before. */
export async function queueSend(threadId: string, raw: Record<string, unknown>, ctx: SendContext): Promise<Queued> {
  const request = readRequest(raw)
  const before = await samePress(ctx.sendKey, { threadId })
  if (before) return before
  const thread = await readThreadRow(threadId)
  if (!thread || thread.deletedAt) refuse('NOT_FOUND')
  const order = await loadPanelOrder(thread!.orderId)
  const composer = await composerFor(thread!, order, new Date())
  const copied = request.copied || composer.copyOnly
  if (!copied && composer.heldCode && composer.heldCode !== 'SENDING_OFF') refuse(composer.heldCode === 'PURGED' ? 'PURGED' : 'HELD', composer.held ?? undefined, { heldCode: composer.heldCode })
  mayCancel(request.action ?? null, order, ctx)
  const change = await mayChange(request.action ?? null, order, request.change?.toProductId, ctx, copied)
  const onDraft = await filesOf(prisma, request.draftId)
  const going = request.fileIds ?? onDraft.map((file) => file.id)
  if (going.some((id) => !onDraft.some((file) => file.id === id))) refuse('BAD_INPUT', 'A file is not on this message any more. Add it again.')
  if (going.length && composer.files.max && composer.files.held) refuse('STORAGE_OFF', composer.files.held)
  mustPass(checkText({ text: request.text, route: composer.route, language: composer.language, proactive: !thread!.lastInAt, files: going.length, keep: composer.keep }))

  const queued = await prisma.$transaction(async (tx) => {
    await lock(tx, threadId)
    const again = await tx.buyerMessage.findUnique({ where: { sendKey: ctx.sendKey } as never, select: { id: true, status: true, sendAfter: true } })
    if (again) return { ...again, isNew: false, dropped: [] as string[] }
    const newest = await newestIncoming(tx, threadId)
    if (newest && request.seenMessageId !== newest.id) refuse('NEW_MESSAGE', undefined, { newestMessageId: newest.id })
    if (await tx.buyerMessage.findFirst({ where: { threadId, direction: 'OUT', status: { in: ['QUEUED', 'SENDING'] } }, select: { id: true } })) refuse('SENDING_ALREADY')
    if (ctx.ownSeen !== undefined && await ownMessages(threadId, tx) !== ctx.ownSeen) refuse('VERSION', WE_WROTE)
    if (ctx.via === 'claude' && !copied && await saidAlready(threadId, request.text, tx)) refuse('HELD', SAID_ALREADY)
    const template = request.templateId ? await tx.messageTemplate.findFirst({ where: { id: request.templateId }, select: { id: true } }) : null
    const sendAfter = new Date((await databaseNow(tx)).getTime() + (ctx.atOnce ? 0 : UNDO_SECONDS * 1000))
    const status = copied ? 'DRAFT' : composer.live ? 'QUEUED' : 'DRY_RUN'
    const data = {
      threadId, orderId: thread!.orderId, direction: 'OUT', channel: thread!.channel, route: composer.route, connectionId: thread!.connectionId, sendKey: ctx.sendKey, language: request.language, subject: thread!.subject, body: request.text,
      bodyEn: request.textEn, bodyEnBy: request.textEn ? (ctx.via === 'claude' ? 'AI' : 'PERSON') : null, status, sendAfter: status === 'QUEUED' ? sendAfter : null, sendingAt: null, seenMessageId: newest?.id ?? null, action: request.action ?? null, actionState: change ? (change as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
      sentByUserId: ctx.actor, via: ctx.via, runId: ctx.runId ?? null, approvalId: ctx.approvalId ?? null, templateId: template?.id ?? null, error: null, errorCode: status === 'DRY_RUN' ? 'SENDING_OFF' : copied ? COPIED : null,
    }
    // Claude's answer takes only its own draft along: one that a person changed a moment ago is theirs and stays in the box.
    const draft = request.draftId ? await tx.buyerMessage.findFirst({ where: { id: request.draftId, threadId, status: 'DRAFT', ...(ctx.via === 'claude' ? { via: 'claude', savedByUserId: null } : {}) }, select: { id: true, runId: true, via: true } }) : null
    // The draft of an automatic message that was stopped (or sent) a moment ago: nothing is written anew in its place.
    if (ctx.runId && request.draftId && !draft) refuse('TOO_LATE', 'This message was stopped or sent a moment ago.')
    // An automatic draft that a person sends stays the rule's message in the log.
    const row = draft ? await tx.buyerMessage.update({ where: { id: draft.id }, data: { ...data, runId: draft.runId ?? data.runId, via: draft.runId ? 'rule' : data.via }, select: { id: true, status: true, sendAfter: true } })
      : await tx.buyerMessage.create({ data, select: { id: true, status: true, sendAfter: true } })
    // The files stand on the draft that leaves; what the page took off goes away. Read again: another tab may have changed it.
    const files = draft ? await filesOf(tx, draft.id) : []
    if (going.some((id) => !files.some((file) => file.id === id))) refuse('BAD_INPUT', 'A file is not on this message any more. Add it again.')
    const off = files.filter((file) => !going.includes(file.id))
    if (off.length) await tx.buyerMessageFile.deleteMany({ where: { id: { in: off.map((file) => file.id) } } })
    if (template) await tx.messageTemplate.update({ where: { id: template.id }, data: { usedCount: { increment: 1 }, lastUsedAt: new Date() } })
    await recount(tx, threadId, { unread: 0 })
    return { ...row, isNew: true, dropped: off.flatMap((file) => file.storageKey ?? []) }
  })
  if (queued.isNew) {
    await forgetFiles(queued.dropped)
    threadChanged(threadId)
    if (queued.status === 'QUEUED' && queued.sendAfter && !ctx.atOnce) await enqueue(queued.id, queued.sendAfter)
  }
  return { messageId: queued.id, undoUntil: undoOf(queued), status: queued.status }
}

/** Takes a queued message back while its 10 seconds run: it is the draft in the box again. */
export async function undoSend(messageId: string): Promise<void> {
  const threadId = await prisma.$transaction(async (tx) => {
    await lockChatOf(tx, messageId)
    const [row] = await tx.$queryRaw<{ threadId: string | null }[]>`
      UPDATE "BuyerMessage" SET status = 'DRAFT', "sendAfter" = NULL, "sendKey" = CASE WHEN "sendKey" LIKE 'alone:%' THEN NULL ELSE "sendKey" END, "updatedAt" = (clock_timestamp() AT TIME ZONE 'UTC')
      WHERE id = ${messageId} AND status = 'QUEUED' AND "sendAfter" > (clock_timestamp() AT TIME ZONE 'UTC') RETURNING "threadId"`
    if (!row) return null
    if (row.threadId) await recount(tx, row.threadId)
    return row.threadId ?? ''
  })
  if (threadId === null) refuse((await prisma.buyerMessage.count({ where: { id: messageId } })) ? 'TOO_LATE' : 'NOT_FOUND')
  if (threadId) threadChanged(threadId)
}

interface Claimed { id: string; threadId: string | null; route: MessageRoute; seenMessageId: string | null; action: MessageAction | null; actionState: Partial<CarriedChange> | null; sendAfter: Date | null; via: string; runId: string | null; sentByUserId: string | null; approvalId: string | null; sendKey: string | null }

/** QUEUED and due → SENDING, in one statement: of two workers, a worker and the tick, or a worker and Undo, one wins. */
async function claim(messageId: string): Promise<Claimed | null> {
  const [row] = await prisma.$queryRaw<Claimed[]>`
    UPDATE "BuyerMessage" SET status = 'SENDING', "sendingAt" = (clock_timestamp() AT TIME ZONE 'UTC'), attempt = attempt + 1, "updatedAt" = (clock_timestamp() AT TIME ZONE 'UTC')
    WHERE id = ${messageId} AND status = 'QUEUED' AND "sendAfter" <= (clock_timestamp() AT TIME ZONE 'UTC') RETURNING id, "threadId", route, "seenMessageId", action, "actionState", "sendAfter", via, "runId", "sentByUserId", "approvalId", "sendKey"`
  return row ?? null
}

/** Back to the box with a reason: the buyer wrote again, or the chat cannot be answered any more. Nothing was called. */
async function handBack(message: Claimed, code: string, words: string): Promise<void> {
  // Its key said "by itself, once for this order". It is a person's draft now, and their press brings its own key.
  const alone = message.via === 'rule' && !message.sentByUserId ? { sendKey: null } : {}
  await prisma.$transaction(async (tx) => {
    // The chat first, then the message: "Pause all" takes them in this order too, so the two never wait for each other.
    if (message.threadId) await lock(tx, message.threadId)
    await tx.buyerMessage.updateMany({ where: { id: message.id, status: 'SENDING' }, data: { status: 'DRAFT', sendAfter: null, sendingAt: null, attempt: { decrement: 1 }, errorCode: code, error: words, ...alone } })
    // The log of the automatic messages says it too.
    if (message.runId) await tx.messageRuleRun.updateMany({ where: { id: message.runId, state: 'DRAFT' }, data: { reasonWords: words } })
    if (message.threadId) await recount(tx, message.threadId, { state: 'TO_ANSWER', doneAt: null, doneBy: null, doneAs: null })
  })
  if (message.threadId) threadChanged(message.threadId)
}

export const ANSWERS_ARE_OFF = 'Answers from Nexus are off for this channel. Read it, then send it later.'
/** Words of a draft that came back: it stood in the queue before a person switched the answers on. */
export const BEFORE_THE_SWITCH = 'It waited from before answers were switched on. Read it, then send it.'
const byClaude = (message: Pick<Claimed, 'sendKey'>): boolean => !!message.sendKey?.startsWith(CLAUDE_KEY)
/** Was it queued before this moment? Every press leaves UNDO_SECONDS after it was queued, an answer of Claude at once. */
const queuedBefore = (message: Pick<Claimed, 'sendAfter' | 'sendKey'>, moment: Date): boolean => !message.sendAfter || message.sendAfter.getTime() < moment.getTime() + (byClaude(message) ? 0 : UNDO_SECONDS * 1000)

/** One request of Claude to many buyers (`message-buyers`) stops when a channel did not take this many of it. */
export const REFUSALS_STOP = 3
export const STOPPED_MANY = 'The channel did not take three messages of this request, so Nexus stopped the rest. Read it, then send it.'
async function stopsHere(message: Pick<Claimed, 'approvalId' | 'route' | 'sendKey'>): Promise<boolean> {
  if (!message.approvalId || !byClaude(message)) return false
  return (await prisma.buyerMessage.count({ where: { approvalId: message.approvalId, route: message.route, status: { in: ['FAILED', 'UNKNOWN'] } } })) >= REFUSALS_STOP
}

function outgoing(message: { id: string; attempt: number; body: string; subject: string | null; language: string; orderId: string | null; connectionId: string | null }, thread: NonNullable<Awaited<ReturnType<typeof readThreadRow>>>, order: PanelOrder | null, forBuyer: string | null, source: { sendingAddress: string | null; address: string | null } | null, inReplyTo: string | null, files: OutgoingFile[], byPerson: boolean): OutgoingMessage {
  const mail = !['AMAZON', 'EBAY', 'INSTAGRAM', 'MESSENGER'].includes(thread.channel)
  return {
    ...message, connectionId: message.connectionId ?? thread.connectionId, order: order ? { number: order.channelOrderId, forBuyer: forBuyer ?? order.channelOrderId, marketplace: order.marketplace } : null, to: mail ? usableEmail(thread.replyTo) ?? usableEmail(order?.customerEmail) : thread.replyTo,
    externalThreadId: thread.externalThreadId, externalListingId: thread.externalListingId, sendingAddress: source?.sendingAddress ?? null, readingAddress: source?.address ?? null, inReplyTo, lastInAt: thread.lastInAt, byPerson, files,
  }
}

/** The action a message carries runs before its words; it is remembered, so "Send again" never does it twice. */
async function runAction(message: Claimed, thread: { orderId: string | null }, actor: string | null): Promise<string | null> {
  if (!message.action || message.actionState?.done) return null
  if (!thread.orderId || !ACTIONS.includes(message.action)) return 'Nexus cannot do this with a message yet.'
  if (message.action === 'CHANGE_SIZE') {
    const change = message.actionState as CarriedChange | null
    const problem = await changeForBuyer(await loadPanelOrder(thread.orderId), change, actor)
    if (problem) return problem
    await prisma.buyerMessage.update({ where: { id: message.id }, data: { actionState: { ...change, done: true, at: new Date().toISOString() } } })
    return null
  }
  if (message.action === 'CANCEL_ORDER') {
    const problem = await cancelForBuyer(thread.orderId)
    if (problem) return problem
    await prisma.buyerMessage.update({ where: { id: message.id }, data: { actionState: { done: true, at: new Date().toISOString() } } })
    return null
  }
  // Ends the wait and frees a parcel a person held. Never one that waits for stock, or whose paid label is not written down
  // (a second label could be bought). Nothing to release is fine: the wait may have ended by itself.
  const { releaseForBuyer } = await import('../fulfillment/ship-queue-actions.service.js')
  const released = await releaseForBuyer(thread.orderId, actor ?? 'system')
  if (released.ok === false) return released.words
  await prisma.buyerMessage.update({ where: { id: message.id }, data: { actionState: { done: true, at: new Date().toISOString() } } })
  return null
}

/** Sends one queued message, if it is due and nobody else has it. Never throws for a channel's answer. */
export async function deliver(messageId: string): Promise<'handled' | 'not-mine'> {
  const message = await claim(messageId)
  if (!message) return 'not-mine'
  // `called` = the wire may have been used: from then on a fault means "nobody knows", never "not sent".
  let called = false
  try {
    const thread = message.threadId ? await readThreadRow(message.threadId) : null
    if (!thread || thread.deletedAt) { await handBack(message, 'NOT_FOUND', 'The chat was deleted before the message left.'); return 'handled' }
    const newest = await prisma.$transaction((tx) => newestIncoming(tx, thread.id))
    if (newest && newest.id !== message.seenMessageId) { await handBack(message, 'NEW_MESSAGE', 'The buyer wrote again. Read it, then send.'); return 'handled' }
    const [order, row] = await Promise.all([
      loadPanelOrder(thread.orderId),
      prisma.buyerMessage.findUniqueOrThrow({ where: { id: messageId }, select: { id: true, attempt: true, body: true, subject: true, language: true, orderId: true, connectionId: true, sentByUserId: true } }),
    ])
    const composer = await composerFor(thread, order, new Date())
    if (composer.heldCode && composer.heldCode !== 'SENDING_OFF') { await finishSend(messageId, { outcome: composer.heldCode === 'OPTED_OUT' ? 'SUPPRESSED' : 'FAILED', errorCode: composer.heldCode, words: composer.held }); return 'handled' }
    const adapter = ADAPTERS[message.route]
    if (!adapter || composer.route !== message.route) { await finishSend(messageId, { outcome: 'FAILED', errorCode: 'ROUTE_CHANGED', words: 'The way to this buyer changed. Look at the chat and send again.' }); return 'handled' }
    // Everything is read before the last look, so that nothing stands between that look and the wire.
    const [source, lastIn, forBuyer, onIt] = await Promise.all([
      thread.sourceId ? prisma.messageSource.findUnique({ where: { id: thread.sourceId }, select: { sendingAddress: true, address: true } }) : null,
      message.route === 'AMAZON_MAIL' || message.route === 'EMAIL' ? prisma.buyerMessage.findFirst({ where: { threadId: thread.id, direction: 'IN', externalMessageId: { startsWith: '<' } }, orderBy: { createdAt: 'desc' }, select: { externalMessageId: true } }) : null,
      order ? readNumberForBuyer(order) : null, filesOf(prisma, messageId),
    ])
    const { sentByUserId: _who, ...words } = row
    const files = onIt.map((file) => ({ name: file.name, mime: file.mime ?? 'application/octet-stream', storageKey: file.storageKey ?? '' }))
    const byPerson = !!message.sentByUserId || message.via !== 'rule'
    const way = await readRouteState(message.route)
    // Nobody pressed for it: a draft again, so the order is free for another message (its key said "by itself, once for this order").
    if (!way.open && !byPerson) { await handBack(message, 'SENDING_OFF', ANSWERS_ARE_OFF); return 'handled' }
    if (!way.open) { await finishSend(messageId, { outcome: 'DRY_RUN', errorCode: 'SENDING_OFF', words: null }); return 'handled' }
    if (way.since && queuedBefore(message, way.since)) { await handBack(message, 'BEFORE_SWITCH', BEFORE_THE_SWITCH); return 'handled' }
    if (await stopsHere(message)) { await handBack(message, 'STOPPED', STOPPED_MANY); return 'handled' }
    // Nobody pressed Send: Nexus wrote it by itself. "Pause all", Off, night, a cancelled order … are asked here once more.
    if (!byPerson) {
      const { gate } = await import('./automation/gate.js')
      const no = await gate({ runId: message.runId, sendAfter: message.sendAfter, route: message.route })
      if (no) { await handBack(message, no.code, no.words); await no.after?.(); return 'handled' }
    }
    const actionProblem = await runAction(message, thread, row.sentByUserId)
    if (actionProblem) { await finishSend(messageId, { outcome: 'FAILED', errorCode: 'ACTION', words: actionProblem }); return 'handled' }
    called = true
    const result = await adapter.send(outgoing(words, thread, order, forBuyer, source, lastIn?.externalMessageId ?? null, files, byPerson && !byClaude(message)))
    await finishSend(messageId, result)
    // The message is out and written down: a fault here must not touch it any more.
    if (result.outcome === 'SENT') await confirmSize(thread.id, message.seenMessageId, row.sentByUserId).catch((error: unknown) => logger.warn('messages: a confirmed size was not noted', { messageId, kind: error instanceof Error ? error.name : 'unknown' }))
  } catch (error) {
    const words = error instanceof Error ? error.message : String(error)
    logger.error('messages: a send broke', { messageId, called, error: withoutPerson(words).slice(0, 300) })
    await finishSend(messageId, called ? { outcome: 'UNKNOWN', errorCode: 'BROKE', words: 'Nexus stopped in the middle of the send.' } : { outcome: 'FAILED', errorCode: 'BROKE', words: 'Nexus could not send it. Nothing left.' })
  }
  return 'handled'
}

/** "Send again": only for a message that surely did not go out. The same row leaves once more, 10 seconds later. */
export async function sendAgain(messageId: string, input: { seenMessageId?: string | null }, ctx: SendContext): Promise<Queued> {
  const before = await samePress(ctx.sendKey, { messageId })
  if (before) return before
  const message = await prisma.buyerMessage.findUnique({ where: { id: messageId }, select: { threadId: true, status: true, errorCode: true, body: true, route: true, direction: true, action: true, actionState: true } })
  if (!message?.threadId || message.direction !== 'OUT') refuse('NOT_FOUND')
  if (message!.status === 'UNKNOWN' || message!.status === 'PENDING') refuse('NOT_SURE')
  if (message!.status !== 'FAILED' && message!.status !== 'DRY_RUN') refuse('NOT_FAILED')
  const threadId = message!.threadId!
  const thread = await readThreadRow(threadId)
  if (!thread || thread.deletedAt) refuse('NOT_FOUND')
  const order = await loadPanelOrder(thread!.orderId)
  const composer = await composerFor(thread!, order, new Date())
  if (composer.heldCode && composer.heldCode !== 'SENDING_OFF') refuse(composer.heldCode === 'PURGED' ? 'PURGED' : 'HELD', composer.held ?? undefined, { heldCode: composer.heldCode })
  const carried = message!.actionState as Partial<CarriedChange> | null
  if (!carried?.done) { mayCancel(message!.action, order, ctx); await mayChange(message!.action, order, carried?.toProductId, ctx) }
  const files = (await filesOf(prisma, messageId)).length
  if (files && composer.files.max && composer.files.held) refuse('STORAGE_OFF', composer.files.held)
  mustPass(checkText({ text: message!.body, route: composer.route, language: composer.language, proactive: !thread!.lastInAt, files, keep: composer.keep }))
  const queued = await prisma.$transaction(async (tx) => {
    await lock(tx, threadId)
    const newest = await newestIncoming(tx, threadId)
    if (newest && input.seenMessageId && input.seenMessageId !== newest.id) refuse('NEW_MESSAGE', undefined, { newestMessageId: newest.id })
    if (await tx.buyerMessage.findFirst({ where: { threadId, direction: 'OUT', status: { in: ['QUEUED', 'SENDING'] } }, select: { id: true } })) refuse('SENDING_ALREADY')
    if (ctx.ownSeen !== undefined && await ownMessages(threadId, tx) !== ctx.ownSeen) refuse('VERSION', WE_WROTE)
    const sendAfter = new Date((await databaseNow(tx)).getTime() + (ctx.atOnce ? 0 : UNDO_SECONDS * 1000))
    const status = composer.live ? 'QUEUED' : 'DRY_RUN'
    const { count } = await tx.buyerMessage.updateMany({
      where: { id: messageId, status: { in: ['FAILED', 'DRY_RUN'] }, errorCode: message!.errorCode },
      // Nobody but a person said that it did not go out: the same number, so a mail that did leave leaves no second time.
      data: { ...(message!.errorCode === 'PERSON_SAID_NO' ? { attempt: { decrement: 1 } } : {}), status, route: composer.route, sendKey: ctx.sendKey, sendAfter: status === 'QUEUED' ? sendAfter : null, sendingAt: null, sentAt: null, seenMessageId: newest?.id ?? null, sentByUserId: ctx.actor, error: null, errorCode: status === 'DRY_RUN' ? 'SENDING_OFF' : null },
    })
    if (count === 0) refuse('NOT_FAILED')
    await recount(tx, threadId)
    return { id: messageId, status, sendAfter: status === 'QUEUED' ? sendAfter : null }
  })
  threadChanged(threadId)
  if (queued.sendAfter && !ctx.atOnce) await enqueue(queued.id, queued.sendAfter)
  return { messageId, undoUntil: undoOf(queued), status: queued.status }
}

/** A person says whether an unsure message went out, or whether they sent the copied text on the channel's page. */
export async function resolveMessage(messageId: string, went: boolean, actor: string): Promise<void> {
  const threadId = await prisma.$transaction(async (tx) => {
    const row = await tx.buyerMessage.findUnique({ where: { id: messageId }, select: { status: true, errorCode: true, threadId: true, sendingAt: true, createdAt: true } })
    if (!row?.threadId) return refuse('NOT_FOUND')
    const copied = row.status === 'DRAFT' && row.errorCode === COPIED
    if (!copied && row.status !== 'UNKNOWN' && row.status !== 'PENDING') refuse('NOT_SURE', 'This message is settled already.')
    await lock(tx, row.threadId)
    const now = new Date()
    const { count } = await tx.buyerMessage.updateMany({
      where: { id: messageId, status: row.status },
      data: went ? { status: 'SENT', sentAt: copied ? now : row.sendingAt ?? row.createdAt, error: null, errorCode: null, ...(copied ? { via: 'copied', sentByUserId: actor } : {}) } : copied ? { errorCode: null, sendKey: null } : { status: 'FAILED', errorCode: 'PERSON_SAID_NO', error: null },
    })
    if (count === 0) refuse('NOT_SURE', 'This message is settled already.')
    await tx.auditLog.create({ data: { userId: actor, entityType: 'BuyerMessage', entityId: messageId, action: 'buyer-message.resolve', after: { went, copied } } })
    if (went) await settleThread(tx, row.threadId, 'SENT', null, now)
    else await recount(tx, row.threadId, copied ? {} : { state: 'TO_ANSWER' })
    return row.threadId
  })
  threadChanged(threadId)
}

// ── The draft in the box ────────────────────────────────────────────

/** Keeps what a person typed. One row for one box: the draft the page read, or a new one; an empty text takes it away. */
export async function saveDraft(threadId: string, input: Record<string, unknown>, actor: string): Promise<{ messageId: string | null; updatedAt: string | null }> {
  const text = typeof input.text === 'string' ? input.text : refuse('BAD_INPUT')
  const textEn = typeof input.textEn === 'string' && input.textEn.trim() ? input.textEn : null
  if (text.length > 20_000 || (textEn?.length ?? 0) > 20_000) refuse('BAD_INPUT', 'This text is too long to keep.')
  const draftId = typeof input.draftId === 'string' && input.draftId ? input.draftId : null
  const thread = await readThreadRow(threadId)
  if (!thread || thread.deletedAt) refuse('NOT_FOUND')
  const { route } = await composerFor(thread!, await loadPanelOrder(thread!.orderId), new Date())
  const answer = await prisma.$transaction(async (tx) => {
    await lock(tx, threadId)
    const old = draftId ? await tx.buyerMessage.findFirst({ where: { id: draftId, threadId }, select: { id: true, status: true, updatedAt: true, runId: true } }) : null
    if (draftId && (!old || old.status !== 'DRAFT')) refuse('VERSION', 'This draft was sent or deleted in the meantime.')
    if (old && typeof input.updatedAt === 'string' && new Date(input.updatedAt).getTime() !== old.updatedAt.getTime()) refuse('VERSION')
    // A box without words but with a file is still a draft.
    if (!text.trim() && !textEn && !(await filesOf(tx, old?.id)).length) {
      if (old) await dropDraft(tx, old, actor)
      await recount(tx, threadId)
      return { messageId: null, updatedAt: null }
    }
    const data = { body: text, bodyEn: textEn, bodyEnBy: textEn ? 'PERSON' : null, language: typeof input.language === 'string' && input.language ? input.language.slice(0, 8) : 'und', savedByUserId: actor, errorCode: null, error: null }
    // The words and what goes with them stand together: "we ship M" must not come back with "tell them: size L comes".
    const step = SIZE_STEP_IDS.find((id) => id === input.step) ?? null
    const carried = 'step' in input ? { action: null, actionState: step ? { step } : Prisma.DbNull } : {}
    const row = old ? await tx.buyerMessage.update({ where: { id: old.id }, data: { ...data, ...carried }, select: { id: true, updatedAt: true } })
      : await tx.buyerMessage.create({ data: { ...data, ...carried, threadId, orderId: thread!.orderId, direction: 'OUT', channel: thread!.channel, route, connectionId: thread!.connectionId, subject: thread!.subject, status: 'DRAFT', via: 'app' }, select: { id: true, updatedAt: true } })
    await recount(tx, threadId)
    return { messageId: row.id, updatedAt: row.updatedAt.toISOString() }
  })
  // The open box is the writer: only "there is a draft now / no more" changes other people's lists.
  if ((answer.messageId === null) !== (draftId === null) || (answer.messageId && !draftId)) threadChanged(threadId)
  return answer
}

/** An automatic draft that is thrown away keeps its run in the log ("you stopped it"): the order is never asked again. */
async function dropDraft(tx: Tx, draft: { id: string; runId: string | null }, actor: string): Promise<string[]> {
  const files = await filesOf(tx, draft.id)
  if (draft.runId) {
    await tx.messageRuleRun.updateMany({ where: { id: draft.runId, state: 'DRAFT' }, data: { state: 'SKIPPED', reason: 'STOPPED', reasonWords: 'You stopped it.' } })
    // Nobody is asked any more, so the parcel does not wait for an answer. Only the wait of this one question ends.
    const run = await tx.messageRuleRun.findUnique({ where: { id: draft.runId }, select: { orderId: true } })
    if (run?.orderId) await endOrderWait(tx, { orderId: run.orderId, runId: draft.runId, actor, why: 'the question was stopped' })
  }
  await tx.buyerMessage.delete({ where: { id: draft.id } })
  return files.flatMap((file) => file.storageKey ?? [])
}

export async function deleteDraft(threadId: string, draftId: string | null, actor: string): Promise<void> {
  const gone = await prisma.$transaction(async (tx) => {
    await lock(tx, threadId)
    const draft = await tx.buyerMessage.findFirst({ where: { threadId, status: 'DRAFT', ...(draftId ? { id: draftId } : {}) }, orderBy: { updatedAt: 'desc' }, select: { id: true, runId: true } })
    if (!draft) refuse('NOT_FOUND', 'There is no draft.')
    const keys = await dropDraft(tx, draft!, actor)
    await recount(tx, threadId)
    return keys
  })
  await forgetFiles(gone)
  threadChanged(threadId)
}

// ── The minute tick ─────────────────────────────────────────────────

/** What the queue missed, what broke in the middle, and chats whose snooze ended. Safe to run at any time and twice. */
export async function messagesTick(now = new Date()): Promise<{ delivered: number; unsure: number; awake: number }> {
  const due = await prisma.buyerMessage.findMany({ where: { status: 'QUEUED', sendAfter: { lte: now } }, orderBy: { sendAfter: 'asc' }, take: 100, select: { id: true } })
  let delivered = 0
  for (const { id } of due) if (await deliver(id) === 'handled') delivered++
  const stuck = await prisma.buyerMessage.findMany({ where: { status: 'SENDING', sendingAt: { lt: new Date(now.getTime() - STUCK_AFTER_MS) } }, take: 100, select: { id: true } })
  for (const { id } of stuck) await finishSend(id, { outcome: 'UNKNOWN', errorCode: 'BROKE', words: 'Nexus stopped in the middle of the send.' })
  const slept = await prisma.buyerThread.findMany({ where: { snoozedUntil: { lte: now }, deletedAt: null }, take: 200, select: { id: true } })
  if (slept.length) await prisma.buyerThread.updateMany({ where: { id: { in: slept.map((t) => t.id) }, snoozedUntil: { lte: now } }, data: { snoozedUntil: null } })
  slept.forEach((t) => threadChanged(t.id))
  return { delivered, unsure: stuck.length, awake: slept.length }
}

export { MessageRefusal }
export const maxOf = (route: MessageRoute) => ROUTE_RULES[route].max

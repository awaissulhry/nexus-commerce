/**
 * Messages › Automatic — a message that goes to a buyer BY ITSELF: may this one go now, how many went today, and the stop that Nexus pulls
 * on its own when the channel says no too often. The locks stand in locks.ts, the last look before the wire in gate.ts.
 *
 *   ONE ORDER GETS ONE message by itself, for ever, whatever its kind: asked under the order's lock, beside the unique `sendKey` "alone:<order>".
 *   A second kind for the same order is a draft that a person sends.
 *   The limit of the day counts all kinds of the business together, under one lock: two runners never both take the last place.
 */
import type { Prisma } from '@prisma/client'
import { FEATURES, OWNER_ROLE_KEY } from '@nexus/shared/permissions'
import type { MessageRoute } from '@nexus/shared/messages'
import prisma from '../../../db.js'
import { workspaceIdForQuery } from '../../../lib/workspace-context.js'
import { threadChanged } from '../../message-events.service.js'
import { readSwitchesIn, routeState } from '../message-ways.js'
import { lockChatOf } from '../send-outcome.js'
import { recount } from '../thread-store.js'
import { dayStart } from './hours.js'
import { AT_ONCE, cameAt, mayGoByItself, REFUSALS_A_DAY, shutLocks } from './locks.js'
import { readState, writeStateIn, type AutomationState, type EngineRule } from './rule-store.js'
import { ENGINE, stopRuns } from './run-store.js'

type Tx = Prisma.TransactionClient
type Db = Tx | typeof prisma

/** One message by itself for one order: the key is unique in the business. */
export const aloneKey = (orderId: string) => `alone:${orderId}`
/** Went (or goes) to a buyer without a press: a rule wrote it and no person sent it. A draft and a "sending is off" reached nobody. */
const ALONE = { via: 'rule', runId: { not: null }, sentByUserId: null, direction: 'OUT' } as const
const GONE = ['QUEUED', 'SENDING', 'SENT', 'UNKNOWN', 'FAILED', 'SUPPRESSED']
export const aloneToday = (db: Db, now: Date): Promise<number> => db.buyerMessage.count({ where: { ...ALONE, status: { in: GONE }, createdAt: { gte: dayStart(now) } } })

export const WROTE_BEFORE = 'This buyer wrote before. You send this one.'
export const NO_CLOCK = 'Nexus does not know what time it is at this buyer’s home. You send this one.'
export type Place = { go: true } | { go: false; /** Why it is a draft, for the person who reads it. */ words: string } | { go: false; later: Date }
const draft = (words: string): Place => ({ go: false, words })

/** Asked inside the transaction that writes the message, with the chat locked. Everything is read again: a person may have pressed Pause since. */
export async function placeAlone(tx: Tx, input: { rule: EngineRule; order: { id: string; createdAt: Date; purchaseDate: Date | null; paidAt: Date | null }; threadId: string; route: MessageRoute; /** Nobody knows the hour at the buyer's home. */ clockUnsure: boolean; /** In any chat, also one without an order. */ buyerWrote: boolean; /** Can a mail leave? Asked before the transaction. */ mails: boolean }, now: Date): Promise<Place> {
  await tx.$queryRaw`SELECT id FROM "MessageSettings" FOR SHARE`
  const [rule] = await tx.$queryRaw<{ isOn: boolean; mode: string; sendYesAt: Date | null; version: number }[]>`SELECT "isOn", mode, "sendYesAt", version FROM "MessageRule" WHERE id = ${input.rule.id} AND "deletedAt" IS NULL FOR SHARE`
  const state = await readState(tx)
  const way = routeState(input.route, await readSwitchesIn(tx, input.mails))
  if (!rule || rule.version !== input.rule.version) return draft('This message was changed a moment ago. Read it, then send it.')
  const locks = { automation: state.automation, sendYesAt: state.sendYesAt, pausedAt: state.pausedAt, rule, open: way.open }
  const shut = shutLocks(locks)
  if (shut.includes('WAY')) return draft('Answers from Nexus are off for this channel, so it is a draft.')
  if (shut.length) return draft('It waits for your yes.')
  if (!mayGoByItself(locks, cameAt(input.order))) return draft('This order came in before the yes. You send this one.')
  if (input.buyerWrote) return draft(WROTE_BEFORE)
  if (input.clockUnsure) return draft(NO_CLOCK)

  await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${input.order.id} FOR NO KEY UPDATE`
  if (await tx.buyerMessage.count({ where: { orderId: input.order.id, runId: { not: null }, direction: 'OUT', status: { in: [...GONE, 'PENDING'] } } })) return draft('This order got one message by itself already. You send this one.')
  if (await tx.buyerMessage.count({ where: { threadId: input.threadId, direction: 'OUT', status: { in: ['QUEUED', 'SENDING'] } } })) return draft('Another message to this buyer is on its way. You send this one.')

  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`nexus-message-alone:${workspaceIdForQuery()}`}, 0))`
  if (await aloneToday(tx, now) >= state.dailyMax) return draft(`${state.dailyMax} messages went by themselves today: that is the limit. You send this one.`)
  // Not all at once: the first ones show whether the channel takes them.
  if (await tx.buyerMessage.count({ where: { ...ALONE, status: { in: ['QUEUED', 'SENDING'] } } }) >= AT_ONCE) return { go: false, later: new Date(now.getTime() + 2 * 60_000) }
  return { go: true }
}

/** Messages by themselves that have not left are drafts again; one whose call runs at this moment is asked by gate.ts. Answers how many. */
export async function takeBackAlone(_actor: string, routes?: readonly MessageRoute[]): Promise<number> {
  const rows = await prisma.buyerMessage.findMany({ where: { ...ALONE, status: 'QUEUED', ...(routes ? { route: { in: [...routes] } } : {}) }, select: { id: true } })
  let back = 0
  for (const { id } of rows) if (await backToDraft(id)) back++
  return back
}
/** QUEUED → DRAFT, one statement: the sender claims the same row the same way, so one of the two wins. */
export async function backToDraft(messageId: string, why: { code: string; words: string } | null = null): Promise<boolean> {
  const threadId = await prisma.$transaction(async (tx) => {
    await lockChatOf(tx, messageId)
    const [row] = await tx.$queryRaw<{ threadId: string | null }[]>`
      UPDATE "BuyerMessage" SET status = 'DRAFT', "sendAfter" = NULL, "sendKey" = NULL, "errorCode" = ${why?.code ?? null}, error = ${why?.words ?? null}, "updatedAt" = (clock_timestamp() AT TIME ZONE 'UTC')
      WHERE id = ${messageId} AND status = 'QUEUED' RETURNING "threadId"`
    if (!row) return null
    if (row.threadId) await recount(tx, row.threadId)
    return row.threadId ?? ''
  })
  if (threadId) threadChanged(threadId)
  return threadId !== null
}

// ── Nexus pauses itself ─────────────────────────────────────────────

/** Messages by themselves that did not go today, or that nobody is sure about, since the last yes. */
export async function refusedToday(state: Pick<AutomationState, 'sendYesAt'>, now: Date): Promise<number> {
  const since = new Date(Math.max(dayStart(now).getTime(), state.sendYesAt?.getTime() ?? 0))
  return prisma.buyerMessage.count({ where: { ...ALONE, status: { in: ['FAILED', 'UNKNOWN'] }, updatedAt: { gte: since } } })
}

export const PAUSED_NOTICE = 'messages-paused-itself'
/**
 * Too many messages of one day did not go: Nexus stops sending by itself and rings the bell. Many can see it at the same moment (every worker
 * asks before each message); one pauses and tells. True = it is paused now, by this look or by another.
 */
export async function pauseWhenRefused(now = new Date()): Promise<boolean> {
  const state = await readState()
  if (state.automation !== 'SEND' || state.pausedAt) return state.automation === 'SEND'
  const refused = await refusedToday(state, now)
  if (refused < REFUSALS_A_DAY) return false
  const words = `${refused} messages did not go to their buyers today, or nobody is sure. So Nexus stopped sending by itself.`
  const mine = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "MessageSettings" FOR UPDATE`
    const fresh = await readState(tx)
    if (fresh.automation !== 'SEND' || fresh.pausedAt) return false
    await writeStateIn(tx, { pausedAt: now, pausedBy: null, pausedWhy: words }, 'message-automation.pause-itself', ENGINE)
    const people = await tx.workspaceMembership.findMany({
      where: { workspaceId: workspaceIdForQuery(), status: 'active', user: { status: 'active' }, roles: { some: { role: { OR: [{ key: OWNER_ROLE_KEY }, { permissions: { has: FEATURES.messagesManage } }] } } } }, select: { userId: true },
    })
    await tx.notification.createMany({
      skipDuplicates: true,
      data: people.map(({ userId }) => ({
        id: `${PAUSED_NOTICE}:${workspaceIdForQuery()}:${now.toISOString()}:${userId}`, userId, type: PAUSED_NOTICE, severity: 'danger', title: 'Messages to buyers stopped by themselves', body: `${words} Look at the red lines in Messages › Automatic, then choose how to go on.`,
        entityType: 'MessageSettings', entityId: workspaceIdForQuery(), href: '/messages/automatic',
      })),
    })
    return true
  })
  if (mine) await stopRuns({}, { reason: 'PAUSED', words: 'Nexus paused itself: too many messages did not go. It ships as ordered.', actor: ENGINE })
  return true
}

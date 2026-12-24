import { THREADS_POST, THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, holds, type Permission } from '@nexus/factory-domain/core/permissions'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import { accountKindOf, answersOutside } from '@nexus/factory-domain/threads/chat/account'
import { PARTNERS_SHARES_MANAGE } from '@nexus/factory-domain/shares/permissions'
import { authorNameOf } from '@nexus/factory-domain/shares/rules'
import { events as threadEvents } from '@nexus/factory-domain/threads/events'
import type { CommandTx } from '../../../core/command'
import { NOTHING_READ } from '../../threads/first-day'
import { shareRecordOf } from '../../shares/records'
import { isBareYes } from '../../threads/bare-yes'
import { recordLabelOf } from '../../threads/labels'
import { mayOnConversation, officeReaderOf } from '../../threads/order-wall'
import { wallScopeOf } from '../../threads/records'
import type { Draft, FanOutRule, RuleContext } from '../fan-out'

/**
 * A question from outside that would reach nobody (thread.message_posted, INBOUND): the accountant asks on the accounting page, a supplier or a
 * workshop writes on its own page, on an order or on a job, and nobody follows that record. It rings for who answers there (factory-domain
 * threads/chat/account answersOutside: who hands the months over; who sends purchase orders), while they may read the conversation; for a page
 * opened by a link (an inspector, a carrier, a laboratory), for the person who invited them too; that
 * person has left and nobody follows the record: for who may invite people to it.
 *
 * ONE bell until they read it: somebody with this notice of this conversation still open gets no second one. Read is read, wherever: who opened the
 * conversation itself (from Today, among the chats) has read it too, and our answer settles the notice of everybody: the next question rings anew.
 * Whoever follows the record hears it as a follower (rules/threads.ts), whoever muted it hears nothing.
 */

export const OUTSIDE_ASKS_KEY = 'notifications.outsideAsks' as const
const payloadOf = threadEvents.find((event) => event.type === 'thread.message_posted')!.payload

/** Where a notice of an organisation's own conversation opens: a customer's on its page, any other in the chat (it has no page with one). */
export async function conversationAnchor(tx: CommandTx, thread: { readonly recordType: string; readonly recordId: string }, messageId: string): Promise<string> {
  if (thread.recordType !== 'Party') return `message:${messageId}`
  const party = await tx.party.findUnique({ where: { id: thread.recordId }, select: { roles: true } })
  return accountKindOf(party?.roles ?? []) === 'CUSTOMER' ? `message:${messageId}` : `chat:${messageId}`
}

/** Who invited the person who wrote this to the record by a link, while the invitation stands (a link's message is told by its writer's name alone); null: no invited person wrote it. */
async function inviterOf(tx: CommandTx, on: { readonly type: string; readonly id: string; readonly partyId: string }, authorName: string | null, now: Date): Promise<Set<string> | null> {
  const shares = await tx.recordShare.findMany({ where: { recordType: on.type, recordId: on.id, partyId: on.partyId, revokedAt: null, expiresAt: { gt: now } }, select: { createdById: true, email: true, contactId: true } })
  if (shares.length === 0) return null
  const contacts = new Map((await tx.partyContact.findMany({ where: { id: { in: shares.flatMap((share) => share.contactId ?? []) } }, select: { id: true, name: true } })).map((contact) => [contact.id, contact.name]))
  const theirs = shares.filter((share) => authorNameOf({ contactName: contacts.get(share.contactId ?? '') ?? null, email: share.email }) === authorName)
  return theirs.length === 0 ? null : new Set(theirs.flatMap((share) => share.createdById ?? []))
}

/** The open notices of a conversation, each with whether its person has read that far in the conversation itself, whatever the bell says. */
async function openNotices(tx: CommandTx, record: { readonly type: string; readonly id: string }, threadId: string): Promise<{ readonly id: string; readonly userId: string; readonly read: boolean }[]> {
  const open = await tx.notification.findMany({ where: { recordType: record.type, recordId: record.id, messageKey: OUTSIDE_ASKS_KEY, readAt: null }, select: { id: true, userId: true, params: true } })
  if (open.length === 0) return []
  const marks = new Map((await tx.threadRead.findMany({ where: { threadId, userId: { in: open.map((notice) => notice.userId) }, readAt: { gt: NOTHING_READ } }, select: { userId: true, lastReadMessageId: true } })).map((mark) => [mark.userId, mark.lastReadMessageId]))
  const toldOf = (notice: { readonly params: unknown }): string => String((notice.params as { messageId?: unknown } | null)?.messageId ?? '')
  const ids = [...new Set([...marks.values(), ...open.map(toldOf)])].filter((id) => isUuid(id))
  const at = new Map((await tx.message.findMany({ where: { id: { in: ids } }, select: { id: true, at: true } })).map((message) => [message.id, message.at.getTime()]))
  return open.map((notice) => {
    const [mark, told] = [marks.get(notice.userId), toldOf(notice)]
    const [readTo, from] = [mark === undefined ? undefined : at.get(mark), at.get(told)]
    return { id: notice.id, userId: notice.userId, read: readTo !== undefined && from !== undefined && (readTo > from || (readTo === from && mark! >= told)) }
  })
}

export const OUTSIDE_ASK_RULES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'threads.outsideAsks',
    events: ['thread.message_posted'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = payloadOf.parse(raw) as unknown as { threadId: string; messageId: string; direction: string; approvalRequestId?: string }
      if (payload.direction !== 'INBOUND') return []
      const { tx } = context
      // Their yes to a question of ours, without a word beside it, asks nothing (threads/bare-yes.ts): who asked is told that it was answered.
      const answer = payload.approvalRequestId ? await tx.approvalRequest.findUnique({ where: { id: payload.approvalRequestId }, select: { status: true, answer: true, markupFileId: true } }) : null
      if (answer && isBareYes(answer)) return []
      const thread = await tx.thread.findUnique({ where: { id: payload.threadId }, select: { id: true, companyId: true, siteId: true, partyId: true, recordType: true, recordId: true } })
      if (!thread?.partyId) return []
      const record = { type: thread.recordType, id: thread.recordId }
      const party = await tx.party.findUnique({ where: { id: thread.partyId }, select: { roles: true, legalName: true, tradeName: true } })
      if (!party) return []
      const message = await tx.message.findUnique({ where: { id: payload.messageId }, select: { mentionedUserIds: true, authorName: true } })
      if (!message) return []
      const invited = await inviterOf(tx, { ...record, partyId: thread.partyId }, message.authorName, context.now)
      const answering = answersOutside(record.type, party.roles)
      if (answering === null && invited === null) return []
      const label = await recordLabelOf(tx, record.type, record.id)
      if (label === null) return []
      const scope = await wallScopeOf(tx, thread)
      const reads = async (userId: string): Promise<boolean> => {
        const reader = await context.reader(userId)
        return reader !== null && mayOnConversation(tx, officeReaderOf(reader.actor, userId), THREADS_READ, record, scope)
      }
      const someoneReads = async (userIds: Iterable<string>): Promise<boolean> => {
        for (const userId of userIds) if (await reads(userId)) return true
        return false
      }
      const follows = await tx.recordFollower.findMany({ where: { recordType: record.type, recordId: record.id }, select: { userId: true, muted: true } })
      // Who invited them has left, or has a job without this conversation, and nobody took the record over (follows it): whoever may invite people to it.
      const abandoned = answering === null && !(await someoneReads(invited ?? [])) && !(await someoneReads(follows.flatMap((follow) => (follow.muted ? [] : [follow.userId]))))
      const inviting = abandoned ? shareRecordOf(record.type) : undefined
      const rights: readonly Permission[] | null = answering !== null ? [answering] : inviting ? [PARTNERS_SHARES_MANAGE, inviting.manage] : null
      const people = rights === null ? [...(invited ?? [])] : [...new Set([...(invited ?? []), ...(await context.people())])]
      const unread = (await openNotices(tx, record, thread.id)).filter((notice) => !notice.read)
      const told = new Set([...follows, ...unread].map((row) => row.userId).concat(message.mentionedUserIds))
      const answers = (actor: Parameters<typeof can>[0]) => rights !== null && holds(actor, HOME_VIEW) && can(actor, THREADS_POST, scope) && rights.every((right) => can(actor, right, scope))
      const anchor = await conversationAnchor(tx, thread, payload.messageId)
      const drafts: Draft[] = []
      for (const userId of people) {
        if (told.has(userId)) continue
        const reader = await context.reader(userId)
        if (!reader || !(invited?.has(userId) || answers(reader.actor)) || !(await reads(userId))) continue
        drafts.push({ userId, category: 'ASSIGNMENT', record: { ...record, label }, companyId: thread.companyId, anchor, messageKey: OUTSIDE_ASKS_KEY, params: { title: party.tradeName ?? party.legalName, messageId: payload.messageId }, actorId: null })
      }
      return drafts
    },
    // Our answer ends it for everybody; a next question, for who has read the one before in the conversation itself.
    async settles(context: RuleContext, raw: unknown): Promise<string[]> {
      const payload = payloadOf.parse(raw) as unknown as { threadId: string; recordType: string; recordId: string; direction: string }
      if (payload.direction !== 'INBOUND' && payload.direction !== 'OUTBOUND') return []
      const open = await openNotices(context.tx, { type: payload.recordType, id: payload.recordId }, payload.threadId)
      return open.filter((notice) => payload.direction === 'OUTBOUND' || notice.read).map((notice) => notice.id)
    },
  },
])

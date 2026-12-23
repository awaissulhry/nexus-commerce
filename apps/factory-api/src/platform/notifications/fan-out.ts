import type { Prisma } from '@nexus/factory-db'
import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import type { EventEnvelope } from '@nexus/factory-domain/events/envelope'
import { eventFor } from '@nexus/factory-domain/events/define'
import { events as notificationEvents } from '@nexus/factory-domain/notifications/events'
import { batchGroupKey, GROUP_WINDOW_MS, groupKeyFor, type MessageKey, type NotificationCategory } from '@nexus/factory-domain/notifications/rules'
import { command, type CommandCaller, type CommandTx } from '../../core/command'
import { defineHandler, type EventHandler } from '../outbox/dispatch'
import { undoNoticeWaitMs } from '@nexus/factory-domain/portal/notifications/undo-wait'
import { heldRoles } from '../auth/roles/access'
import { contactsInForce } from '../threads/designer/contacts' // the designer's wall
import { insertNotifications, latestOfGroup, settleNotifications, type NotificationInsert } from './store'
import { FAN_OUT_RULES } from './rules'
// B-W2b-385 (PLT-141): each person's matrix decides the bell, the instant mail and the push.
import { choiceOfNotice, isAlwaysTold, type KindChoice } from '@nexus/factory-domain/notifications/preferences/preferences'
import { deliverInstant, type InstantWay } from './preferences/deliver'
import { matrixOf } from './preferences/store'

/**
 * The fan-out (B-W2a-20; PLT-138, PLT-142, PLT-152): the worker's handler `notifications.fanOut` turns one outbox event
 * into the notifications of the people it concerns, by the rules of ./rules (one file per source; B-W2a-33's alerts and
 * B-W2a-23's finished exports add theirs). QUIET BY DEFAULT: a rule names only the people the design names (who was
 * mentioned, who was given something, who decides an approval or asked for it, who follows the record), never "everyone
 * who may see it"; nobody is told about what they did themselves.
 *
 * Each event is ONE command as the tenant's system, keyed by the event (a repeated job answers from its receipt), and
 * the rows insert with skipDuplicates on (person, event type, event id): a replayed event makes no second notification.
 * A rule builds each reader's params FOR them from their live roles (an amount only with its grain, marked with it) and
 * re-checks that they still may see the record. A new notification joins the group of the same person, record and
 * category when one came within 15 minutes (PLT-142 grouping) — or, B-TH-045, of the same person, batch and category when its
 * event names a batch (one action on several records). One `notification.created` per fan-out tells the screens
 * to read their own bell again (it names nobody).
 *
 * Next round PR-11 (the Owner's answer D3 = A, 2026-12-18): a rule may also SETTLE what the event ends for good (`settles`: a withdrawn
 * ask's own notice no longer waits for anybody) — marked done in the same command, as its person's own "done" would — and make its
 * news already read (`Draft.read`): in the list, never on the bell.
 */

const [notificationCreated] = notificationEvents

/** One notification a rule wants made. */
export interface Draft {
  readonly userId: string
  readonly category: NotificationCategory
  readonly record: { readonly type: string; readonly id: string; readonly label: string }
  readonly companyId: string | null
  readonly anchor: string | null
  readonly messageKey: MessageKey
  /** Built for THIS reader: an amount only with its grain (markMoney). People as user ids. */
  readonly params: Record<string, Prisma.InputJsonValue | null>
  /** Who caused it (never told about it themselves); null: the system. */
  readonly actorId: string | null
  /** B-TH-045: the batch of the action that caused it (its event's `batchId`): the reader's rows of one batch are one group. */
  readonly batchId?: string | null
  /**
   * Next round PR-11 (D3 = A): it arrives already read — in the list, never on the bell (a withdrawn ask: nothing waits for anybody any
   * more). The person's matrix still decides whether it is made, its mail and its push.
   */
  readonly read?: boolean
}

/** A person as the rules see them: ACTIVE, with their live office roles (two-factor taken as proved). Null: not active. */
export interface Reader {
  readonly personId: string
  readonly actor: Actor
  readonly today: BusinessDate
  readonly now: Date
}

export interface RuleContext {
  readonly tx: CommandTx
  /** The event fanned out (none for a question asked outside the fan-out). */
  readonly event: EventEnvelope | null
  readonly tenantId: string
  readonly now: Date
  /** The reader of a person (cached for the event), or null when they are not an ACTIVE office person. */
  reader(userId: string): Promise<Reader | null>
  /** Every ACTIVE office person of the tenant (at most 500), for a rule that asks "who may decide this". */
  people(): Promise<readonly string[]>
}

export interface FanOutRule {
  /** `<area>.<rule>`, for the audit row. */
  readonly name: string
  readonly events: readonly string[]
  drafts(context: RuleContext, payload: unknown): Promise<readonly Draft[]>
  /**
   * Next round PR-11 (D3 = A): the ids of notices this event ends for good — they no longer wait for anybody (a withdrawn ask's own
   * notice) — marked done in the same command, as their person's own "done" would. Only rows the rule itself chose (its own sentences,
   * on the event's customer's records); left out: it settles nothing.
   */
  settles?(context: RuleContext, payload: unknown): Promise<readonly string[]>
}

/** The most office people a rule reads when it asks who may decide (a tenant's office staff). */
export const MAX_PEOPLE = 500

export const FAN_OUT_HANDLER = 'notifications.fanOut'

/** The event types the fan-out handles (every rule's). */
export const fanOutEvents = (): string[] => [...new Set(FAN_OUT_RULES.flatMap((rule) => rule.events))].sort()

/** The rules' context inside a command (readers cached for it). Also for a question a rule answers elsewhere (the nudge's deciders). */
export function ruleContext(tx: CommandTx, tenantId: string, now: Date, event: EventEnvelope | null = null): RuleContext {
  const readers = new Map<string, Reader | null>()
  let everyone: readonly string[] | null = null
  return {
    tx,
    event,
    tenantId,
    now,
    async reader(userId) {
      if (readers.has(userId)) return readers.get(userId)!
      const user = await tx.user.findFirst({ where: { id: userId, status: 'ACTIVE' }, select: { id: true } })
      // owr-s1-2 (S1 THE CHAT, D2 a; approved by the S1 lead): the actor carries the person (`userId`) for the group wall's membership
      // only — a group's member without the D2 roles is told of its messages; never a grant decision.
      const grants = user ? sessionGrants({ requireMfa: false }, await heldRoles(tx, userId, now), true) : []
      // The designer's wall: a factory designer's contacts, as their session holds them (no read for anybody else).
      const reader = user ? { personId: userId, actor: { audience: 'office' as const, tenantId, userId, grants, ...(await contactsInForce(tx, userId, grants, now)) }, today: businessDate(now), now } : null
      readers.set(userId, reader)
      return reader
    },
    async people() {
      everyone ??= (await tx.user.findMany({ where: { status: 'ACTIVE' }, orderBy: { id: 'asc' }, take: MAX_PEOPLE, select: { id: true } })).map((user) => user.id)
      return everyone
    },
  }
}

/** One event's notifications (the handler's work; tests call it with the system caller). How many were made. */
export async function fanOut(caller: CommandCaller, event: Pick<EventEnvelope, 'eventId' | 'type'> & Partial<EventEnvelope>, ways: readonly InstantWay[] = ['PUSH', 'EMAIL']): Promise<number> {
  const rules = FAN_OUT_RULES.filter((rule) => rule.events.includes(event.type))
  if (rules.length === 0) return 0
  const envelope = event as EventEnvelope
  const { result, replayed } = await command(
    caller,
    { name: 'notifications.fanOut', idempotencyKey: `notify-${event.eventId}`, input: { eventId: event.eventId, type: event.type }, causationId: event.eventId },
    async (tools) => {
      const { tx, now } = tools
      const tenantId = 'tenantId' in tools.context ? tools.context.tenantId : null
      if (!tenantId) return 0
      const context = ruleContext(tx, tenantId, now, envelope)
      const drafts: Draft[] = []
      for (const rule of rules) drafts.push(...(await rule.drafts(context, envelope.payload)))
      // One per person per event (the table's key); nobody is told about what they did themselves.
      const seen = new Set<string>()
      const rows: NotificationInsert[] = []
      // B-W2b-385: the person's choice for the draft's kind (their matrix, read once per person): off everywhere makes nothing;
      // off in the app keeps it quiet (read and done at once) for its mail or push.
      const matrices = new Map<string, Awaited<ReturnType<typeof matrixOf>>>()
      const choiceOf = async (draft: Draft): Promise<KindChoice> => {
        if (!matrices.has(draft.userId)) matrices.set(draft.userId, await matrixOf(tx, draft.userId, now))
        return choiceOfNotice(matrices.get(draft.userId)!.cells, draft)
      }
      for (const draft of drafts) {
        if (draft.actorId !== null && draft.actorId === draft.userId) continue
        if (seen.has(draft.userId)) continue
        seen.add(draft.userId)
        const choice = await choiceOf(draft)
        if (!choice.made) continue
        const id = newId()
        // B-TH-045: a batch's rows are one group per reader and kind (whatever their records); else the record's group.
        // The news nobody can switch off stands alone: a small change right after it must not cover it.
        const groupKey = isAlwaysTold(draft.messageKey) ? id : draft.batchId ? batchGroupKey(draft.batchId, draft.category) : groupKeyFor(await latestOfGroup(tx, draft.userId, draft.record.type, draft.record.id, draft.category, new Date(now.getTime() - GROUP_WINDOW_MS)), id, now)
        rows.push({
          id,
          userId: draft.userId,
          companyId: draft.companyId,
          category: draft.category,
          eventType: event.type,
          eventId: event.eventId,
          recordType: draft.record.type,
          recordId: draft.record.id,
          recordLabel: draft.record.label,
          anchor: draft.anchor,
          messageKey: draft.messageKey,
          params: draft.params as Prisma.InputJsonValue,
          actorId: draft.actorId,
          groupKey,
          createdAt: now,
          ...(choice.inApp ? (draft.read ? { readAt: now } : {}) : { readAt: now, doneAt: now }), // PR-11 D3 = A: `read`
        })
      }
      const made = await insertNotifications(tx, rows)
      // Next round PR-11 (D3 = A): what this event ends for good is settled in the same command (the rules' own rows only).
      const ended = new Set<string>()
      for (const rule of rules) if (rule.settles) for (const id of await rule.settles(context, envelope.payload)) ended.add(id)
      const settled = await settleNotifications(tx, [...ended], now)
      // The audit row names the event and how many were made (by category) and settled: never the people or the words.
      const categories: Record<string, number> = {}
      for (const row of rows) categories[row.category] = (categories[row.category] ?? 0) + 1
      tools.audit({ action: 'notifications.fanOut', recordType: 'OutboxEvent', recordId: event.eventId, companyId: envelope.companyId ?? null, after: { eventType: event.type, rules: rules.map((rule) => rule.name), made, categories, ...(settled > 0 ? { settled } : {}) } })
      // The screens read their own bell again: a settle changes it too.
      if (made + settled > 0) tools.emit(eventFor(notificationCreated, { subject: event.eventId, companyId: envelope.companyId ?? null, siteId: envelope.siteId ?? null, payload: { sourceEventId: event.eventId, sourceType: event.type, count: made + settled } }))
      return made
    },
  )
  // B-W2b-385: the instant mails and pushes, after the command (also after a repeat: only what was not delivered yet).
  await deliverInstant(caller, event.eventId, ways)
  // A repeated job answers from the receipt: nothing was made this time.
  return replayed ? 0 : result
}

export function notificationsHandler(): EventHandler {
  return defineHandler({
    name: FAN_OUT_HANDLER,
    events: fanOutEvents(),
    // A customer's act on its package has an Undo of its own: the office hears of it only when that is over. Every other act at once.
    delayMs: (event, now) => (event.type === 'package.moved' ? undoNoticeWaitMs(event, now) : 0),
    async handle(event, tools) {
      await fanOut(tools.caller, event, ['PUSH'])
    },
  })
}

export const INSTANT_MAIL_HANDLER = 'notifications.instantMail'

/** The mails people asked for "as it happens": of a bell that was just made, in the mails' own queue. */
export function instantMailHandler(): EventHandler {
  return defineHandler({
    name: INSTANT_MAIL_HANDLER,
    events: [notificationCreated.type],
    queue: 'mail-sends',
    async handle(event, tools) {
      await deliverInstant(tools.caller, notificationCreated.payload.parse(event.payload).sourceEventId, ['EMAIL'])
    },
  })
}

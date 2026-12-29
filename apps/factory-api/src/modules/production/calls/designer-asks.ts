import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { can, holds } from '@nexus/factory-domain/core/permissions'
import { events as andonEvents } from '@nexus/factory-domain/andon/events'
import { events as threadEvents } from '@nexus/factory-domain/threads/events'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import type { MessageKey } from '@nexus/factory-domain/notifications/rules'
import { askTo } from '@nexus/factory-domain/production/baskets/signals'
import { PRODUCTION_CALLS_ANSWER } from '@nexus/factory-domain/production/calls/permissions'
import { isOpenCall, OPEN_CALL_STATUSES } from '@nexus/factory-domain/production/calls/rules'
import { ORDERS_MANAGE, ORDERS_VIEW, ORDERS_VIEW_OWN } from '@nexus/factory-domain/sales/orders/permissions'
import { isFactoryDesigner } from '@nexus/factory-domain/threads/designer/contact'
import type { CommandTx } from '../../../core/command'
import { liveAssignment } from '../../../platform/auth/roles/access'
import type { Draft, FanOutRule, RuleContext } from '../../../platform/notifications/fan-out'
import { basketNameOfCode } from '../baskets/name'
import { bellsOfIt } from './bells'
import { kindForUsers } from './place-words'
import { asksRoutedTo } from './routing'
import { placeLocalesOf } from './store'

/**
 * Who hears a worker's question to the designer (HelpCall.askTo, else by its code: ./routing.ts). A designer sees only the orders they are on
 * (the wall: factory-domain threads/designer/contact), so the question goes
 *
 *   to the designers ON the order   their bell, and the Design desk lists it
 *   to the office, when nobody is   the people who may put a designer on the order (orders.manage over it: POST /sales/orders/designer):
 *                                   their bell opens the order, whose list of questions offers "Give it to <designer>"; from then on that
 *                                   designer hears it, by the bell too
 *
 * `designersOn` is read by the words the worker reads ("Sent to Dina", "Sent to the office": ./heard.ts), by the order's questions
 * (sales/orders/floor-asks.ts) and by the bells, so they always say the same.
 */

type Client = FactoryClient | CommandTx

const ORDER_RECORD = 'SalesOrder'
const REQUEST_RECORD = 'PortalOrderRequest'

export interface DesignerOn {
  readonly id: string
  readonly name: string
}

const PERSON = (now: Date) => ({ id: true, displayName: true, roleAssignments: { where: liveAssignment(now), select: { allCompanies: true, companyIds: true, role: { select: { permissions: true } } } } }) as const satisfies Prisma.UserSelect
type Person = Prisma.UserGetPayload<{ select: ReturnType<typeof PERSON> }>

/** A factory designer of this company who answers the floor: reads its orders only while on them (threads/designer/contact isFactoryDesigner). */
function designsAt(person: Person, companyId: string): boolean {
  const held = new Set(person.roleAssignments.filter((row) => row.allCompanies || row.companyIds.includes(companyId)).flatMap((row) => row.role.permissions))
  return held.has(ORDERS_VIEW_OWN) && !held.has(ORDERS_VIEW) && held.has(PRODUCTION_CALLS_ANSWER)
}

const nameOf = (person: Person): DesignerOn => ({ id: person.id, name: person.displayName })

/** The factory designers of a company, by name: whom the office may give an order to. */
export async function designersOfCompany(db: Client, companyId: string, now: Date): Promise<DesignerOn[]> {
  const people = await db.user.findMany({ where: { status: 'ACTIVE', audience: 'OFFICE', roleAssignments: { some: { AND: [liveAssignment(now), { role: { permissions: { has: ORDERS_VIEW_OWN } } }] } } }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], select: PERSON(now) })
  return people.filter((person) => designsAt(person, companyId)).map(nameOf)
}

/** The active factory designers who are on each of these orders: put on it, or on the sent order it came from, by somebody else (sales/orders/on-the-order.ts). */
export async function designersOn(db: Client, orders: readonly { readonly id: string; readonly companyId: string }[], now: Date): Promise<Map<string, DesignerOn[]>> {
  const out = new Map<string, DesignerOn[]>()
  if (orders.length === 0) return out
  const orderIds = orders.map((order) => order.id)
  const requests = await db.portalOrderRequest.findMany({ where: { salesOrderId: { in: orderIds } }, select: { id: true, salesOrderId: true } })
  const orderOf = new Map<string, string>([...orderIds.map((id) => [id, id] as const), ...requests.flatMap((request) => (request.salesOrderId ? [[request.id, request.salesOrderId] as const] : []))])
  const follows = await db.recordFollower.findMany({
    where: { OR: [{ recordType: ORDER_RECORD, recordId: { in: orderIds } }, ...(requests.length > 0 ? [{ recordType: REQUEST_RECORD, recordId: { in: requests.map((request) => request.id) } }] : [])] },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { recordId: true, userId: true, createdById: true },
  })
  const given = follows.filter((row) => row.createdById === null || row.createdById !== row.userId)
  if (given.length === 0) return out
  const people = await db.user.findMany({ where: { id: { in: [...new Set(given.map((row) => row.userId))] }, status: 'ACTIVE', audience: 'OFFICE' }, select: PERSON(now) })
  for (const order of orders) {
    const on = people.filter((person) => designsAt(person, order.companyId) && given.some((row) => row.userId === person.id && orderOf.get(row.recordId) === order.id))
    if (on.length > 0) out.set(order.id, on.map(nameOf))
  }
  return out
}

/** The order a basket is made for; null: none (a basket for stock). */
async function orderOfBasket(db: Client, bundleId: string): Promise<{ readonly id: string; readonly companyId: string; readonly partyId: string; readonly number: string } | null> {
  const bundle = await db.bundle.findUnique({ where: { id: bundleId }, select: { workOrderSize: { select: { salesOrderLine: { select: { order: { select: { id: true, companyId: true, partyId: true, number: true } } } } } } } })
  return bundle?.workOrderSize.salesOrderLine?.order ?? null
}

const NAMES_MAX = 3

/** What the worker reads of a question that waits for a designer: the designers on the order by name, else that it is at the office. */
export async function designerHeard(db: Client, bundleId: string | null, now: Date) {
  const order = bundleId ? await orderOfBasket(db, bundleId) : null
  const on = order ? ((await designersOn(db, [order], now)).get(order.id) ?? []) : []
  const names = on.slice(0, NAMES_MAX).map((person) => person.name)
  // `now` says who of the floor has it on a screen: nobody of the floor has this one.
  return { at: on.length > 0 ? ('DESIGN_DESK' as const) : ('OFFICE' as const), now: false, names, more: on.length - names.length }
}

// ---- the bells -----------------------------------------------------------------------------------------------------------------------

const raised = andonEvents.find((event) => event.type === 'help_call.raised')!.payload
const answered = andonEvents.find((event) => event.type === 'help_call.answered')!.payload
const changed = andonEvents.find((event) => event.type === 'help_call.changed')!.payload
const followers = threadEvents.find((event) => event.type === 'thread.followers_changed')!.payload

const ASKED_DESIGNER = 'notifications.calls.askedDesigner' satisfies MessageKey
const ASKED_NO_DESIGNER = 'notifications.calls.askedNoDesigner' satisfies MessageKey

const ASK = { id: true, status: true, askTo: true, type: { select: { code: true } }, bundle: { select: { id: true, code: true } } } as const satisfies Prisma.HelpCallSelect
type Ask = Prisma.HelpCallGetPayload<{ select: typeof ASK }>
type Order = NonNullable<Awaited<ReturnType<typeof orderOfBasket>>>

const anchorOf = (callId: string): string => `designer-ask:${callId}`

/** What is asked, about which basket, in the language of who reads it: "Logo missing · B-0001J2". */
async function titleFor(tx: RuleContext['tx'], ask: Ask, companyId: string, userIds: readonly string[]): Promise<(userId: string) => string> {
  const kindOf = await kindForUsers(tx, ask.type.code, (await placeLocalesOf(tx, [companyId]))(companyId), userIds)
  return (userId) => [kindOf(userId), ask.bundle ? basketNameOfCode(ask.bundle.code) : null].filter(Boolean).join(' · ').slice(0, 80)
}

const noticeOf = (order: Order, ask: Ask, userId: string, messageKey: MessageKey, title: string): Draft => ({
  userId,
  category: 'ALERT',
  record: { type: ORDER_RECORD, id: order.id, label: order.number },
  companyId: order.companyId,
  anchor: anchorOf(ask.id),
  messageKey,
  params: { title, callId: ask.id },
  actorId: null,
})

/** May this person of the office hear the question: the designer on the order who answers it, or (nobody is on it) who may put one on it. */
async function hears(context: RuleContext, userId: string, order: Order, as: 'DESIGNER' | 'OFFICE'): Promise<boolean> {
  const reader = await context.reader(userId)
  if (!reader || !holds(reader.actor, HOME_VIEW)) return false
  const scope = { companyId: order.companyId, partyId: order.partyId }
  return as === 'DESIGNER' ? isFactoryDesigner(reader.actor, scope) && holds(reader.actor, PRODUCTION_CALLS_ANSWER) : can(reader.actor, ORDERS_MANAGE, scope)
}

/** The order of a changed follow row, with its open questions to the designer; null: another record, or none is open. */
async function openAsksOf(tx: RuleContext['tx'], recordType: string, recordId: string): Promise<{ readonly order: Order; readonly asks: readonly Ask[] } | null> {
  if (recordType !== ORDER_RECORD) return null
  const asks = await tx.helpCall.findMany({ where: { AND: [{ status: { in: [...OPEN_CALL_STATUSES] }, bundle: { is: { workOrderSize: { salesOrderLine: { is: { orderId: recordId } } } } } }, asksRoutedTo('DESIGNER')] }, orderBy: [{ sentAt: 'asc' }, { id: 'asc' }], take: 50, select: ASK })
  const order = asks.length === 0 ? null : await tx.salesOrder.findUnique({ where: { id: recordId }, select: { id: true, companyId: true, partyId: true, number: true } })
  return order ? { order, asks } : null
}

/**
 * A question as it is told when it is asked: to the designers on the order; while nobody is, to who may give it to one. `again`: it was answered by mistake and
 * waits once more: every designer on the order hears it who has no open notice of it (one may have come meanwhile), of the office only who had it.
 */
async function tellAsk(context: RuleContext, callId: string, again = false): Promise<Draft[]> {
  const ask = await context.tx.helpCall.findUnique({ where: { id: callId }, select: ASK })
  if (!ask?.bundle || !(OPEN_CALL_STATUSES as readonly string[]).includes(ask.status) || askTo(ask.type.code, ask.askTo) !== 'DESIGNER') return []
  const order = await orderOfBasket(context.tx, ask.bundle.id)
  if (!order) return []
  const on = (await designersOn(context.tx, [order], context.now)).get(order.id) ?? []
  const as = on.length > 0 ? 'DESIGNER' : 'OFFICE'
  const bells = again ? await bellsOfIt(context, { recordType: ORDER_RECORD, recordId: order.id, anchor: anchorOf(callId) }) : null
  const people = on.length > 0 ? on.map((person) => person.id).filter((userId) => !bells?.open.has(userId)) : (await context.people()).filter((userId) => bells === null || bells.over.has(userId))
  const title = await titleFor(context.tx, ask, order.companyId, people)
  const drafts: Draft[] = []
  for (const userId of people) if (await hears(context, userId, order, as)) drafts.push(noticeOf(order, ask, userId, on.length > 0 ? ASKED_DESIGNER : ASKED_NO_DESIGNER, title(userId)))
  return drafts
}

export const DESIGNER_ASK_RULES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'calls.designerAsked',
    events: ['help_call.raised'],
    drafts: (context: RuleContext, raw: unknown) => tellAsk(context, (raised.parse(raw) as { callId: string }).callId),
  },
  // Answered by mistake, and taken back: whoever had the question in the bell has it again.
  {
    name: 'calls.designerAskReopened',
    events: ['help_call.changed'],
    drafts: async (context: RuleContext, raw: unknown) => {
      const { callId, change } = changed.parse(raw) as { callId: string; change: string }
      return change === 'REOPENED' ? tellAsk(context, callId, true) : []
    },
  },
  // Answered, or taken back: the question waits for nobody, and its notices leave the bell.
  {
    name: 'calls.designerAskOver',
    events: ['help_call.answered'],
    drafts: async () => [],
    async settles(context: RuleContext, raw: unknown): Promise<readonly string[]> {
      const { callId } = answered.parse(raw) as { callId: string }
      const ask = await context.tx.helpCall.findUnique({ where: { id: callId }, select: ASK })
      // As it is now: solved by mistake and taken back before this ran, it waits again.
      if (!ask || isOpenCall(ask.status)) return []
      const order = ask.bundle ? await orderOfBasket(context.tx, ask.bundle.id) : null
      if (!order) return []
      const waiting = await context.tx.notification.findMany({ where: { recordType: ORDER_RECORD, recordId: order.id, anchor: anchorOf(callId), doneAt: null }, select: { id: true } })
      return waiting.map((row) => row.id)
    },
  },
  // A designer was put on the order while a question waits: it is theirs now, and the office's own notice of it is over.
  {
    name: 'calls.designerGiven',
    events: ['thread.followers_changed'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = followers.parse(raw) as { recordType: string; recordId: string }
      const open = await openAsksOf(context.tx, payload.recordType, payload.recordId)
      if (!open) return []
      const { order, asks } = open
      const on = (await designersOn(context.tx, [order], context.now)).get(order.id) ?? []
      if (on.length === 0) return []
      const told = await context.tx.notification.findMany({ where: { recordType: ORDER_RECORD, recordId: order.id, messageKey: ASKED_DESIGNER, userId: { in: on.map((person) => person.id) } }, select: { userId: true, anchor: true } })
      const drafts: Draft[] = []
      for (const person of on) {
        // One notice a person: the oldest question they were not told of (the order lists them all).
        const ask = asks.find((entry) => !told.some((row) => row.userId === person.id && row.anchor === anchorOf(entry.id)))
        if (ask && (await hears(context, person.id, order, 'DESIGNER'))) drafts.push(noticeOf(order, ask, person.id, ASKED_DESIGNER, (await titleFor(context.tx, ask, order.companyId, [person.id]))(person.id)))
      }
      return drafts
    },
    async settles(context: RuleContext, raw: unknown): Promise<readonly string[]> {
      const payload = followers.parse(raw) as { recordType: string; recordId: string }
      const open = await openAsksOf(context.tx, payload.recordType, payload.recordId)
      if (!open || !(await designersOn(context.tx, [open.order], context.now)).has(open.order.id)) return []
      const waiting = await context.tx.notification.findMany({ where: { recordType: ORDER_RECORD, recordId: open.order.id, messageKey: ASKED_NO_DESIGNER, anchor: { in: open.asks.map((ask) => anchorOf(ask.id)) }, doneAt: null }, select: { id: true } })
      return waiting.map((row) => row.id)
    },
  },
])

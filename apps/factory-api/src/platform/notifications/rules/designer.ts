import { businessDate } from '@nexus/factory-domain/core/time'
import type { MessageKey } from '@nexus/factory-domain/notifications/rules'
import type { ContactStep } from '@nexus/factory-domain/threads/designer/contact'
import type { DesignerPassKind, DesignerPassState } from '@nexus/factory-domain/threads/designer/passes'
import { events as threadEvents } from '@nexus/factory-domain/threads/events'
import { recordLabelOf } from '../../threads/labels'
import { mayContact, orderPlaceOf, type OrderType } from '../../threads/designer/office-contacts'
import { officeReadersOf } from '../../threads/office-readers'
import type { Draft, FanOutRule, RuleContext } from '../fan-out'

/**
 * What goes between a factory designer and a customer goes through the office (the designer's wall: platform/threads/designer), and the office
 * is told of all of it:
 *
 *   thread.designer_waits     APPROVAL to the office people who may pass it on: words for the customer, the wish to write. (A finished design has
 *                             its own note, which names them: approvals-out/design-to-office.ts.)
 *   thread.designer_wrote     FOLLOWING, the same people, once a day per designer and order: a designer the office lets write wrote to the customer
 *   thread.designer_answered  ASSIGNMENT to the designer: it was sent, it was not, a word of the customer was passed on (never what they did
 *                             themselves, never while the thing waits)
 *   thread.designer_contact   ASSIGNMENT to the designer: they may write now, the office passes on, or no contact
 *
 * WHO of the office: whoever may open a contact with this customer and reads its conversation — those who follow the order, else all of them (at most
 * TOLD_MAX). Never the customer's words, never what the designer wrote: who, and on which order.
 */

const TOLD_MAX = 20
const payloadOf = <T>(type: string, raw: unknown): T => (threadEvents.find((event) => event.type === type)!.payload as { parse(value: unknown): unknown }).parse(raw) as T

interface About {
  readonly record: Draft['record']
  readonly companyId: string
  readonly partyId: string
  readonly customer: string
}

async function aboutOf(context: RuleContext, recordType: string, recordId: string): Promise<About | null> {
  const place = await orderPlaceOf(context.tx, recordType as OrderType, recordId)
  const label = place ? await recordLabelOf(context.tx, recordType, recordId) : null
  const party = place ? await context.tx.party.findUnique({ where: { id: place.partyId }, select: { legalName: true, tradeName: true } }) : null
  return place && label !== null && party ? { record: { type: recordType, id: recordId, label }, companyId: place.companyId, partyId: place.partyId, customer: party.tradeName ?? party.legalName } : null
}

/** The office people who may pass a thing on: those who follow the order, else all of them; never the designer. */
async function passersOf(context: RuleContext, about: About, exceptId: string): Promise<string[]> {
  const { scope, people } = await officeReadersOf(context.tx, context.tenantId, { type: about.record.type, id: about.record.id }, context.now)
  const may = people.filter((person) => person.id !== exceptId && person.readsCustomer && mayContact(person.actor, scope))
  const following = may.filter((person) => person.follows)
  return (following.length > 0 ? following : may).slice(0, TOLD_MAX).map((person) => person.id)
}

const draft = (userId: string, about: About, category: Draft['category'], messageKey: MessageKey, actorId: string | null, params: Draft['params'] = {}): Draft => ({ userId, category, record: about.record, companyId: about.companyId, anchor: null, messageKey, params: { ...(actorId ? { actorId } : {}), ...params }, actorId })

const ANSWERED: Readonly<Partial<Record<`${DesignerPassKind}:${DesignerPassState}`, MessageKey>>> = {
  'MESSAGE:SENT': 'notifications.designer.sent',
  'MESSAGE:DECLINED': 'notifications.designer.declined',
  'DESIGN:SENT': 'notifications.designer.designSent',
  'DESIGN:DECLINED': 'notifications.designer.designDeclined',
  'ASK:DECLINED': 'notifications.designer.askDeclined',
  'SHOWN:SENT': 'notifications.designer.shown',
}
const CONTACT: Readonly<Record<ContactStep, MessageKey>> = { NONE: 'notifications.designer.contactNone', PASS: 'notifications.designer.contactPass', WRITE: 'notifications.designer.contactWrite' }

export const DESIGNER_RULES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'designer.waits',
    events: ['thread.designer_waits'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const event = payloadOf<{ passId: string; kind: DesignerPassKind; recordType: string; recordId: string; userId: string }>('thread.designer_waits', raw)
      if (event.kind !== 'MESSAGE' && event.kind !== 'ASK') return []
      const waits = await context.tx.designerPass.findUnique({ where: { id: event.passId }, select: { state: true } })
      const about = waits?.state === 'WAITS' ? await aboutOf(context, event.recordType, event.recordId) : null
      if (!about) return []
      const key: MessageKey = event.kind === 'ASK' ? 'notifications.designer.asksToWrite' : 'notifications.designer.waits'
      return (await passersOf(context, about, event.userId)).map((userId) => draft(userId, about, 'APPROVAL', key, event.userId, { customer: about.customer }))
    },
  },
  {
    name: 'designer.wrote',
    events: ['thread.designer_wrote'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const event = payloadOf<{ messageId: string; recordType: string; recordId: string; userId: string }>('thread.designer_wrote', raw)
      const message = await context.tx.message.findUnique({ where: { id: event.messageId }, select: { at: true, threadId: true } })
      const about = message ? await aboutOf(context, event.recordType, event.recordId) : null
      if (!message || !about) return []
      // The first of the day rings; the others count as new in the chat, as every message.
      const before = await context.tx.message.findFirst({ where: { threadId: message.threadId, direction: 'OUTBOUND', authorId: event.userId, id: { not: event.messageId }, at: { lt: message.at } }, orderBy: { at: 'desc' }, select: { at: true } })
      if (before && businessDate(before.at) === businessDate(message.at)) return []
      return (await passersOf(context, about, event.userId)).map((userId) => ({ ...draft(userId, about, 'FOLLOWING', 'notifications.designer.wrote', event.userId, { customer: about.customer }), anchor: `message:${event.messageId}` }))
    },
  },
  {
    name: 'designer.answered',
    events: ['thread.designer_answered'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const event = payloadOf<{ kind: DesignerPassKind; state: DesignerPassState; recordType: string; recordId: string; userId: string; byId: string }>('thread.designer_answered', raw)
      const key = ANSWERED[`${event.kind}:${event.state}`]
      if (!key || event.byId === event.userId || !(await context.reader(event.userId))) return []
      const about = await aboutOf(context, event.recordType, event.recordId)
      return about ? [draft(event.userId, about, 'ASSIGNMENT', key, event.byId)] : []
    },
  },
  {
    name: 'designer.contact',
    events: ['thread.designer_contact'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const event = payloadOf<{ step: ContactStep; recordType: string | null; recordId: string | null; userId: string; byId: string | null }>('thread.designer_contact', raw)
      // For all orders of a customer there is no one order to open: the designer reads it where they work (each order's own chat says it).
      if (event.recordType === null || event.recordId === null || event.byId === null || !(await context.reader(event.userId))) return []
      const about = await aboutOf(context, event.recordType, event.recordId)
      return about ? [draft(event.userId, about, 'ASSIGNMENT', CONTACT[event.step], event.byId)] : []
    },
  },
])

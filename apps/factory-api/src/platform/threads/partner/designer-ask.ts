import type { FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { portalDesignerName } from '@nexus/factory-domain/auth/partners/designer'
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import { DomainError } from '@nexus/factory-domain/core/errors'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { DESIGNER_ASK_NOTE, DESIGNER_ASK_WINDOW_MS, DESIGNER_ASKS_PER_DAY, designerAskAuthor, designerAskNote, designerAskWords, mayAskOn, type DesignerAskRefusal } from '@nexus/factory-domain/threads/designer/rules'
import { cleanBody } from '@nexus/factory-domain/threads/rules'
import { command, type CommandTx } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { heldRoles } from '../../auth/roles/access'
import { systemCallerOf } from '../../files/files'
import type { PartnerCaller } from '../../search/partner/session'
import { contactsInForce } from '../designer/contacts'
import { officeReadersOf } from '../office-readers'
import { mayOnThread, readsCustomerWords, type WallScope } from '../records'
import { ensureThread, officeRecord, writeMessage, type RecordRef } from '../threads'

/**
 * A customer asks for the factory's designer from a portal thread — POST /portal/threads/<type>/<id>/messages {body, askFactoryDesigner:
 * true} (platform/threads/partner/service.ts), and the one-press "Ask for help with the graphics" of an order
 * (modules/sales/portal-orders/designer-help.ts). The ask always reaches the OFFICE (the designer's wall, factory-domain
 * threads/designer/contact): the office decides who helps. The named designer is asked too only where the office lets them write to this
 * customer; the portal offers the question by name only then (GET /portal/factory-designer).
 *
 *   before the post   `planDesignerAsk`: the record is of a type the customer writes on, else 409 in the portal's words
 *                     (refusal/DESIGNER_NOT_HERE) and nothing is posted. Over the cap (the customer's asks in 24 hours, counted by its own
 *                     notes), the message is posted WITHOUT the ask and the answer says so.
 *   after the post    `askDesignerAfterPost`: ONE command in the tenant's system scope — the office-only INTERNAL NOTE (author
 *                     "<customer> (portal)", SYSTEM) "<customer> … asks for help with the graphics" (never the customer's words) that names the
 *                     office people who act on the customer's orders here (those who follow the record, else everybody who may), and the
 *                     named designer who may read it (MessageMention, a MENTIONED follow, the urgent MENTION bell + mail by preference —
 *                     the bell names who asks and the record: notifications/rules/threads.ts), and
 *                     `thread.factory_designer_asked` (ids only). A repeated Idempotency-Key writes no second note.
 * The partner role reads no internal note: the customer never sees the note, nor whether anyone read it. The DB guards stay as they
 * are: the mention rides on an internal note, as the threads guard demands.
 */

/** The most office people one ask rings. */
const ASK_RINGS_MAX = 20

type Reader = FactoryClient | CommandTx

interface SlotPerson {
  readonly id: string
  readonly name: string
  readonly active: boolean
}

/** The customer's slot (the designer, then the backup) and the one name its people read. */
async function slotOf(db: Reader, partyId: string): Promise<{ people: SlotPerson[]; name: string | null }> {
  const row = await db.portalSettings.findUnique({ where: { id: partyId }, select: { factoryDesignerId: true, factoryDesignerBackupId: true } })
  const ids = [row?.factoryDesignerId ?? null, row?.factoryDesignerBackupId ?? null]
  const users = await db.user.findMany({ where: { id: { in: ids.filter((id): id is string => id !== null) } }, select: { id: true, displayName: true, audience: true, status: true } })
  const person = (id: string | null): SlotPerson | null => {
    const user = id === null ? undefined : users.find((entry) => entry.id === id)
    return user ? { id: user.id, name: user.displayName, active: user.audience === 'OFFICE' && user.status === 'ACTIVE' } : null
  }
  const [designer, backup] = [person(ids[0]!), person(ids[1]!)]
  return { people: [designer, backup].filter((entry): entry is SlotPerson => entry !== null), name: portalDesignerName({ designer, backup }) }
}

/** The slot people who read what the customer writes on the record now: ACTIVE, their live office roles reading it over its wall scope, and no designer the office keeps from the customer. */
async function readersOf(db: Reader, tenantId: string, people: readonly SlotPerson[], recordType: string, scope: WallScope, now: Date): Promise<string[]> {
  const out: string[] = []
  for (const person of people) {
    if (!person.active) continue
    const grants = sessionGrants({ requireMfa: false }, await heldRoles(db, person.id, now), true)
    const actor: Actor = { audience: 'office', tenantId, userId: person.id, grants, ...(await contactsInForce(db, person.id, grants, now)) }
    if (mayOnThread(actor, THREADS_READ, recordType, scope) && readsCustomerWords(actor, recordType, scope)) out.push(person.id)
  }
  return out
}

/** The office people an ask rings: who may act on the customer's orders here and reads its words — those who follow the record, else all of them. */
async function officeRungOf(db: Reader, tenantId: string, ref: RecordRef, now: Date): Promise<string[]> {
  const { scope, people } = await officeReadersOf(db, tenantId, ref, now)
  const may = people.filter((person) => person.readsCustomer && can(person.actor, ORDERS_MANAGE, { companyId: scope.companyId, partyId: scope.partyId }))
  const following = may.filter((person) => person.follows)
  return (following.length > 0 ? following : may).slice(0, ASK_RINGS_MAX).map((person) => person.id)
}

const customerNameOf = async (db: Reader, partyId: string): Promise<string> => {
  const party = await db.party.findUnique({ where: { id: partyId }, select: { legalName: true, tradeName: true } })
  return party ? (party.tradeName ?? party.legalName) : ''
}

export interface DesignerAskPlan {
  /** The name the customer reads ("We asked Giulia Verdi."); null: the office has the ask and names nobody. */
  readonly name: string | null
  /** The customer's name as the note and the bell say it. */
  readonly customer: string
  /** Over the cap: the message goes without the ask. */
  readonly capped: boolean
}

/** Checked BEFORE the post (see the file's head): the plan, or a 409 in the person's words (nothing is posted). */
export async function planDesignerAsk(request: FastifyRequest, caller: PartnerCaller, ref: RecordRef): Promise<DesignerAskPlan> {
  const locale = caller.session.person.locale
  const refuse = (word: DesignerAskRefusal): DomainError => {
    const words = designerAskWords(word, locale)
    return new DomainError('conflict', words, [{ path: `refusal/DESIGNER_${word}`, message: words }])
  }
  if (!mayAskOn(ref.type)) throw refuse('NOT_HERE')
  const partyId = caller.context.partyId
  return systemCallerOf(request)(caller.context.tenantId).withClient(async (db) => {
    const slot = await slotOf(db, partyId)
    const now = serverClock.now()
    const { scope } = await officeRecord(db, ref)
    const named = slot.name !== null && (await readersOf(db, caller.context.tenantId, slot.people, ref.type, scope, now)).length > 0
    const customer = await customerNameOf(db, partyId)
    // The customer's asks in the last 24 hours: its own notes (their author is the customer's portal), on any of its threads.
    const asks = await db.message.count({
      where: { direction: DESIGNER_ASK_NOTE.direction, authorKind: DESIGNER_ASK_NOTE.authorKind, authorName: designerAskAuthor(customer), thread: { partyId }, at: { gte: new Date(now.getTime() - DESIGNER_ASK_WINDOW_MS) } },
    })
    return { name: named ? slot.name : null, customer, capped: asks >= DESIGNER_ASKS_PER_DAY }
  })
}

export interface DesignerAskAnswer {
  readonly asked: boolean
  /** The name asked (null: the office has it, or not asked). */
  readonly name: string | null
  /** "We asked Giulia Verdi." / "Our team reads it and asks our designer." / why not this time, in the person's language. */
  readonly words: string
}

/** The answer of a post over the cap: sent, without the ask. */
export const cappedAnswer = (caller: PartnerCaller): DesignerAskAnswer => ({ asked: false, name: null, words: designerAskWords('CAPPED', caller.session.person.locale) })

/** Right after the post (see the file's head): the note that mentions the slot people, and its event, in ONE system command. */
export async function askDesignerAfterPost(request: FastifyRequest, caller: PartnerCaller, ref: RecordRef, posted: { readonly message: { readonly id: string } }, plan: DesignerAskPlan, idempotencyKey?: string): Promise<DesignerAskAnswer> {
  const tenantId = caller.context.tenantId
  const partyId = caller.context.partyId
  const { result } = await command(
    systemCallerOf(request)(tenantId),
    { name: 'threads.askFactoryDesigner', idempotencyKey: idempotencyKey ? `${idempotencyKey}:designer` : undefined, input: { recordType: ref.type, recordId: ref.id, messageId: posted.message.id } },
    async (tools) => {
      const { thread } = await ensureThread(tools, ref, null)
      // The people again, inside the command (a role may have moved since the check).
      const designers = await readersOf(tools.tx, tenantId, (await slotOf(tools.tx, partyId)).people, ref.type, (await officeRecord(tools.tx, ref)).scope, tools.now)
      const readers = [...new Set([...designers, ...(await officeRungOf(tools.tx, tenantId, ref, tools.now))])]
      if (readers.length === 0) {
        tools.audit({ recordType: 'Thread', recordId: thread.id, companyId: thread.companyId, siteId: thread.siteId, after: { factoryDesignerAsked: false, messageId: posted.message.id } })
        return null
      }
      const note = await writeMessage(tools, thread, {
        direction: DESIGNER_ASK_NOTE.direction,
        channel: DESIGNER_ASK_NOTE.channel,
        author: { kind: DESIGNER_ASK_NOTE.authorKind, id: null, name: designerAskAuthor(plan.customer) },
        bodyText: cleanBody(designerAskNote(plan.customer)),
        mentions: readers,
      })
      tools.emit({ type: 'thread.factory_designer_asked', subject: thread.recordId, companyId: thread.companyId, payload: { threadId: thread.id, messageId: posted.message.id, noteId: note.id, recordType: thread.recordType, recordId: thread.recordId } })
      return note.id
    },
  )
  const locale = caller.session.person.locale
  if (result === null || plan.name === null) return { asked: result !== null, name: null, words: designerAskWords('TO_OFFICE', locale) }
  return { asked: true, name: plan.name, words: designerAskWords('ASKED', locale, plan.name) }
}

/** "Ask for help with the graphics" after its message: the same note to the office (never by name). */
export async function askOfficeForGraphics(request: FastifyRequest, caller: PartnerCaller, ref: RecordRef, posted: { readonly message: { readonly id: string } }, idempotencyKey?: string): Promise<void> {
  const customer = await systemCallerOf(request)(caller.context.tenantId).withClient((db) => customerNameOf(db, caller.context.partyId))
  await askDesignerAfterPost(request, caller, ref, posted, { name: null, customer, capped: false }, idempotencyKey)
}

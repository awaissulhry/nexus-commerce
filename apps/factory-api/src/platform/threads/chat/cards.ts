import type { FastifyRequest } from 'fastify'
import type { Prisma } from '@nexus/factory-db'
import type { ApprovalKind } from '@nexus/factory-domain/approvals-out/kinds'
import { PORTAL_APPROVALS_VIEW } from '@nexus/factory-domain/approvals-out/permissions'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { PORTAL_APPROVE } from '@nexus/factory-domain/auth/partners/permissions'
import { ValidationError } from '@nexus/factory-domain/core/errors'
import { asMoney, type Money } from '@nexus/factory-domain/money/marked'
import { newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { eventFor } from '@nexus/factory-domain/events/define'
import { CHAT_WAIT_MS } from '@nexus/factory-domain/threads/chat/waiting'
import { events as threadEvents } from '@nexus/factory-domain/threads/events'
import { command } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { checkYes, evidenceOf, questionsOfChat, type ChatQuestion } from '../../approvals-out/answer'
import { systemCallerOf } from '../../files/files'
import { partyReaders } from '../../portal/tasks/people'
import { partnerCallerOf, partnerReaderOf, type PartnerCaller } from '../../search/partner/session'
import type { CardKind } from './card-kinds'
import { chatReaderOf, openChat, type ChatKey } from './chat-reader'
import { ownPortalWaiting, type PortalWaitingView } from './portal-waiting'

/**
 * What waits for the customer's answer in this chat, as cards with their buttons (GET /portal/chat/threads/:type/:id/cards): a design to look at, a
 * change the factory answered, a new price, anything else it asked. The questions are the ones of "Waiting for you" (platform/approvals-out); a card
 * is only where they stand in the chat they belong to, and it is gone the moment somebody of the customer answered.
 *
 *   the money wall   a question with an amount shows a person who sees no prices that there IS one and who of theirs answers it: no sum, no words of
 *                    the question (they may name it), no picture, no button. The sums that do stand here carry the price mark, so the API's own filter
 *                    takes them out of every answer to a reader without that right a second time.
 *   one tap          "Yes" to designs, and to a change the factory answered: POST …/cards/yes. It waits its ten seconds on the server like a message
 *                    (ChatWait `answers`), then it is that person's own answer, with their name. Everything else opens the question's own window.
 */

const messageWaits = threadEvents.find((event) => event.type === 'thread.message_waits')!

/** The kinds that are a drawing to look at: several of one chat are one card. */
const DESIGN: ReadonlySet<ApprovalKind> = new Set(['PROOF', 'ARTWORK'])
const ONE_TAP: ReadonlySet<ApprovalKind> = new Set(['PROOF', 'ARTWORK', 'COUNTER_OFFER'])
/** The counter-offer's own line that says a price applies (factory-domain counterFactsOf). */
const PRICE_LABELS: ReadonlySet<string> = new Set(['Price', 'Costo'])
/** The pictures a card shows (how many there are stands on the last). */
const PICTURES = 4

export interface ChatCard {
  readonly id: string
  readonly kind: CardKind
  readonly requests: { readonly id: string; readonly version: number }[]
  /** Which kind of question each is ("Design proof", "Revised order"), and what it is about; null behind the money wall. */
  readonly about: { readonly it: string; readonly en: string } | null
  readonly question: string | null
  readonly facts: { readonly label: string; readonly value: string }[]
  readonly pictures: { readonly id: string; readonly originalName: string; readonly contentType: string }[]
  readonly files: number
  /** An amount goes with it. */
  readonly priced: boolean
  /** `extra`: on top of the order; else what the order comes to (before it was …). */
  readonly money: Money<'price', { readonly currency: string; readonly now: number; readonly before: number | null; readonly extra: boolean } | null>
  readonly answers: 'YOU' | 'COLLEAGUE'
  /** COLLEAGUE: who of the reader's own company answers it, by name (none: nobody can now). */
  readonly who: string[]
  readonly oneTap: boolean
  readonly dueAt: string
}

const kindOf = (kind: ApprovalKind, priced: boolean): CardKind => (DESIGN.has(kind) ? 'DESIGN' : kind === 'COUNTER_OFFER' ? 'CHANGE' : priced ? 'PRICE' : kind === 'REPROMISE' ? 'DATE' : 'OTHER')

/** GET /portal/chat/threads/:recordType/:recordId/cards */
export async function chatCards(request: FastifyRequest, key: ChatKey): Promise<{ cards: ChatCard[] }> {
  const caller = partnerCallerOf(request)
  await openChat(chatReaderOf(request), key) // the chat's own walls: not theirs, not found
  const now = serverClock.now()
  const questions = await questionsOfChat(request, key, now)
  if (questions.length === 0) return { cards: [] }
  const colleagues = questions.every((question) => question.may.mine) ? [] : await partnerReaderOf(request, caller).inTenant((client) => partyReaders(client, caller.context.tenantId, caller.context.partyId, caller.session.company.id, now))
  const at = { companyId: caller.session.company.id, partyId: caller.context.partyId }
  /** Who of theirs answers it: the approver they named, else everybody who may (and sees prices, when an amount goes with it). */
  const whoAnswers = (question: ChatQuestion): string[] =>
    question.may.named !== null ? [question.may.named] : colleagues.filter((person) => person.personId !== caller.context.actorId && can(person.actor, PORTAL_APPROVE, at) && can(person.actor, PORTAL_APPROVALS_VIEW, at) && (!question.may.priced || heldGrains(person.actor).has('price'))).map((person) => person.displayName).slice(0, 3)
  // The sum of a priced change, read as the tenant: only for a reader who sees prices (the others have no page of it).
  const offers = questions.filter((question) => question.page !== null && question.may.priced && question.row.kind === 'COUNTER_OFFER')
  const fees = offers.length === 0 ? new Map<string, Extra>() : await partnerReaderOf(request, caller).inTenant(async (client) => {
    const rows = await client.orderChangeRequest.findMany({ where: { id: { in: offers.map((question) => question.row.recordId) }, partyId: caller.context.partyId, counterFee: { not: null } }, select: { id: true, counterFee: true, orderId: true } })
    const orders = new Map((await client.salesOrder.findMany({ where: { id: { in: rows.map((row) => row.orderId) } }, select: { id: true, currency: true } })).map((order) => [order.id, order.currency]))
    return new Map(rows.flatMap((row) => (orders.has(row.orderId) ? [[row.id, { currency: orders.get(row.orderId)!, fee: row.counterFee! }] as const] : [])))
  })
  const cards = questions.map((question) => cardOf(question, whoAnswers, fees.get(question.row.recordId) ?? null))
  return { cards: together(cards) }
}

/** What a counter-offer asks on top of the order (minor units), for a reader who sees prices. */
type Extra = { readonly currency: string; readonly fee: number }

function cardOf(question: ChatQuestion, whoAnswers: (question: ChatQuestion) => string[], extra: Extra | null): ChatCard {
  const { row, may, page } = question
  const kind = row.kind as ApprovalKind
  const { priced } = may
  const base = { id: row.id, requests: [{ id: row.id, version: row.version }], priced, answers: may.mine ? ('YOU' as const) : ('COLLEAGUE' as const), who: may.mine ? [] : whoAnswers(question), dueAt: row.dueAt.toISOString() }
  // Behind the money wall: that there is one, and who answers it. Nothing of what it says.
  if (!page) return { ...base, kind: 'PRICE', about: null, question: null, facts: [], pictures: [], files: 0, money: asMoney('price', null), oneTap: false }
  const order = page.content.revisedOrder
  // With its sum on the card the line "your buyer sees the price" says nothing more.
  const facts = extra ? page.content.facts.filter((fact) => !PRICE_LABELS.has(fact.label)) : page.content.facts
  const pictures = page.files.filter((file) => file.contentType.startsWith('image/'))
  return {
    ...base,
    kind: kindOf(kind, priced),
    about: page.request.words,
    question: page.request.question,
    facts: facts.slice(0, 6),
    pictures: pictures.slice(0, PICTURES).map((file) => ({ id: file.id, originalName: file.originalName, contentType: file.contentType })),
    files: page.files.length,
    money: asMoney('price', order ? { currency: order.currency, now: order.grossAmountAfter, before: order.grossAmountBefore, extra: false } : extra ? { currency: extra.currency, now: extra.fee, before: null, extra: true } : null),
    oneTap: may.mine && ONE_TAP.has(kind),
  }
}

/** Several designs of one chat that this person answers are one card: looked at together, one yes for all. */
function together(cards: readonly ChatCard[]): ChatCard[] {
  const designs = cards.filter((card) => card.kind === 'DESIGN' && card.oneTap)
  if (designs.length < 2) return [...cards]
  const first = designs[0]!
  const all: ChatCard = {
    ...first,
    requests: designs.flatMap((card) => card.requests),
    question: null,
    facts: [],
    pictures: designs.flatMap((card) => card.pictures.slice(0, 1)).concat(designs.flatMap((card) => card.pictures.slice(1))).slice(0, PICTURES),
    files: designs.reduce((sum, card) => sum + card.files, 0),
  }
  return cards.flatMap((card) => (card === first ? [all] : designs.includes(card) ? [] : [card]))
}

/** POST /portal/chat/threads/:recordType/:recordId/cards/yes: every check now, then it waits its ten seconds. */
export async function sayYesInChat(request: FastifyRequest, key: ChatKey, input: { readonly requests: readonly { readonly id: string; readonly version: number }[] }, idempotencyKey?: string): Promise<{ waiting: PortalWaitingView }> {
  const caller = partnerCallerOf(request)
  const opened = await openChat(chatReaderOf(request), key)
  const requests = [...new Map(input.requests.map((one) => [one.id, one])).values()]
  const now = serverClock.now()
  const here = new Map((await questionsOfChat(request, key, now)).map((question) => [question.row.id, question]))
  const strange = requests.findIndex((one) => !here.has(one.id) || !ONE_TAP.has(here.get(one.id)!.row.kind as ApprovalKind))
  if (requests.length === 0 || strange !== -1) throw new ValidationError('Answered or changed meanwhile: read the chat again.', [{ path: `body/requests/${Math.max(strange, 0)}`, message: 'Answered or changed meanwhile: read the chat again.' }])
  const typedName = caller.session.person.displayName
  for (const one of requests) await checkYes(request, one.id, { typedName, version: one.version }, now)
  const waitId = await waits(request, caller, key, opened.companyId, { requests, typedName }, idempotencyKey)
  return { waiting: await ownPortalWaiting(request, waitId) }
}

async function waits(request: FastifyRequest, caller: PartnerCaller, key: ChatKey, companyId: string | null, yes: { readonly requests: readonly { readonly id: string; readonly version: number }[]; readonly typedName: string }, idempotencyKey: string | undefined): Promise<string> {
  const extra = { typedName: yes.typedName, versions: Object.fromEntries(yes.requests.map((one) => [one.id, one.version])), evidence: { ...evidenceOf(request) } }
  const { result } = await command(
    systemCallerOf(request)(caller.context.tenantId),
    { name: 'portal.chatYes', idempotencyKey: idempotencyKey ? `${caller.context.actorId}.${idempotencyKey}` : undefined, input: { recordType: key.type, recordId: key.id, personId: caller.context.actorId, requests: yes.requests.map((one) => ({ ...one })) } },
    async (tools) => {
      const id = newId()
      const goesAt = new Date(tools.now.getTime() + CHAT_WAIT_MS)
      await tools.tx.chatWait.create({
        data: { id, companyId, partyId: caller.context.partyId, recordType: key.type, recordId: key.id, authorId: caller.context.actorId, fromPortal: true, portalCompanyId: caller.session.company.id, answers: yes.requests.map((one) => one.id), bodyText: '', attachmentFileIds: [], extra: extra as Prisma.InputJsonObject, state: 'WAITS', goesAt, createdAt: tools.now, updatedAt: tools.now },
        select: { id: true },
      })
      tools.audit({ recordType: 'ChatWait', recordId: id, companyId, after: { recordType: key.type, recordId: key.id, byPortalPerson: caller.context.actorId, state: 'WAITS', goesAt: goesAt.toISOString(), yesTo: yes.requests.map((one) => one.id) } })
      tools.emit(eventFor(messageWaits, { subject: key.id, companyId, siteId: null, payload: { waitId: id, recordType: key.type, recordId: key.id, goesAt: goesAt.toISOString() } }))
      return { waitId: id }
    },
  )
  return result.waitId
}

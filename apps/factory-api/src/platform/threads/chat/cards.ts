import type { FastifyRequest } from 'fastify'
import { undoShownUntil } from '@nexus/factory-domain/approvals-out/hold'
import type { ApprovalKind } from '@nexus/factory-domain/approvals-out/kinds'
import { PORTAL_APPROVALS_VIEW } from '@nexus/factory-domain/approvals-out/permissions'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { PORTAL_APPROVE } from '@nexus/factory-domain/auth/partners/permissions'
import { asMoney, type Money } from '@nexus/factory-domain/money/marked'
import { can } from '@nexus/factory-domain/core/permissions'
import { serverClock } from '../../../core/time'
import { questionsOfChat, type ChatAnswer, type ChatQuestion } from '../../approvals-out/answer'
import { partyReaders } from '../../portal/tasks/people'
import { partnerCallerOf, partnerReaderOf } from '../../search/partner/session'
import type { CardKind } from './card-kinds'
import { chatReaderOf, openChat, type ChatKey } from './chat-reader'

/**
 * What waits for the customer's answer in this chat, as cards with their buttons (GET /portal/chat/threads/:type/:id/cards): a design to look at, a
 * change the factory answered, a new price, anything else it asked. The questions are the ones of "Waiting for you" (platform/approvals-out); a card
 * is only where they stand in the chat they belong to, and it is gone the moment somebody of the customer answered.
 *
 *   the money wall   a question with an amount shows a person who sees no prices that there IS one and who of theirs answers it: no sum, no words of
 *                    the question (they may name it), no picture, no button. The sums that do stand here carry the price mark, so the API's own filter
 *                    takes them out of every answer to a reader without that right a second time.
 *   one tap          Only where everything it says stands on the card: each design with every picture of it, a change with every line. A PDF, a fifth
 *                    picture, a drawing no browser shows: "Look and answer", its window. Then "Yes" is the portal's one way to answer (POST /portal/approvals/hold), which waits its
 *                    seconds with Undo and then is that person's own answer. One whose answer waits already is no card. Everything else opens its window.
 */

/** The kinds that are a drawing to look at: several of one chat are one card. */
const DESIGN: ReadonlySet<ApprovalKind> = new Set(['PROOF', 'ARTWORK'])
const ONE_TAP: ReadonlySet<ApprovalKind> = new Set(['PROOF', 'ARTWORK', 'COUNTER_OFFER'])
/** The counter-offer's own line that says a price applies (factory-domain counterFactsOf). */
const PRICE_LABELS: ReadonlySet<string> = new Set(['Price', 'Costo'])
/** The pictures a card shows (how many there are stands on the last), and the lines of a change. */
const PICTURES = 4
const FACTS = 6
/** What every browser draws; a PDF, a HEIC photo or a drawing file is no picture on a card. */
const DRAWN = /^image\/(png|jpe?g|webp|gif|avif)$/i
const isDesign = (question: ChatQuestion): boolean => question.may.mine && DESIGN.has(question.row.kind as ApprovalKind)

export interface ChatCard {
  readonly id: string
  readonly kind: CardKind
  /** `files`: every file of it as this card was made: the yes says what it was for. */
  readonly requests: { readonly id: string; readonly version: number; readonly files: string[] }[]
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

/** What this reader answered here a moment ago and can still take back, all of it with one Undo. */
export interface ChatSaid {
  readonly holdIds: string[]
  /** How many got a yes, how many a wish to change. */
  readonly yes: number
  readonly change: number
  /** How long Undo still stands, by the server's clock (0: it is on its way to the factory). */
  readonly inMs: number
}
function saidOf(answered: readonly ChatAnswer[], now: Date): ChatSaid | null {
  if (answered.length === 0) return null
  const change = answered.filter((one) => one.decision === 'REFUSED').length
  return { holdIds: answered.map((one) => one.holdId), yes: answered.length - change, change, inMs: Math.min(...answered.map((one) => Math.max(0, (undoShownUntil({ state: 'WAITING', finalAt: one.finalAt }, now)?.getTime() ?? 0) - now.getTime()))) }
}

/** GET /portal/chat/threads/:recordType/:recordId/cards */
export async function chatCards(request: FastifyRequest, key: ChatKey): Promise<{ cards: ChatCard[]; said: ChatSaid | null }> {
  const caller = partnerCallerOf(request)
  await openChat(chatReaderOf(request), key) // the chat's own walls: not theirs, not found
  const now = serverClock.now()
  const { questions, answered } = await questionsOfChat(request, key, now)
  const said = saidOf(answered, now)
  if (questions.length === 0) return { cards: [], said }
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
  return { cards: together(cards, new Set(questions.filter(isDesign).map((question) => question.row.id))), said }
}

/** What a counter-offer asks on top of the order (minor units), for a reader who sees prices. */
type Extra = { readonly currency: string; readonly fee: number }

function cardOf(question: ChatQuestion, whoAnswers: (question: ChatQuestion) => string[], extra: Extra | null): ChatCard {
  const { row, may, page } = question
  const kind = row.kind as ApprovalKind
  const { priced } = may
  const base = { id: row.id, requests: [{ id: row.id, version: row.version, files: page?.files.map((file) => file.id) ?? [] }], priced, answers: may.mine ? ('YOU' as const) : ('COLLEAGUE' as const), who: may.mine ? [] : whoAnswers(question), dueAt: row.dueAt.toISOString() }
  // Behind the money wall: that there is one, and who answers it. Nothing of what it says.
  if (!page) return { ...base, kind: 'PRICE', about: null, question: null, facts: [], pictures: [], files: 0, money: asMoney('price', null), oneTap: false }
  const order = page.content.revisedOrder
  // With its sum on the card the line "your buyer sees the price" says nothing more.
  const facts = extra ? page.content.facts.filter((fact) => !PRICE_LABELS.has(fact.label)) : page.content.facts
  const pictures = page.files.filter((file) => DRAWN.test(file.contentType))
  // One that shows prices is not on the card of who sees none: then the whole question is looked at first.
  const allOnCard = page.moreFiles === 0 && pictures.length === page.files.length && pictures.length <= PICTURES && facts.length <= FACTS && (!DESIGN.has(kind) || pictures.length > 0)
  return {
    ...base,
    kind: kindOf(kind, priced),
    about: page.request.words,
    question: page.request.question,
    facts: facts.slice(0, FACTS),
    pictures: pictures.slice(0, PICTURES).map((file) => ({ id: file.id, originalName: file.originalName, contentType: file.contentType })),
    files: page.files.length,
    money: asMoney('price', order ? { currency: order.currency, now: order.grossAmountAfter, before: order.grossAmountBefore, extra: false } : extra ? { currency: extra.currency, now: extra.fee, before: null, extra: true } : null),
    oneTap: may.mine && ONE_TAP.has(kind) && allOnCard,
  }
}

/** Several designs of one chat that this person answers are one card: looked at together, one yes for all — on the card only while all of them are on it. */
function together(cards: readonly ChatCard[], designIds: ReadonlySet<string>): ChatCard[] {
  const designs = cards.filter((card) => designIds.has(card.id))
  if (designs.length < 2) return [...cards]
  const first = designs[0]!
  const files = designs.reduce((sum, card) => sum + card.files, 0)
  const all: ChatCard = {
    ...first,
    requests: designs.flatMap((card) => card.requests),
    question: null,
    facts: [],
    pictures: designs.flatMap((card) => card.pictures.slice(0, 1)).concat(designs.flatMap((card) => card.pictures.slice(1))).slice(0, PICTURES),
    files,
    oneTap: designs.every((card) => card.oneTap) && files <= PICTURES,
  }
  return cards.flatMap((card) => (card === first ? [all] : designs.includes(card) ? [] : [card]))
}

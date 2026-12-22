import type { FactoryClient } from '@nexus/factory-db'
import { minorPlaces, type CurrencyCode } from '@nexus/factory-domain/core/money'
import { KIND_RULES, ORDER_REQUEST_RECORD, type ApprovalLocale } from '@nexus/factory-domain/approvals-out/kinds'
import { dueAtFor } from '@nexus/factory-domain/approvals-out/rules'
import { formatMoney } from '@nexus/factory-domain/documents/format'
import { linkTokenHash } from '@nexus/factory-domain/links/token'
import { isTaskFor } from '@nexus/factory-domain/portal/tasks/rules'
import { askSpeaksOf, lineSumOf, PRICE_CHANGED_AGAIN, priceQuestion, type SizePrice } from '@nexus/factory-domain/sales/order-price/rules'
import { ORDERS_MANAGE, ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import type { CommandTools, CommandTx } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { orderEndedWords, sameWords, words, type RecordAdapter, type RequestRef } from '../../../platform/approvals-out/adapter'
import { withdrawOpenInCancel, writeAskInCommand } from '../../../platform/approvals-out/office'
import { checkRecipientRule, suppressedAmong } from '../../../platform/email-out/outbound'
import { partnerRecordWords, partnerRefsOf, RECORD_WORDS } from '../../../platform/portal/tasks/partner-label'
import { partyReaders } from '../../../platform/portal/tasks/people'
import type { RevisedAsk } from '../orders/ask-revised'
import { askedLinesOf, priceFactsOf, priceRecordOf, type PriceFacts, type PriceRecord, type Reader } from './facts'

/**
 * OUR PRICE FOR ONE ORDER, asked of its customer (the approvals engine, kind ORDER_PRICE): on its request before the Confirm, on the order after
 * it. The customer reads each line with its price and the sum, and says yes, or that it is too high and why. It is asked quietly: it waits on
 * their Home at once, the mail and the bell follow ten minutes later, so a wrong price taken back in time is never mailed. Nothing of the order
 * waits for the answer.
 *
 *   who answers   a person of the customer who approves and sees prices, or the contact for its orders by the mailed link
 *   the prices    those kept with the ask (the audit row orders.priceGiven): an answer is an answer to them; typed again, the old ask is taken back
 *   the words     the answer stays on the ask itself, never in the order's chat: people without the price right read that chat
 */
export const recordTypeOf = (record: Pick<PriceRecord, 'kind'>): string => (record.kind === 'REQUEST' ? ORDER_REQUEST_RECORD : 'SalesOrder')
const labelOf = (record: Pick<PriceRecord, 'number'>) => (record.number ? sameWords(record.number) : RECORD_WORDS.draftOrder)

/** Somebody of the customer may answer it in the portal now. */
export async function heardInPortal(db: Reader, tenantId: string, record: Pick<PriceRecord, 'companyId' | 'partyId'>, now: Date): Promise<boolean> {
  return (await partyReaders(db, tenantId, record.partyId, record.companyId, now)).some((person) => isTaskFor(person.actor, { kind: 'ACCEPT_PRICE', companyId: record.companyId, partyId: record.partyId }))
}

/** Every ask of this order's price that still waits, taken back. */
export async function withdrawPriceAsks(tools: CommandTools, context: OfficeContext, record: PriceRecord, why: string): Promise<number> {
  const open = await tools.tx.approvalRequest.findMany({ where: { kind: 'ORDER_PRICE', status: 'OPEN', recordId: { in: [...new Set([record.id, ...record.requestIds])] } }, select: { id: true } })
  for (const row of open) await withdrawOpenInCancel(tools, row.id, context.actorId, why)
  return open.length
}
export const askedAnew = (locale: ApprovalLocale): string => PRICE_CHANGED_AGAIN[locale]

/** The ask itself, inside the command that wrote the prices. */
export async function askPriceInCommand(tools: CommandTools, context: OfficeContext, record: PriceRecord, ask: RevisedAsk): Promise<void> {
  const { tx, now } = tools
  const type = recordTypeOf(record)
  const to = ask.to !== null && (await suppressedAmong(tx, [ask.to])).size === 0 ? ask.to : null
  const sentOutside = to ? await checkRecipientRule(tx, { recordParty: record.partyId, to: [to], pathOf: () => 'contactId' }) : []
  const label = labelOf(record)
  const dueAt = dueAtFor('ORDER_PRICE', null, now)
  const question = priceQuestion(ask.locale)
  const refs = await partnerRefsOf(tx, record.partyId, [{ type, id: record.id }], [])
  await writeAskInCommand(tools, {
    requestId: ask.requestId,
    linkId: ask.linkId,
    tokenHash: linkTokenHash(ask.token),
    kind: 'ORDER_PRICE',
    recordType: type,
    recordId: record.id,
    record: { companyId: record.companyId, siteId: null, label },
    partyId: record.partyId,
    contactId: to ? ask.contactId : null,
    to,
    send: to !== null,
    question,
    dueAt,
    locale: ask.locale,
    actorId: context.actorId,
    sender: ask.sender,
    mailFacts: { companyName: ask.companyName, kind: 'ORDER_PRICE', label: partnerRecordWords(refs, { type, id: record.id }, label)[ask.locale], question, dueAt },
    copies: [],
    sentOutside,
    quiet: true,
  })
}

// ---- the engine's side: what the customer reads, and when it takes no answer ----------------------------------------------------

type Client = FactoryClient | CommandTx
const kindOf = (recordType: string) => (recordType === ORDER_REQUEST_RECORD ? ('REQUEST' as const) : ('ORDER' as const))

async function factsOf(client: Client, request: Pick<RequestRef, 'recordType' | 'recordId'>, now = new Date()): Promise<PriceFacts | null> {
  const record = await priceRecordOf(client, kindOf(request.recordType), request.recordId)
  return record ? priceFactsOf(client, record, now, { holds: false }) : null
}

/** The lines with the prices they were shown at the ask, and their sum: facts that say an amount, gone without the price right. */
async function pricesShown(client: Client, request: RequestRef, locale: ApprovalLocale) {
  const facts = await factsOf(client, request)
  const asked = facts ? (await askedLinesOf(client, facts.record, [request.id])).get(request.id) : undefined
  if (!facts || !asked) return []
  const language = locale === 'it' ? 'it' : 'en'
  const currency = facts.record.currency as CurrencyCode
  const minor = (value: InstanceType<typeof Dec>) => value.times(new Dec(10).pow(minorPlaces(currency))).toDecimalPlaces(0).toNumber()
  const money = (value: InstanceType<typeof Dec>) => formatMoney(minor(value), currency, language)
  // "2 × 100 + 1 × 120 (XL)": a size with a price of its own is said, for the invoice counts it so.
  const partsOf = (line: { readonly pieces: number }, price: string, bySize: readonly SizePrice[] | null): string =>
    bySize ? bySize.map((size) => `${size.pieces} × ${money(new Dec(size.price))} (${size.size})`).join(' + ') : `${line.pieces} × ${money(new Dec(price))}`
  // The lines as they are named now; a line taken out since is no part of the order, nor of the sum.
  const now = new Map(facts.lines.map((line) => [line.lineId, line]))
  const shown = asked.map((line) => ({ price: new Dec(line.price), asked: line, line: now.get(line.lineId) ?? null }))
  const known = shown.filter((entry) => entry.line !== null)
  if (known.length === 0) return facts.lines.flatMap((line) => (line.price === null ? [] : [{ label: line.what, value: partsOf(line, line.price, line.bySize ?? null) }]))
  const total = known.reduce((sum, entry) => sum.plus(lineSumOf({ price: entry.asked.price, pieces: entry.line!.pieces, bySize: entry.asked.bySize ?? null })), new Dec(0))
  return [
    ...known.map((entry) => ({ label: [entry.line!.what, entry.line!.material].filter(Boolean).join(' · '), value: partsOf(entry.line!, entry.asked.price, entry.asked.bySize ?? null) })),
    { label: words(locale, 'In tutto, senza IVA', 'In all, without VAT'), value: money(total) },
  ]
}

/** One record type's adapter with the price beside its own kinds (asked only by its own command). */
export function withOrderPrice(base: RecordAdapter): RecordAdapter {
  const is = (kind: string): boolean => kind === 'ORDER_PRICE'
  return Object.freeze<RecordAdapter>({
    ...base,
    commandKinds: Object.freeze([...(base.commandKinds ?? []), 'ORDER_PRICE' as const]),
    async read(client, recordId, kind, context) {
      if (!is(kind)) return base.read(client, recordId, kind, context)
      const record = await priceRecordOf(client, kindOf(base.recordType), recordId)
      // The answer's words stay on the ask (thread null): the order's chat is read by people without prices.
      return record ? { companyId: record.companyId, siteId: null, partyId: record.partyId, label: labelOf(record), held: null, thread: null, order: { type: recordTypeOf(record), id: record.id } } : null
    },
    async content(client, request, locale) {
      if (!is(request.kind)) return base.content(client, request, locale)
      const record = await priceRecordOf(client, kindOf(request.recordType), request.recordId)
      return { facts: record?.number ? [{ label: words(locale, 'Ordine', 'Order'), value: record.number, ownOrder: true }] : [], priceFacts: await pricesShown(client, request, locale), revisedOrder: null }
    },
    async answerHeld(client, request, locale) {
      if (!is(request.kind)) return base.answerHeld ? base.answerHeld(client, request, locale) : null
      const facts = await factsOf(client, request)
      if (!facts) return words(locale, 'Questo ordine non è più disponibile.', 'This order is no longer available.')
      const ended = orderEndedWords(facts.record.status, locale)
      if (ended) return ended
      const asked = (await askedLinesOf(client, facts.record, [request.id])).get(request.id)
      return asked && !askSpeaksOf(facts.lines, { lines: asked }) ? PRICE_CHANGED_AGAIN[locale] : null
    },
    async answererHeld(client, request, who, locale) {
      if (!is(request.kind)) return base.answererHeld ? base.answererHeld(client, request, who, locale) : null
      return who.via === 'PORTAL' && !who.seesPrices ? words(locale, 'Risponde un collega che vede i prezzi.', 'A colleague who sees prices answers this.') : null
    },
    settle: async (tools, request) => (is(request.kind) ? null : base.settle ? base.settle(tools, request) : null),
    ...(base.askedAgain
      ? { askedAgain: async (client: Client, request: RequestRef) => (is(request.kind) ? askedAgainOf(client, request) : base.askedAgain!(client, request)) }
      : { askedAgain: async (client: Client, request: RequestRef) => (is(request.kind) ? askedAgainOf(client, request) : false) }),
  })
}
const askedAgainOf = async (client: Client, request: Pick<RequestRef, 'recordId' | 'partyId'>): Promise<boolean> => (await client.approvalRequest.count({ where: { kind: 'ORDER_PRICE', status: 'OPEN', recordId: request.recordId, partyId: request.partyId } })) > 0

/** Seeing and asking follow the order's own rights; the prices ask the price right on top (./write.ts). */
export const ORDER_PRICE_RIGHTS = Object.freeze({ view: ORDERS_VIEW, ask: ORDERS_MANAGE, due: KIND_RULES.ORDER_PRICE.dueDays })

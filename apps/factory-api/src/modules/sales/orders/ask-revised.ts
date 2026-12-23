import { revisedQuestion } from '@nexus/factory-domain/approvals-out/own-questions'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { requestMail } from '@nexus/factory-domain/approvals-out/mail'
import { KIND_RULES, type ApprovalLocale } from '@nexus/factory-domain/approvals-out/kinds'
import { dueAtFor } from '@nexus/factory-domain/approvals-out/rules'
import { newId } from '@nexus/factory-domain/core/ids'
import { linkTokenHash, mintLinkToken } from '@nexus/factory-domain/links/token'
import type { CommandCaller, CommandTools } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import type { Clock } from '../../../core/time'
import { deliverMail } from '../../../platform/approvals-out/mail'
import { withdrawOpenInCancel, writeAskInCommand } from '../../../platform/approvals-out/office'
import { localeOf } from '../../../platform/approvals-out/store'
import { officeAuthOf } from '../../../platform/auth/sessions/office-auth'
import { systemCallerOf } from '../../../platform/files/files'
import { checkRecipientRule, suppressedAmong } from '../../../platform/email-out/outbound'
import { partnerMailWords, partnerRefsOf } from '../../../platform/portal/tasks/partner-label'
import { priceYesOpen } from '../orders-depth/approval'
import { latestAmendmentOf, ordersContactOf } from './acceptance-state'
import type { OrderRow } from './store'
import { openRevisedAsks } from './waiting-changes'
import { BUSINESS_TIME_ZONE } from '@nexus/factory-domain/core/time'

/**
 * owr-s3-asks (Owner round 2026-12-17, decision D3; N14 item 1) — a customer's change we accepted that still needs a yes to the new
 * total (the person who asked cannot see prices, or we charge something on top) asks for it AT ONCE, in the accept's own command: the
 * same REVISED_ORDER request "Ask <customer> to accept" makes (platform/approvals-out writeAskInCommand), on the order's newest
 * amendment, to the customer's people who see prices (its task, a notice and their mail) and, when the customer has a contact for its
 * orders with an e-mail, by its link too. So an order never waits for a yes nobody was asked for. An ask still open on an OLDER version
 * of the order can no longer be answered: it is taken back in the same step.
 */

/** How the link is mailed after the command (the route has the app): its address, and the tenant's system caller. */
export interface AskMailer {
  readonly link: (token: string) => string
  readonly system: (tenantId: string) => CommandCaller
}

export const askMailerOf = (app: FastifyInstance, request: FastifyRequest): AskMailer => ({ link: (token) => officeAuthOf(app).link('/l', token), system: systemCallerOf(request) })

/**
 * How an ask reaches the customer: at once (its mailer), at once in the portal only (null), or quietly — the mail and the notice ten
 * minutes later, one for all the changes of one sitting (factory-domain approvals-out/quiet; the worker mails it: nothing to deliver).
 */
export type AskReach = AskMailer | 'quiet' | null

export interface RevisedAsk {
  readonly quiet: boolean
  readonly requestId: string
  readonly linkId: string
  readonly token: string
  readonly to: string | null
  readonly contactId: string | null
  readonly locale: ApprovalLocale
  readonly companyName: string
  /** The company's clock: the mail's day is written on it. */
  readonly timeZone: string
  readonly sender: { readonly userId: string; readonly name: string; readonly email: string } | null
}

export { revisedQuestion } from '@nexus/factory-domain/approvals-out/own-questions'

/** Why an ask of an older version was taken back, in the customer's language. */
export const orderChangedAgain = (revision: number, locale: ApprovalLocale): string => (locale === 'it' ? `L’ordine è cambiato di nuovo: vi chiediamo la versione ${revision}.` : `The order changed again: we ask you about version ${revision}.`)

/** Before the command: the ids, the link's token, who it is mailed to (null: nobody is mailed the link, the portal asks all the same). */
export async function prepareRevisedAsk(caller: CommandCaller, context: OfficeContext, order: Pick<OrderRow, 'companyId' | 'partyId'>, reach: AskReach): Promise<RevisedAsk> {
  const linkId = newId()
  const facts = await caller.withClient(async (client: FactoryClient) => {
    const contact = reach ? await ordersContactOf(client, order.partyId) : null
    const party = await client.party.findUnique({ where: { id: order.partyId }, select: { language: true } })
    const company = await client.company.findUnique({ where: { id: order.companyId }, select: { legalName: true, tradeName: true, timezone: true } })
    const user = await client.user.findUnique({ where: { id: context.actorId }, select: { displayName: true, email: true } })
    return { contact, party, company, user }
  })
  return {
    quiet: reach === 'quiet',
    requestId: newId(),
    linkId,
    token: mintLinkToken({ tenantId: context.tenantId, partyId: order.partyId, linkId }).value,
    to: facts.contact?.email.trim().toLowerCase() ?? null,
    contactId: facts.contact?.id ?? null,
    locale: localeOf(facts.contact?.language ?? facts.party?.language),
    companyName: facts.company?.tradeName ?? facts.company?.legalName ?? '',
    timeZone: facts.company?.timezone ?? BUSINESS_TIME_ZONE,
    sender: facts.user ? { userId: context.actorId, name: facts.user.displayName, email: facts.user.email } : null,
  }
}

export interface RevisedAsked {
  readonly requestId: string
  readonly outboundId: string | null
  readonly mail: Parameters<typeof requestMail>[1]
}

/** In the accept's command, after the amendment: the ask, when the order waits and its newest version was not asked yet; null: nothing to ask now. */
export async function askRevisedInCommand(tools: CommandTools, context: OfficeContext, orderId: string, ask: RevisedAsk, putBack?: number): Promise<RevisedAsked | null> {
  const { tx, now } = tools
  const order = await tx.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { number: true, companyId: true, partyId: true, status: true, reapprovalNeededAt: true } })
  if (order.reapprovalNeededAt === null || order.status === 'CLOSED' || order.status === 'CANCELLED') return null
  const latest = await latestAmendmentOf(tx, orderId)
  if (!latest) return null
  const open = await openRevisedAsks(tx, orderId)
  for (const old of open.filter((row) => row.recordId !== latest.id)) await withdrawOpenInCancel(tools, old.id, context.actorId, orderChangedAgain(latest.revision, ask.locale))
  if (open.some((row) => row.recordId === latest.id)) return null
  // Our own second person answers first. What the customer was asked before is of an older version; this one goes out after that yes
  // (order-price/after-yes), and never at a price they refused.
  if ((await priceYesOpen(tx, orderId)) !== null) {
    await withdrawPriceQuestions(tools, orderId, latest.revision, context.actorId, ask.locale)
    return null
  }
  // The address only when it may be written to now (it bounced, or it is not this customer's: the portal asks all the same).
  const to = ask.to !== null && (await suppressedAmong(tx, [ask.to])).size === 0 ? ask.to : null
  const sentOutside = to ? await checkRecipientRule(tx, { recordParty: order.partyId, to: [to], pathOf: () => 'contactId' }) : []
  const label = { it: `${order.number} · versione ${latest.revision}`, en: `${order.number} · version ${latest.revision}` }
  const dueAt = dueAtFor('REVISED_ORDER', null, now)
  const question = revisedQuestion(latest.revision, ask.locale)
  const refs = await partnerRefsOf(tx, order.partyId, [{ type: 'SalesOrderAmendment', id: latest.id }], [])
  const mail = { companyName: ask.companyName, timeZone: ask.timeZone, kind: 'REVISED_ORDER' as const, label: partnerMailWords(refs, { type: 'SalesOrderAmendment', id: latest.id }, label)[ask.locale], question: refs.own(question), dueAt }
  const outboundId = await writeAskInCommand(tools, {
    requestId: ask.requestId,
    linkId: ask.linkId,
    tokenHash: linkTokenHash(ask.token),
    kind: 'REVISED_ORDER',
    recordType: KIND_RULES.REVISED_ORDER.recordTypes[0]!,
    recordId: latest.id,
    record: { companyId: order.companyId, siteId: null, label },
    partyId: order.partyId,
    contactId: to ? ask.contactId : null,
    to,
    send: to !== null,
    question,
    dueAt,
    locale: ask.locale,
    actorId: context.actorId,
    sender: ask.sender,
    mailFacts: mail,
    copies: [],
    sentOutside,
    quiet: ask.quiet,
    putBack,
  })
  return { requestId: ask.requestId, outboundId, mail }
}

/**
 * One order, one question: a changed order shows every price of it and its yes is a yes to them, so a question about the prices alone
 * (sales/order-price: on the order, or on the request it was made from) has nothing left to ask.
 */
export async function withdrawPriceQuestions(tools: CommandTools, orderId: string, revision: number, byId: string | null, locale: ApprovalLocale): Promise<void> {
  const requests = await tools.tx.portalOrderRequest.findMany({ where: { salesOrderId: orderId }, select: { id: true } })
  const prices = await tools.tx.approvalRequest.findMany({ where: { kind: 'ORDER_PRICE', status: 'OPEN', recordId: { in: [orderId, ...requests.map((entry) => entry.id)] } }, select: { id: true } })
  for (const ask of prices) await withdrawOpenInCancel(tools, ask.id, byId, orderChangedAgain(revision, locale))
}

/** After the command: the link's mail sent (a mail that fails stays in the outbox, as every ask's). */
export async function deliverRevisedAsk(context: OfficeContext, ask: RevisedAsk, asked: RevisedAsked | null, mailer: AskMailer | null, clock: Clock): Promise<void> {
  if (!asked?.outboundId || !mailer) return
  const url = mailer.link(ask.token)
  await deliverMail(mailer.system(context.tenantId), asked.outboundId, { body: requestMail(ask.locale, asked.mail, url).body, link: url }, ask.sender?.name ?? null, clock)
}

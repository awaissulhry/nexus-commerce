import type { FastifyRequest } from 'fastify'
import { DomainError, ForbiddenError, InvalidStateError, ValidationError } from '@nexus/factory-domain/core/errors'
import { seesPrices } from '@nexus/factory-domain/files/priced'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate, businessDayRange, toUtcIso } from '@nexus/factory-domain/core/time'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { QUOTES_SEND } from '@nexus/factory-domain/sales/quotes/permissions'
import { ANSWER_WAYS, buysAsPerson, theirAnswerProblem, waysOf, type AnswerWay, type TheirAnswer, type TheirAnswerFacts } from '@nexus/factory-domain/sales/quotes/their-answer'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { companyZone } from '../../../core/zones'
import { companyMailReady } from '../../../platform/email-out/outbound'
import { systemCallerOf } from '../../../platform/files/files'
import { acceptProofsInCommand } from '../quote-proofs/link'
import { afterAcceptance } from './after-acceptance'
import { dayOf, readCustomerVersions, type CustomerVersionRow, type Reader } from './frozen'
import { detailInCommand, getQuote, onQuote } from './quotes'
import { mayOn, officeContextOf, officeQuote, type QuoteRow } from './store'

/**
 * The customer answered our offer to a person of the office: on the phone, in person, in a mail, with the signed copy. The office writes it down, and what
 * follows is what follows the yes of their own link (accept.ts, after-acceptance.ts): the version ACCEPTED with its proof (QuoteAcceptance,
 * channel OFFICE: no link, no check of an address; the audit row says how and by whom), the deposit request, the order, and the mail to
 * the customer that confirms it, so that a yes nobody gave does not stay unseen. The rules are the domain's (sales/quotes/their-answer).
 *
 *   GET  /sales/quotes/:quoteId/their-answer   what the window asks: the version, the days it may name, the ways that count, whom to name
 *   POST /sales/quotes/:quoteId/their-answer   the answer, one command
 *
 * Who: who sends this customer's offers, prices and all; a yes makes an order, so it asks for the right to make this customer's orders too.
 */

export interface TheirAnswerBody {
  readonly version: number
  readonly versionId: string
  readonly answer: TheirAnswer
  readonly way: AnswerWay
  readonly name: string
  readonly on: string
  readonly noWithdrawalAccepted?: boolean | undefined
  readonly reason?: string | null | undefined
}

/** An answer that somebody of the office wrote down: who said it, how and on what day, and who wrote it. */
export interface WrittenDown {
  readonly versionId: string
  readonly way: AnswerWay
  readonly name: string
  readonly on: string
  readonly byId: string | null
  readonly at: Date
}

/** The answers written down on this quote, by their audit rows. */
export async function writtenDownOn(db: Reader, quoteId: string): Promise<WrittenDown[]> {
  const rows = await db.auditLog.findMany({ where: { recordType: 'Quote', recordId: quoteId, action: { in: ['quotes.accept', 'quotes.decline'] } }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { after: true, actorId: true, at: true } })
  return rows.flatMap((row) => {
    const said = (row.after ?? {}) as { readonly writtenDown?: unknown; readonly versionId?: unknown; readonly way?: unknown; readonly name?: unknown; readonly on?: unknown }
    const way = ANSWER_WAYS.find((one) => one === said.way)
    return said.writtenDown === true && way && typeof said.versionId === 'string' && typeof said.name === 'string' && typeof said.on === 'string' ? [{ versionId: said.versionId, way, name: said.name, on: said.on, byId: row.actorId, at: row.at }] : []
  })
}

async function factsOf(db: Reader, quote: QuoteRow, now: Date): Promise<{ readonly version: CustomerVersionRow; readonly facts: TheirAnswerFacts; readonly zone: string }> {
  const versions = await readCustomerVersions(db, quote.id)
  // The version the customer holds: the newest one that was sent.
  const version = [...versions].reverse().find((row) => row.sentAt !== null)
  if (!version || !version.sentAt) throw new InvalidStateError('This offer was not sent yet: there is nothing to answer.', 'Questa offerta non è ancora partita: non c’è niente a cui rispondere.')
  const zone = await companyZone(db, quote.companyId)
  const party = await db.party.findUniqueOrThrow({ where: { id: quote.partyId }, select: { kind: true } })
  return {
    version,
    zone,
    facts: {
      quoteStatus: quote.status,
      version: { id: version.id, revision: version.revision, status: version.status, validUntil: dayOf(version.validUntil), noWithdrawal: version.noWithdrawal },
      sentRevisions: versions.filter((row) => row.status === 'SENT').map((row) => row.revision),
      currentRevision: quote.currentRevision,
      today: businessDate(now, zone),
      sentOn: businessDate(version.sentAt, zone),
      person: buysAsPerson({ taxMode: version.taxMode, partyKind: party.kind }),
    },
  }
}

/** GET: what the window asks. */
export async function readTheirAnswer(caller: CommandCaller, quoteId: string) {
  const context = officeContextOf(caller)
  const quote = await officeQuote(caller, quoteId, QUOTES_SEND)
  if (!seesPrices(actorOf(context))) throw new ForbiddenError('Their answer is about the prices of this offer: somebody who sees prices writes it down.', 'La risposta riguarda i prezzi dell’offerta: la registra chi vede i prezzi.')
  return caller.withClient(async (db) => {
    const { version, facts } = await factsOf(db, quote, serverClock.now())
    const contact = quote.contactId ? await db.partyContact.findUnique({ where: { id: quote.contactId }, select: { name: true, email: true, status: true, erasedAt: true } }) : null
    return {
      versionId: version.id,
      revision: version.revision,
      sentOn: facts.sentOn,
      today: facts.today,
      validUntil: facts.version.validUntil,
      person: facts.person,
      yesWays: [...waysOf('ACCEPTED', facts.person)],
      noWithdrawal: version.noWithdrawal,
      mayYes: mayOn(context, ORDERS_MANAGE, quote),
      name: contact && contact.erasedAt === null ? contact.name : null,
      // The mail that confirms their yes: it leaves when this company can send mail, to the person the offer went to.
      confirms: contact !== null && contact.email !== null && contact.status === 'ACTIVE' && contact.erasedAt === null && (await companyMailReady(db, quote.companyId)),
    }
  })
}

/** POST: the answer written down. */
export async function writeTheirAnswer(request: FastifyRequest, quoteId: string, body: TheirAnswerBody, idempotencyKey?: string) {
  const caller: CommandCaller = request
  const context = officeContextOf(caller)
  const quote = await officeQuote(caller, quoteId, QUOTES_SEND)
  if (!seesPrices(actorOf(context))) throw new ForbiddenError('Their answer is about the prices of this offer: somebody who sees prices writes it down.', 'La risposta riguarda i prezzi dell’offerta: la registra chi vede i prezzi.')
  if (body.answer === 'ACCEPTED' && !mayOn(context, ORDERS_MANAGE, quote)) {
    throw new ForbiddenError('Their yes makes an order: somebody who may make orders writes it down.', 'Il suo sì crea un ordine: lo registra chi può creare ordini.')
  }
  const reason = body.reason?.trim() ? body.reason.trim() : null
  await onQuote(caller, quote, { name: 'quotes.theirAnswer', idempotencyKey, input: { quoteId, ...body }, version: body.version }, async (tools, current) => {
    const { tx, now } = tools
    const { version, facts, zone } = await factsOf(tx, current, now)
    const problem = theirAnswerProblem(facts, { answer: body.answer, way: body.way, name: body.name, on: body.on, askedVersionId: body.versionId, noWithdrawalAccepted: body.noWithdrawalAccepted === true, reason })
    if (problem) {
      const { state, ...issue } = problem
      throw state ? new DomainError('conflict', issue.message, [issue], issue.words) : new ValidationError(issue.message, [issue], issue.words?.it)
    }
    // Today's answer is now; an earlier day's stands at the end of that day, never before the offer went out.
    const at = body.on === facts.today ? now : new Date(businessDayRange(body.on, zone).end.getTime() - 1000)
    const name = body.name.trim()
    await tx.quoteVersion.update({ where: { id: version.id }, data: { status: body.answer, closedAt: now, decisionNote: reason }, select: { id: true } })
    await tx.quote.update({ where: { id: current.id }, data: { status: body.answer }, select: { id: true } })
    const said = { versionId: version.id, revision: version.revision, writtenDown: true, way: body.way, name, on: body.on }
    if (body.answer === 'DECLINED') {
      tools.audit({ action: 'quotes.decline', recordType: 'Quote', recordId: current.id, companyId: current.companyId, before: { status: 'SENT' }, after: { status: body.answer, ...said }, ...(reason ? { reason } : {}) })
      tools.emit({ type: 'quote.declined', subject: current.id, companyId: current.companyId, payload: { quoteId: current.id, versionId: version.id, revision: version.revision, partyId: current.partyId } })
      return detailInCommand(tools, current.id)
    }
    const acceptanceId = newId()
    const noWithdrawalAccepted = version.noWithdrawal && body.noWithdrawalAccepted === true
    await tx.quoteAcceptance.create({
      data: {
        id: acceptanceId,
        versionId: version.id,
        partyId: current.partyId,
        channel: 'OFFICE',
        linkId: null,
        signerName: name,
        emailCheck: null,
        documentSha256: version.documentSha256!,
        termsVersion: version.termsVersion,
        noWithdrawalAccepted,
        acceptedAt: at,
        requestId: tools.context.requestId,
        createdAt: now,
      },
      select: { id: true },
    })
    // The proofs that went out with this version: they are accepted with it.
    await acceptProofsInCommand(tools, { quote: current, version, acceptanceId, shown: undefined })
    tools.audit({
      action: 'quotes.accept',
      recordType: 'Quote',
      recordId: current.id,
      companyId: current.companyId,
      before: { status: 'SENT' },
      after: { status: body.answer, ...said, acceptanceId, documentSha256: version.documentSha256, termsVersion: version.termsVersion, noWithdrawalAccepted },
    })
    tools.emit({
      type: 'quote.accepted',
      subject: current.id,
      companyId: current.companyId,
      payload: {
        quoteId: current.id,
        versionId: version.id,
        revision: version.revision,
        number: current.number,
        companyId: current.companyId,
        partyId: current.partyId,
        acceptanceId,
        channel: 'OFFICE',
        acceptedAt: toUtcIso(at),
        taxMode: version.taxMode,
        currency: version.currency,
        promiseDate: dayOf(version.promiseDate),
        depositAsked: version.depositAmount !== null && version.depositAmount > 0,
        noWithdrawal: version.noWithdrawal,
      },
    })
    return detailInCommand(tools, current.id)
  })
  if (body.answer === 'ACCEPTED') {
    // The deposit request, the order and the mail, now (the worker's handler on quote.accepted finishes them otherwise).
    try {
      await afterAcceptance(systemCallerOf(request)(context.tenantId), { quoteId, versionId: body.versionId })
    } catch (error) {
      request.log.error({ err: error }, 'the step after an acceptance failed; the worker finishes it')
    }
  }
  return getQuote(caller, quoteId)
}

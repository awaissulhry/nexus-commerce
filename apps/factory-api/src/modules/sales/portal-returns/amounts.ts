import type { FastifyInstance, FastifyRequest } from 'fastify'
import { inWords, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { asMoney, asMoneyKeys } from '@nexus/factory-domain/money/marked'
import { AMOUNT_LIMITS, proposalProblems, WITHDRAW_REASON_WORDS, withdrawActOf } from '@nexus/factory-domain/sales/returns/amounts'
import { NOT_A_PRICE_HOLDER } from '../brand-prices/store'
import { acceptInCommand, amountCellsOf, amountCellView, lockAmountLine, proposalsOf, proposeInCommand, takeBackInCommand, type AmountOutcome } from '../returns/amounts-store'
import { assertMayRequest, portalReader, type PortalReader } from './access'
import { asPerson, heldReturn } from './portal'
import type { CaseRma } from './store'

/**
 * s4 (N28, plan S5/S6): the customer's amount of a return row ("Your amount · Same? · Factory amount") in its portal. Every route
 * starts from the customer's own case (heldReturn: the portal's company and the session's party; another customer's case or row is
 * "not found", as an unknown id) and needs the price grain of the person's role (else 403 "Shown to people who see prices."); the
 * writes also the right to ask (portal.returns.request; never a preview):
 *
 *   PUT  /portal/returns/:returnId/lines/:lineId/amount            { amount | null, note? }  your amount (null: none)
 *   POST /portal/returns/:returnId/lines/:lineId/amount/accept     { factoryAmount, note? }  take the factory's amount, as read
 *                                                                  (another amount now: read it again)
 *   POST /portal/returns/:returnId/lines/:lineId/amount/take-back  { reason? }               your accept taken back: you have
 *                                                                  no amount on the row until you give one (review #24)
 *   GET  /portal/returns/:returnId/lines/:lineId/amounts           the row's amounts, in force and withdrawn, oldest first:
 *                                                                  by YOU or THE_FACTORY, never a person of ours; your own
 *                                                                  words only — of the factory's rows only that the factory
 *                                                                  gave an amount and when, never its note or reason (review #7)
 *
 * The writes are ONE command each in the tenant's office scope as the person (amounts-store, the same place as the office's door;
 * audited `byPartner`), refused in words while the return is closed or the row taken out or decided. An amount never makes a
 * credit note: the factory decides it (never above what the row is worth).
 */

function pricedReader(app: FastifyInstance, request: FastifyRequest): PortalReader {
  const reader = portalReader(app, request)
  if (!reader.seesPrices) throw new ForbiddenError(NOT_A_PRICE_HOLDER)
  return reader
}

/** The row's money cell after the write, and the warnings. */
async function cellAnswer(reader: PortalReader, rma: CaseRma, lineId: string, outcome: AmountOutcome) {
  const cell = await reader.inTenant(async (db) => {
    const lines = await db.returnLine.findMany({ where: { returnId: rma.id, removedAt: null }, select: { id: true, returnId: true, kind: true, quantity: true, parentLineId: true, salesOrderLineId: true, invoiceLineId: true } })
    return (await amountCellsOf(db, [rma], lines)).get(lineId) ?? null
  })
  return { lineId, money: amountCellView(cell), changed: outcome.changed, warnings: asMoney('price', [...outcome.warnings]) }
}

/** PUT /portal/returns/:returnId/lines/:lineId/amount */
export async function portalSetAmount(app: FastifyInstance, request: FastifyRequest, returnId: string, lineId: string, body: { readonly amount?: number | null | undefined; readonly note?: string | null | undefined }, idempotencyKey?: string) {
  const reader = pricedReader(app, request)
  assertMayRequest(reader)
  const rma = await heldReturn(reader, returnId)
  if (body.amount === undefined) throw new ValidationError('Send your amount, or null for none.', [{ path: 'body/amount', ...inWords('Your amount in cents, or null.', 'Il vostro importo, oppure vuoto.') }], 'Scrivete il vostro importo, oppure lasciatelo vuoto.')
  if (body.amount !== null) {
    const problems = proposalProblems(body.amount, body.note)
    if (problems.length > 0) throw new ValidationError(problems[0]!.message, problems)
  }
  const { result } = await asPerson(app, request, reader, { name: 'portalReturns.amount', idempotencyKey, input: { returnId, lineId, ...body, sessionId: reader.session.id } }, async (tools) => {
    const { line } = await lockAmountLine(tools, rma.id, lineId)
    return proposeInCommand(tools, rma, line, 'BRAND', { amount: body.amount ?? null, note: body.note }, { byPartner: true })
  })
  return cellAnswer(reader, rma, lineId, result)
}

/** POST /portal/returns/:returnId/lines/:lineId/amount/accept */
export async function portalAcceptAmount(app: FastifyInstance, request: FastifyRequest, returnId: string, lineId: string, body: { readonly factoryAmount?: number | undefined; readonly note?: string | null | undefined }, idempotencyKey?: string) {
  const reader = pricedReader(app, request)
  assertMayRequest(reader)
  const rma = await heldReturn(reader, returnId)
  if (body.factoryAmount === undefined) throw new ValidationError("Send the factory's amount as you read it.", [{ path: 'body/factoryAmount', ...inWords("The factory's amount as read, in cents.", 'Manca l’importo della fabbrica che avete visto: rileggete la pagina.') }], 'L’importo della fabbrica va riletto prima di rispondere.')
  const note = body.note?.trim() || null
  if (note && note.length > AMOUNT_LIMITS.note) throw new ValidationError(`At most ${AMOUNT_LIMITS.note} characters.`, [{ path: 'body/note', ...inWords(`At most ${AMOUNT_LIMITS.note} characters.`, `Al massimo ${AMOUNT_LIMITS.note} caratteri.`) }])
  const seen = body.factoryAmount
  const { result } = await asPerson(app, request, reader, { name: 'portalReturns.amountAccept', idempotencyKey, input: { returnId, lineId, ...body, sessionId: reader.session.id } }, async (tools) => {
    const { line } = await lockAmountLine(tools, rma.id, lineId)
    return acceptInCommand(tools, rma, line, 'BRAND', seen, note, { byPartner: true })
  })
  return cellAnswer(reader, rma, lineId, result)
}

/** POST /portal/returns/:returnId/lines/:lineId/amount/take-back */
export async function portalTakeBackAmount(app: FastifyInstance, request: FastifyRequest, returnId: string, lineId: string, body: { readonly reason?: string | null | undefined }, idempotencyKey?: string) {
  const reader = pricedReader(app, request)
  assertMayRequest(reader)
  const rma = await heldReturn(reader, returnId)
  const reason = body.reason?.trim() || null
  const { result } = await asPerson(app, request, reader, { name: 'portalReturns.amountTakeBack', idempotencyKey, input: { returnId, lineId, ...body, sessionId: reader.session.id } }, async (tools) => {
    const { line } = await lockAmountLine(tools, rma.id, lineId)
    return takeBackInCommand(tools, rma, line, 'BRAND', reason, { byPartner: true })
  })
  return cellAnswer(reader, rma, lineId, result)
}

/** GET /portal/returns/:returnId/lines/:lineId/amounts (see the module's head: review #7). */
export async function portalAmountHistory(app: FastifyInstance, request: FastifyRequest, returnId: string, lineId: string) {
  const reader = pricedReader(app, request)
  const rma = await heldReturn(reader, returnId)
  const rows = await reader.inTenant(async (db) => {
    const line = isUuid(lineId) ? await db.returnLine.findFirst({ where: { id: lineId, returnId: rma.id }, select: { id: true } }) : null
    if (!line) return null
    return (await proposalsOf(db, [rma.id], { withdrawn: true })).filter((row) => row.returnLineId === line.id)
  })
  if (!rows) throw new NotFoundError('Return line not found.', 'La riga del reso non si trova.')
  return {
    lineId,
    amounts: asMoney(
      'price',
      rows.map((row) => {
        const own = row.side === 'BRAND'
        const act = withdrawActOf(row.withdrawReason)
        // Every key of a row is the price grain (the contract marks the inner fields too).
        return asMoneyKeys('price', {
          id: row.id,
          by: own ? ('YOU' as const) : ('THE_FACTORY' as const),
          amount: row.amount,
          currency: row.currency,
          at: toUtcIso(row.createdAt),
          // An accept: the factory took your amount, or you took the factory's.
          takesTheOther: row.acceptsId !== null,
          inForce: row.withdrawnAt === null,
          withdrawnAt: row.withdrawnAt ? toUtcIso(row.withdrawnAt) : null,
          // Your own words only (review #7): the factory's note and reason never leave the office.
          note: own ? row.note : null,
          withdrawnWords: own && row.withdrawnAt ? (act ? WITHDRAW_REASON_WORDS[act] : row.withdrawReason ? { en: row.withdrawReason, it: row.withdrawReason } : null) : null,
        })
      }),
    ),
  }
}

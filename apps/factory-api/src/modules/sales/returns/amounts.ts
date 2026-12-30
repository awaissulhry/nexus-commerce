import { saidAlways, inWords, ForbiddenError, ValidationError } from '@nexus/factory-domain/core/errors'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { AMOUNT_LIMITS, proposalProblems } from '@nexus/factory-domain/sales/returns/amounts'
import { SALES_RETURNS_DECIDE } from '@nexus/factory-domain/sales/returns/permissions'
import { command, type CommandCaller } from '../../../core/command'
import { NOT_A_PRICE_HOLDER, PRICE_PERMISSION } from '../brand-prices/store'
import { mayOn, officeReturn } from './access'
import { acceptInCommand, amountCellsOf, amountCellView, lockAmountLine, proposeInCommand, takeBackInCommand, type AmountOutcome } from './amounts-store'

/**
 * s4 (N28, plan S7): the factory's amount of a return row, beside the customer's ("Brand amount · Same? · Factory amount"). Office
 * only: sales.returns.decide over the RMA (else 403; not seen: not found) AND the price grain over it (else 403 "Shown to people who
 * see prices.", as decide.ts's credit, B-CP-026):
 *
 *   PUT  /sales/returns/:returnId/lines/:lineId/amount              { amount | null, note? }  the factory's amount (null: none);
 *                                                                   a new amount over the customer's accept of the old one opens
 *                                                                   the row again: a warning in the answer, never a refusal
 *   POST /sales/returns/:returnId/lines/:lineId/amount/accept       { brandAmount, reason }   take the customer's amount (as read:
 *                                                                   another amount now is STALE), with why (3 to 500)
 *   POST /sales/returns/:returnId/lines/:lineId/amount/take-back    { reason }                the accept taken back: the factory
 *                                                                   has no amount on the row until it gives one (review #24)
 *
 * ONE command each (amounts-store: the RMA locked, the line of this return, refused in words while the RMA is final or the row
 * taken out or decided; the audit under ReturnPriceProposal; the event return.amounts_changed). An amount only fills Decide's
 * starting credit: the credit note still comes only from Decide, never above the row's value. Answers the row's money cell and
 * the warnings (all the price grain).
 */

/** The RMA the caller decides on, with the price grain over it. */
async function pricedReturn(caller: CommandCaller, returnId: string) {
  const { context, rma } = await officeReturn(caller, returnId, SALES_RETURNS_DECIDE)
  if (!mayOn(context, PRICE_PERMISSION, rma)) throw new ForbiddenError(NOT_A_PRICE_HOLDER)
  return rma
}

const REASON_WORDS = saidAlways(`Say why (${AMOUNT_LIMITS.reasonMin} to ${AMOUNT_LIMITS.reason} characters): it is kept in the amounts' history.`, `Scrivi perché (da ${AMOUNT_LIMITS.reasonMin} a ${AMOUNT_LIMITS.reason} caratteri): resta nella storia degli importi.`)
const reasonOf = (reason: string | undefined): string => {
  const text = (reason ?? '').trim()
  if (text.length < AMOUNT_LIMITS.reasonMin || text.length > AMOUNT_LIMITS.reason) throw new ValidationError(REASON_WORDS, [{ path: 'body/reason', message: REASON_WORDS }])
  return text
}

/** The row's money cell after the write, and the warnings (the answer of the three routes). */
async function cellAnswer(caller: CommandCaller, rma: { readonly id: string; readonly partyId: string }, lineId: string, outcome: AmountOutcome) {
  const cell = await caller.withClient(async (client) => {
    const lines = await client.returnLine.findMany({ where: { returnId: rma.id, removedAt: null }, select: { id: true, returnId: true, kind: true, quantity: true, parentLineId: true, salesOrderLineId: true, invoiceLineId: true } })
    return (await amountCellsOf(client, [rma], lines)).get(lineId) ?? null
  })
  return { lineId, money: amountCellView(cell), changed: outcome.changed, warnings: asMoney('price', [...outcome.warnings]) }
}

export interface FactoryAmountBody {
  /** Minor units (the price grain); null: the factory gives no amount. */
  readonly amount?: number | null | undefined
  readonly note?: string | null | undefined
}

/** PUT /sales/returns/:returnId/lines/:lineId/amount */
export async function setFactoryAmount(caller: CommandCaller, returnId: string, lineId: string, body: FactoryAmountBody, idempotencyKey?: string) {
  const rma = await pricedReturn(caller, returnId)
  if (body.amount === undefined) throw new ValidationError('Send the amount, or null for none.', [{ path: 'body/amount', ...inWords('The amount in cents, or null.', 'L’importo, o vuoto.') }], 'Scrivi l’importo, o lascialo vuoto.')
  if (body.amount !== null) {
    const problems = proposalProblems(body.amount, body.note)
    if (problems.length > 0) throw new ValidationError(problems[0]!.message, problems)
  }
  const { result } = await command(caller, { name: 'returns.amount', idempotencyKey, input: { returnId, lineId, ...body } }, async (tools) => {
    const { line } = await lockAmountLine(tools, rma.id, lineId)
    return proposeInCommand(tools, rma, line, 'FACTORY', { amount: body.amount ?? null, note: body.note })
  })
  return cellAnswer(caller, rma, lineId, result)
}

/** POST /sales/returns/:returnId/lines/:lineId/amount/accept */
export async function acceptBrandAmount(caller: CommandCaller, returnId: string, lineId: string, body: { readonly brandAmount?: number | undefined; readonly reason?: string | undefined }, idempotencyKey?: string) {
  const rma = await pricedReturn(caller, returnId)
  if (body.brandAmount === undefined) throw new ValidationError("Send the customer's amount as you read it.", [{ path: 'body/brandAmount', ...inWords("The customer's amount as read, in cents.", 'L’importo del cliente così come lo leggi.') }], 'Conferma l’importo del cliente così come lo leggi ora.')
  const reason = reasonOf(body.reason)
  const seen = body.brandAmount
  const { result } = await command(caller, { name: 'returns.amountAccept', idempotencyKey, input: { returnId, lineId, ...body } }, async (tools) => {
    const { line } = await lockAmountLine(tools, rma.id, lineId)
    return acceptInCommand(tools, rma, line, 'FACTORY', seen, reason)
  })
  return cellAnswer(caller, rma, lineId, result)
}

/** POST /sales/returns/:returnId/lines/:lineId/amount/take-back */
export async function takeBackFactoryAccept(caller: CommandCaller, returnId: string, lineId: string, body: { readonly reason?: string | undefined }, idempotencyKey?: string) {
  const rma = await pricedReturn(caller, returnId)
  const reason = reasonOf(body.reason)
  const { result } = await command(caller, { name: 'returns.amountTakeBack', idempotencyKey, input: { returnId, lineId, ...body } }, async (tools) => {
    const { line } = await lockAmountLine(tools, rma.id, lineId)
    return takeBackInCommand(tools, rma, line, 'FACTORY', reason)
  })
  return cellAnswer(caller, rma, lineId, result)
}

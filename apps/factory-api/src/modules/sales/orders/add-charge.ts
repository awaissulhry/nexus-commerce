import { saidAlways, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { seesPrices } from '@nexus/factory-domain/files/priced'
import { asMoney, markMoney } from '@nexus/factory-domain/money/marked'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { priceBasisOf, priceText } from '@nexus/factory-domain/sales/quotes/quotes'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { actorOf } from '../../../core/context'
import { command, type CommandCaller } from '../../../core/command'
import { serverClock, type Clock } from '../../../core/time'
import { officeContextOf } from './access'
import { amendInCommand } from './amend'
import { askRevisedInCommand, deliverRevisedAsk, prepareRevisedAsk, type AskMailer, type RevisedAsked } from './ask-revised'
import { officeOrder } from './moves'
import { typedPricesOf } from '../order-price/with-vat'

/**
 * owr-s2-9b G3 (walk 42; prototype rec.js:356 chargeAdd `{ label, amount }`, 381-382 Lines › Charges; contract
 * ./walk-gaps-contract.ts addChargeContract): "Add a charge" — a name and an amount become a charge line of the order (kind FEE, fee
 * kind CHARGE, the lead's small wave), through the ONE amendment path (./amend.ts amendInCommand with its internal `charge`): the
 * order's totals and VAT, the next revision with both snapshots (the Changes tab), the payment steps made again for the new total, the
 * customer's re-acceptance rule (what the customer pays goes up: the order waits for its yes, as every amendment), sales_order.amended.
 * Its window asks nobody after it, so the customer is asked in the same command and mailed at once (./ask-revised.ts): an order never
 * waits for a yes nobody was asked for.
 *
 * Walls: orders.manage over the order (officeOrder: an order out of reach — another brand's — is "Sales order not found."), AND the
 * money grain: who sees no price adds none (Sales without the price right, the designers, the floor: 403 in words, before anything).
 * Refused in words: an amount of 0 or less or above 999 999 (a discount is a lower price on the line, the prototype's words), an order
 * in a state that takes no amendment (409), a stale version (409), an order with no goods line. ONE command; its own audit row
 * `orders.addCharge` (the amount marked as a price) beside the amendment's.
 */

export const CHARGE_NEEDS_PRICES = saidAlways('Only a person who sees prices adds a charge.', 'Un costo aggiuntivo lo mette solo chi vede i prezzi.')
export const CHARGE_AMOUNT_WORDS = saidAlways('Type the amount of the charge: a number above 0. A discount is a lower price on the line.', 'Scrivi l’importo del costo: un numero sopra 0. Uno sconto è un prezzo più basso sulla riga.')
const CHARGE_AMOUNT_MAX = '999999'

export interface AddChargeBody {
  readonly version: number
  readonly label: string
  /** The contract's price grain marks it optional (a reader without the grain sends none): missing = refused in words. */
  readonly amount?: string | undefined
}

/** POST /sales/orders/:orderId/charges (see the file's head). */
export async function addCharge(caller: CommandCaller, orderId: string, body: AddChargeBody, idempotencyKey?: string, clock: Clock = serverClock, mailer: AskMailer | null = null) {
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId, ORDERS_MANAGE)
  if (!seesPrices(actorOf(context))) throw new ForbiddenError(CHARGE_NEEDS_PRICES)
  if (body.amount === undefined) throw new ValidationError(CHARGE_AMOUNT_WORDS, [{ path: 'body/amount', message: CHARGE_AMOUNT_WORDS }])
  const typed = body.amount
  const amount = new Dec(typed)
  if (amount.lte(0) || amount.gt(CHARGE_AMOUNT_MAX)) throw new ValidationError(CHARGE_AMOUNT_WORDS, [{ path: 'body/amount', message: CHARGE_AMOUNT_WORDS }])
  const label = body.label.trim()
  // Typed without VAT, as every price of ours; a private customer's order writes it with theirs.
  const onOrder = (await caller.withClient((client) => typedPricesOf(client, { id: order.id, withVat: priceBasisOf(order.taxMode) === 'GROSS' }))).onOrder(priceText(typed))
  const ask = await prepareRevisedAsk(caller, context, order, mailer)
  let asked: RevisedAsked | null = null
  const { result } = await command(caller, { name: 'orders.addCharge', idempotencyKey, input: { orderId, version: body.version, label, amount: typed } }, async (tools) => {
    const done = await amendInCommand(tools, context.tenantId, order, { version: body.version, reason: `Charge: ${label}`, charge: { label, amount: onOrder } })
    tools.audit({ action: 'orders.addCharge', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { amendmentId: done.amendmentId, lineId: done.chargeLineId, label, amount: markMoney('price', priceText(typed)) } })
    asked = await askRevisedInCommand(tools, context, order.id, ask)
    return { lineId: done.chargeLineId }
  })
  await deliverRevisedAsk(context, ask, asked, mailer, clock) // a repeat answers from its receipt and asked nothing: no second mail
  if (!result.lineId) throw new NotFoundError('Sales order not found.')
  const lineId = result.lineId
  return caller.withClient(async (db) => {
    const [line, fresh] = await Promise.all([
      db.salesOrderLine.findUniqueOrThrow({ where: { id: lineId }, select: { id: true, seq: true, description: true, netAmount: true } }),
      db.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: { version: true } }),
    ])
    return { orderId: order.id, version: fresh.version, charge: { lineId: line.id, seq: line.seq, label: line.description ?? label, amount: asMoney('price', line.netAmount) } }
  })
}

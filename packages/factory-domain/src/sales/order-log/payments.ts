/**
 * The acts of an order's history that tell of a payment: its plan and its steps, a deposit asked, paid or waived, an "I paid" and its answer, an
 * invoice, the credit limit. Who does not hear that an order waits for money (sales/orders/money-waits) reads none of these rows: a typed reason may
 * name a sum, and the row alone says that money is open or came. By the start of the act's name, so a new act of the same kind is held back too.
 */
export const PAYMENT_ACT_STARTS: readonly string[] = Object.freeze([
  'orders.schedule',
  'orders.carrySchedule',
  'orders.requestStep',
  'orders.waive',
  'orders.planByHand',
  'orders.deposit',
  'orders.cancelDeposit',
  'orders.extraDeposit',
  'orders.payRequest',
  'orders.paymentNotice',
  'portalOrders.paymentNotice',
  'portalPayments.',
  'payments.',
  'receivables.',
  'invoices.',
  'credit.',
])

/** The no of a second person to an order's price: the row is everybody's, what was typed with it is not. */
export const PRICE_NO_ACTION = 'orders.priceApprovalNo'
/** Goods held for credit after a no, asked about once more with a word to who decides (the API's shipping/leaving/ask-credit). */
export const CREDIT_ASKED_AGAIN_ACTION = 'shipping.askCredit'

/**
 * A row whose typed reason speaks of a price, a payment or the customer's credit: a no to the price, an act of a payment, a word to who decides about
 * the credit, and an act that passed a stop of the credit.
 */
export function reasonOfMoney(row: { readonly action: string; readonly after: unknown }): boolean {
  if (row.action === PRICE_NO_ACTION || row.action === CREDIT_ASKED_AGAIN_ACTION || tellsOfPayment(row.action)) return true
  const after = row.after !== null && typeof row.after === 'object' ? (row.after as { readonly overridden?: { readonly codes?: unknown } }) : {}
  const codes = after.overridden?.codes
  return Array.isArray(codes) && codes.some((code) => typeof code === 'string' && code.includes('CREDIT'))
}

export const tellsOfPayment = (action: string): boolean => PAYMENT_ACT_STARTS.some((start) => action.startsWith(start))

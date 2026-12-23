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

export const tellsOfPayment = (action: string): boolean => PAYMENT_ACT_STARTS.some((start) => action.startsWith(start))

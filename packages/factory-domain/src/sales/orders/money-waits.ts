/**
 * That an order waits for a payment, or that a price of it is still missing, is no amount: it says why the order stands. Who hears it: who reads
 * prices; who has the order in hand (they answer the customer); who may start its work (it may have to wait); who reads payments (their page lists
 * them) or changes an order's payment steps. A designer, the floor and everybody else read neither. Who reads no price reads it without a sum, and whom to ask.
 */
export interface MoneyWaitsMay {
  readonly price?: boolean | undefined
  /** orders.manage */
  readonly manage?: boolean | undefined
  /** production.print.start */
  readonly printStart?: boolean | undefined
  /** payments.view */
  readonly viewPayments?: boolean | undefined
  /** orders.moneyPlan: who changes a payment step reads the steps */
  readonly moneyPlan?: boolean | undefined
}
export const hearsMoneyWaits = (may: MoneyWaitsMay): boolean => !!may.price || !!may.manage || !!may.printStart || !!may.viewPayments || !!may.moneyPlan

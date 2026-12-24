import { grainPermission } from '../../auth/grains/grains'
import type { Permission } from '../../core/permissions'
import { PAYMENTS_VIEW } from '../../payments/permissions'
import { PRODUCTION_PRINT_START } from '../../production/print-start/permissions'
import { ORDERS_MANAGE, ORDERS_MONEY_PLAN } from './permissions'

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

/** The same five as rights, for the filter of a list. */
export const HEARS_MONEY_WAITS: readonly Permission[] = Object.freeze([grainPermission('price') as Permission, ORDERS_MANAGE, PRODUCTION_PRINT_START, PAYMENTS_VIEW, ORDERS_MONEY_PLAN])
/** Who reads what was typed about an order's price, its payments or the customer's credit: who reads prices, or has the order in hand. */
export const READS_PRICE_WORDS: readonly Permission[] = Object.freeze([grainPermission('price') as Permission, ORDERS_MANAGE])

import type { Prisma } from '@nexus/factory-db'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { anyOf, can, NO_ROWS, scopeWhere, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { PAYMENTS_VIEW } from '@nexus/factory-domain/payments/permissions'
import { PRODUCTION_PRINT_START } from '@nexus/factory-domain/production/print-start/permissions'
import { hearsMoneyWaits } from '@nexus/factory-domain/sales/orders/money-waits'
import { ORDERS_MANAGE, ORDERS_MONEY_PLAN } from '@nexus/factory-domain/sales/orders/permissions'
import { ORDER_DEPOSIT_ONLY } from '../deposits/deposits'

/** Who hears that an order waits for money (factory-domain sales/orders/money-waits), asked over its company and customer: one order, or in a list's where. */
export const hearsWaitsOf = (actor: Actor, scope: { readonly companyId: string; readonly partyId: string }): boolean =>
  hearsMoneyWaits({ price: can(actor, grainPermission('price'), scope), manage: can(actor, ORDERS_MANAGE, scope), printStart: can(actor, PRODUCTION_PRINT_START, scope), viewPayments: can(actor, PAYMENTS_VIEW, scope), moneyPlan: can(actor, ORDERS_MONEY_PLAN, scope) })

const HEARS: readonly Permission[] = [grainPermission('price') as Permission, ORDERS_MANAGE, PRODUCTION_PRINT_START, PAYMENTS_VIEW, ORDERS_MONEY_PLAN]
export const hearsWaitsWhere = (actor: Actor): Prisma.SalesOrderWhereInput =>
  anyOf(HEARS.map((right) => scopeWhere(actor, right, { company: 'companyId', party: 'partyId' }))) as Prisma.SalesOrderWhereInput

/** Who reads what was typed about an order's price or the customer's credit (a no of a second person, a stop passed): who reads prices, or has the order in hand. */
export const readsPriceWords = (actor: Actor, scope: { readonly companyId: string; readonly partyId: string }): boolean => can(actor, grainPermission('price'), scope) || can(actor, ORDERS_MANAGE, scope)

/** Whether there is any order of which this person hears it: else nothing is counted for them, not even "0". */
export const hearsAnyWaits = (actor: Actor): boolean => hearsWaitsWhere(actor) !== NO_ROWS

/** The one definition of an open deposit: the deposit's own requests (a before-shipping step's request is the balance, not the deposit). */
export const depositOpenWhere: Prisma.SalesOrderWhereInput = { depositRequired: true, depositRequests: { some: { status: 'OPEN', ...ORDER_DEPOSIT_ONLY } } }

/** The orders whose deposit is open, of those this person hears it of: every list, count and filter. */
export const depositOpenFor = (actor: Actor): Prisma.SalesOrderWhereInput => ({ AND: [depositOpenWhere, hearsWaitsWhere(actor)] })

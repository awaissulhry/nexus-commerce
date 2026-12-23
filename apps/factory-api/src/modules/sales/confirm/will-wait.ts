import type { FactoryClient } from '@nexus/factory-db'
import type { OrderShape } from '@nexus/factory-domain/sales/orders-depth/rules'
import type { CommandTx } from '../../../core/command'
import { decidersOf } from '../../../platform/approvals/store'
import { planCredit } from '../credit/check'
import { orderRuleOf, yesWhenPriced } from '../orders-depth/approval'
import { NAMES_MAX } from '../order-price/read'

/**
 * "THIS ORDER WILL WAIT FOR …", said before the press of a Confirm: the customer's credit is over its limit, a rule asks a second person, or the
 * measures of a made-to-measure piece are not checked. The very plans the Confirm makes, read only; nothing here holds the press: the order is made
 * and waits. Who: the person the rule names, or the people of the role it names; none: nobody can say it yet.
 */
export type WillWaitCode = 'WAITS_CREDIT' | 'WAITS_YES' | 'WAITS_MEASURES'
export interface WillWait {
  readonly code: WillWaitCode
  readonly who: string[]
}
type Reader = FactoryClient | CommandTx

export interface AboutOrder {
  readonly companyId: string
  readonly partyId: string
  readonly gross: number
  readonly shape: OrderShape
  /** The order itself, when it is made already: its own amount is no debt of the customer yet. */
  readonly orderId: string | null
  readonly measuresOpen: boolean
}

/** The price comes later, and a rule asks a second person about the sum: said before the press, the order goes on until then. */
export async function askedWhenPriced(db: Reader, scope: { readonly companyId: string; readonly partyId: string }, person: { readonly tenantId: string; readonly actorId: string }, now: Date): Promise<{ readonly code: 'YES_WHEN_PRICED'; readonly who: string[] } | null> {
  const approver = await yesWhenPriced(db, scope.companyId, now)
  if (!approver) return null
  const people = await decidersOf(db, person.tenantId, { approverRoleId: approver.roleId, approverUserId: approver.userId }, { companyId: scope.companyId, siteId: null }, [], now, { partyId: scope.partyId })
  return { code: 'YES_WHEN_PRICED', who: people.slice(0, NAMES_MAX).map((user) => user.name) }
}

export async function willWaitFor(db: Reader, order: AboutOrder, person: { readonly tenantId: string; readonly actorId: string }, now: Date): Promise<WillWait[]> {
  const { tenantId, actorId } = person
  const names = async (approver: { readonly roleId: string | null; readonly userId: string | null } | null): Promise<string[]> =>
    approver ? (await decidersOf(db, tenantId, { approverRoleId: approver.roleId, approverUserId: approver.userId }, { companyId: order.companyId, siteId: null }, [actorId], now, { partyId: order.partyId })).slice(0, NAMES_MAX).map((user) => user.name) : []
  const credit = await planCredit(db, { step: 'ORDER', partyId: order.partyId, companyId: order.companyId, subject: { amount: order.gross, currency: order.shape.currency }, exclude: order.orderId ? [order.orderId] : [], now, askers: [actorId] })
  const rule = await orderRuleOf(db, { companyId: order.companyId, shape: order.shape, requesterId: actorId, actorId }, now)
  return [
    ...(credit?.result === 'HOLD' ? [{ code: 'WAITS_CREDIT' as const, who: await names(credit.approver) }] : []),
    ...(rule.waits ? [{ code: 'WAITS_YES' as const, who: await names(rule.approver) }] : []),
    ...(order.measuresOpen ? [{ code: 'WAITS_MEASURES' as const, who: [] }] : []),
  ]
}

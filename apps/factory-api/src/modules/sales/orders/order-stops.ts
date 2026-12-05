import { can } from '@nexus/factory-domain/core/permissions'
import { NOBODY_PASSES, ORDER_STOP_RIGHTS, type OrderStopMay } from '@nexus/factory-domain/sales/orders/order-stops'
import { actorOf, type RequestContext } from '../../../core/context'
import { mayWrite } from '../../parties/store'

/**
 * owr-s2-ov3 (BLOCKS A15–A18; factory-domain sales/orders/order-stops): who may pass a new order's stops — the office person with the
 * stop's right over the customer and the company. A15's two (a blocked or archived customer) are the customer's own record's rights
 * (a customer of every company: a grant over every company, as its block and reactivation ask); the rest over the customer with the
 * company. Anyone else (the system, a portal) passes none.
 */
export function orderStopMayOf(context: RequestContext, party: { readonly id: string; readonly companyId: string | null }, companyId: string): OrderStopMay {
  if (context.audience !== 'office') return NOBODY_PASSES
  const actor = actorOf(context)
  return (code) => (code === 'PARTY_BLOCKED' || code === 'PARTY_ARCHIVED' ? mayWrite(actor, ORDER_STOP_RIGHTS[code], party) : can(actor, ORDER_STOP_RIGHTS[code], { companyId, partyId: party.id }))
}

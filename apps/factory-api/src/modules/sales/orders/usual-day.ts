import { usualDayOf, USUAL_DAY, type UsualDay } from '@nexus/factory-domain/sales/orders/usual-day'
import { dayOf, dayOrNull, type Reader } from './store'
import { companyDay } from '../../../core/zones'

/** The usual day of a new order of this customer (factory-domain sales/orders/usual-day): from the first day promised on the last orders. */
export async function usualDayFor(db: Reader, order: { readonly companyId: string; readonly partyId: string }, now: Date): Promise<UsualDay | null> {
  const select = { partyId: true, orderDate: true, originalPromiseDate: true } as const
  const where = { companyId: order.companyId, originalPromiseDate: { not: null }, status: { notIn: ['CANCELLED' as const, 'PENDING_APPROVAL' as const] } }
  const orderBy = [{ orderDate: 'desc' as const }, { id: 'desc' as const }]
  const own = await db.salesOrder.findMany({ where: { ...where, partyId: order.partyId }, select, orderBy, take: USUAL_DAY.most })
  // The customer's own first: enough of them decide alone; else every order of the company, newest first.
  const all = own.length >= USUAL_DAY.least ? own : await db.salesOrder.findMany({ where, select, orderBy, take: USUAL_DAY.most })
  return usualDayOf(all.map((row) => ({ partyId: row.partyId, orderedOn: dayOf(row.orderDate), promised: dayOrNull(row.originalPromiseDate)! })), { partyId: order.partyId, today: await companyDay(db, order.companyId, now) })
}

import type { Prisma } from '@nexus/factory-db'
import { scopeWhere, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { lotWalled, OWNED_LOT_SCOPE } from '../../inventory/trace/wall'
import { workOrderWhere } from '../../production/work-orders/scope'
import { seesEveryCustomer } from '../wall'

/**
 * FR-1g (fix round 2026-12-21; the brand wall, Owner rule 2026-11-16): incomingFor's rule for every other read of incoming
 * inspections. An inspection of a lot of a customer's own material (Lot.ownerPartyId) is the customer's: a person reaches it only
 * where the permission reaches that customer at the lot's company and site (lotWalled). Lists and counts leave the others out; a
 * read of one answers 404 like a wrong id. An inspection of our own lot stays as it was. An inspection of goods back from a workshop
 * (no lot) follows its work order's customer (B-PR-03's workOrderWhere: one of no customer, every customer only), as incomingFor
 * and the receipt's own read do. A person who reaches every customer (the production unit) gets the same rows as before: no
 * filter at all.
 */
export function incomingLotWhere(actor: Actor, permission: Permission): Prisma.IncomingInspectionWhereInput {
  if (seesEveryCustomer(actor, permission)) return {}
  const ofWorkshop: Prisma.IncomingInspectionWhereInput = { lotId: null, subcontractReceipt: { is: { subcontractOrder: { is: { workOrder: { is: workOrderWhere(actor, permission) } } } } } }
  return { OR: [ofWorkshop, { lot: { is: ownLotWhere(actor, permission) } }] }
}

/** The same rule over lots themselves (a list or a count of lots): a customer's own lot only where the permission reaches that customer. */
export function ownLotWhere(actor: Actor, permission: Permission): Prisma.LotWhereInput {
  return seesEveryCustomer(actor, permission) ? {} : (scopeWhere(actor, permission, OWNED_LOT_SCOPE) as Prisma.LotWhereInput)
}

/** The lot fields the rule reads, for a select of an inspection (`lot: { select: LOT_OWNER }`). */
export const LOT_OWNER = { companyId: true, siteId: true, ownerPartyId: true } as const satisfies Prisma.LotSelect

/** One inspection read with its lot (null: no lot): true when the lot is another customer's for this person. */
export const incomingLotWalled = (actor: Actor, permission: Permission, lot: { readonly companyId: string; readonly siteId: string; readonly ownerPartyId: string | null } | null): boolean =>
  lot !== null && lotWalled(actor, permission, lot)

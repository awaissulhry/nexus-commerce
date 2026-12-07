import type { Prisma } from '@nexus/factory-db'
import type { Actor, Permission } from '@nexus/factory-domain/core/permissions'
import { PURCHASING_VIEW } from '@nexus/factory-domain/purchasing/permissions'
import { assertEveryParty, workOrderWhere } from '../production/work-orders/scope'

/**
 * gh-c wall sweep (lead 43, 2026-12-07; rows WS-PU-1, WS-PU-2, WS-PU-3, WS-PU-10): purchasing on the material plan, which mixes
 * customers. Planning walls the same plan (B-PR-07: its runs, requirements, pegging, firm and set aside need every customer); the
 * buyer's doors onto it did not. A person whose role is limited to some parties now:
 *   - reads a plan line, the plan's pegging (what a purchase line serves) and the expediting worklist only where it reaches every
 *     party — else 403 in the every-party words, which name no one (lead 43: never a silent partial);
 *   - acts on the plan (buys from it, undoes that, cancels or closes short a line the plan pegs) only with every party, the same;
 *   - sees an asked request only when it reaches its work order (the ask-to-buy list's own wall, B-PR-10).
 */

/** 403 in the every-party words unless `permission` reaches every party at this place. */
export function assertEveryPartyAt(actor: Actor, permission: Permission, place: { readonly companyId?: string | null | undefined; readonly siteId?: string | null | undefined }): void {
  assertEveryParty(actor, permission, { ...(place.companyId ? { companyId: place.companyId } : {}), ...(place.siteId ? { siteId: place.siteId } : {}) })
}

/** An asked request the caller reaches: one of no work order, or of a work order of a customer it reaches. */
export const askedWall = (actor: Actor): Prisma.PurchaseRequestWhereInput => ({ OR: [{ workOrderId: null }, { workOrder: { is: workOrderWhere(actor, PURCHASING_VIEW) } }] })

/**
 * When the plan pegs customer demand on these purchase lines (work orders or customer orders it names), reading that pegging or
 * acting on it — cancelling or closing short what it waits for — needs every party (403 in the every-party words); a purchase
 * line the plan pegs nothing on mixes no customer and stays the supplier's own business.
 */
export function assertPeggingReached(actor: Actor, permission: Permission, place: { readonly companyId: string; readonly siteId: string }, pegged: { readonly workOrders: readonly unknown[]; readonly salesOrders: readonly unknown[] }): void {
  if (pegged.workOrders.length > 0 || pegged.salesOrders.length > 0) assertEveryPartyAt(actor, permission, place)
}

import type { Permission } from '../../core/permissions'
import { definePermissions } from '../../auth/permissions/registry'

/**
 * Suppliers in depth (B-W2b-311; SCM-002, SCM-004, SCM-008, SCM-012, SCM-016, SCM-289; apps/factory-api
 * modules/purchasing/suppliers-depth). Reading a supplier's profile, its closures and who receives what is parties.view;
 * its kinds, default lead time, origin and what each contact receives are kept with parties.manage (the supplier record is
 * the party record); its price list is imported with purchasing.sources.manage (approved sources). One permission of its
 * own, checked with can() over the supplier's company AND the supplier:
 *
 *   suppliers.status   set where a supplier stands with us — prospect, approved, approved with conditions, on hold,
 *                      blocked, inactive — with the reason (a supplier on hold, blocked or inactive gets no new purchase
 *                      order); also the Supplier status column of the parties import. A decision of its own, as parties.block
 *                      is: the buyer and quality decide it, finance does not.
 *   supplier.override  owr-ov-f1 (design/finish-audit-2026-12-03 BLOCKS F9; the Owner 2026-12-04: "everything should be able to be
 *                      overridden"): send a purchase order anyway to a supplier on hold, blocked, inactive or still a prospect,
 *                      with a reason kept on the send's audit row; never to an archived supplier (restore it first). The buyer.
 */
export const SUPPLIERS_DEPTH_DEFINITIONS = definePermissions('purchasing', {
  'suppliers.status': {
    risk: 'write',
    description: 'Set where a supplier stands with us (prospect, approved, approved with conditions, on hold, blocked, inactive) with the reason; on hold, blocked or inactive it gets no new purchase order.',
  },
  'supplier.override': {
    risk: 'write',
    description: 'Send a purchase order anyway to a supplier on hold, blocked, inactive or still a prospect, with a reason kept in the history; never to an archived one.',
  },
})

export const PURCHASING_SUPPLIERS_STATUS = 'purchasing.suppliers.status' satisfies Permission
/** owr-ov-f1 (BLOCKS F9): a send to a supplier whose standing stops it, with a reason. */
export const PURCHASING_SUPPLIER_OVERRIDE = 'purchasing.supplier.override' satisfies Permission

export const SUPPLIERS_DEPTH_PERMISSIONS: readonly Permission[] = Object.freeze([PURCHASING_SUPPLIERS_STATUS, PURCHASING_SUPPLIER_OVERRIDE])

/** The role templates that hold them (the owner holds every office permission). */
export const SUPPLIERS_DEPTH_ADDS: Readonly<Record<string, readonly Permission[]>> = Object.freeze({
  buyer: [PURCHASING_SUPPLIERS_STATUS, PURCHASING_SUPPLIER_OVERRIDE],
  quality_inspector: [PURCHASING_SUPPLIERS_STATUS],
})

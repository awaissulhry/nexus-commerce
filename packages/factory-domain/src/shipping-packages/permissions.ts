import { definePartnerPermissions } from '../auth/partners/permissions'
import { definePermissions } from '../auth/permissions/registry'
import type { Permission } from '../core/permissions'

/**
 * Packages: a customer asks "these pieces, to this address, with this courier" and the factory answers (apps/factory-api
 * modules/shipping/packages). Seeing them needs no right of its own: the office reads them with shipping.view, the floor with
 * shipping.pack, the customer with portal.salesOrders.view.
 *
 *   shipping.packages.answer    the office says yes or no, changes a package, takes its answer back, makes one for a customer who called
 *   shipping.packages.propose   the packing bench swaps a piece for the same piece of another order, and proposes anything else to the office
 *   portal.packages.send        the customer's: ask for a package, change it, take it back, answer a change (the PARTNER's: its own party only)
 *
 * The rules (couriers, who pays, "ask" or "just tell", the switch that opens the page for customers) are shipping settings:
 * shipping.settings.view and shipping.settings.manage.
 */
export const SHIPPING_PACKAGES_DEFINITIONS = definePermissions('shipping', {
  'packages.answer': {
    risk: 'write',
    description: "Answer the packages customers ask for: say yes (it plans the shipment), say no with a reason, change a piece, the courier, the day or the address, take the answer back, and make a package for a customer who called.",
  },
  'packages.propose': {
    risk: 'write',
    description: 'At the packing bench: put the same piece of another order of the same customer into a package, and propose another piece, to wait or to send without it (the office answers).',
  },
})

export const SHIPPING_PACKAGES_ANSWER = 'shipping.packages.answer' satisfies Permission
export const SHIPPING_PACKAGES_PROPOSE = 'shipping.packages.propose' satisfies Permission
export const SHIPPING_PACKAGES_PERMISSIONS: readonly Permission[] = Object.freeze([SHIPPING_PACKAGES_ANSWER, SHIPPING_PACKAGES_PROPOSE])
/** What a floor role may hold of them (FLOOR_SHARED_PERMISSIONS). */
export const SHIPPING_PACKAGES_FLOOR_PERMISSIONS: readonly Permission[] = Object.freeze([SHIPPING_PACKAGES_PROPOSE])

/** Who answers (auth/roles/templates addedFor; the owner from every()): who talks to customers, who plans and who sends. */
export const SHIPPING_PACKAGES_ADDS: Readonly<Record<string, readonly Permission[]>> = Object.freeze({
  sales: [SHIPPING_PACKAGES_ANSWER],
  production_manager: [SHIPPING_PACKAGES_ANSWER],
  warehouse: [SHIPPING_PACKAGES_ANSWER],
})
/** The floor roles that pack. */
export const SHIPPING_PACKAGES_FLOOR_ADDS: Readonly<Record<string, readonly Permission[]>> = Object.freeze({
  operator: [SHIPPING_PACKAGES_PROPOSE],
  team_leader: [SHIPPING_PACKAGES_PROPOSE],
})

export const PORTAL_PACKAGES_DEFINITIONS = definePartnerPermissions('portal', {
  'packages.send': {
    risk: 'write',
    description: 'Ask the factory to send a package of your pieces to an address, change it, take it back, and say yes or no when the factory changed it.',
  },
})

export const PORTAL_PACKAGES_SEND = 'portal.packages.send' satisfies Permission
export const PORTAL_PACKAGES_PERMISSIONS: readonly Permission[] = Object.freeze([PORTAL_PACKAGES_SEND])

/** The partner templates that send (the customer Admin follows by itself): the Buyer. */
export const PORTAL_PACKAGES_ADDS: Readonly<Record<string, readonly Permission[]>> = Object.freeze({
  'customer-buyer': [PORTAL_PACKAGES_SEND],
})

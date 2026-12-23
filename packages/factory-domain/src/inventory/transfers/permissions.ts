import type { Permission } from '../../core/permissions'
import { definePermissions } from '../../auth/permissions/registry'

/**
 * Transfers between sites (B-W2b-326; SCM-219, SCM-220; design warehouse.transfers; apps/factory-api
 * modules/inventory/transfers). Area `inventory`, beside the module's own list (inventory/permissions.ts). Office only:
 * W1's inventory.transfer moves stock between two places of ONE site and is shared with the floor; a transfer between
 * sites issues a DDT number (DPR 472/1996) and is posted by the office (the database refuses a floor session).
 *
 *   transfers.manage   draft a transfer and its lines, ship it with its DDT and cancel a draft: checked with can() against
 *                      the SENDING site and its company; receive what arrived and settle a difference: against the
 *                      RECEIVING site and its company. Reading transfers (the list, a transfer, the DDT's PDF) is
 *                      inventory.stock.view at either site.
 *   transfers.hand     who loads and unloads the van, on the floor, at the device's own site: "It came" of a transfer on its way to it, and "It
 *                      left" ONLY of a transfer whose paper the office made before. No number, no line, no difference; their own press back.
 */
export const INVENTORY_TRANSFERS_DEFINITIONS = definePermissions('inventory', {
  'transfers.manage': {
    risk: 'write',
    description:
      'Transfers between sites: draft one with its lines, ship it with its DDT (the goods go to the transit place), cancel a draft; at the receiving site, receive what arrived and settle a difference (written off, claimed from the carrier, or sent back).',
  },
  'transfers.hand': {
    risk: 'write',
    description:
      'On the warehouse’s phone, at its own site: say that a transfer between sites came, and that one left whose paper the office made before; take back one’s own press. It makes no paper, no number and no line.',
  },
})

export const INVENTORY_TRANSFERS_MANAGE = 'inventory.transfers.manage' satisfies Permission
export const INVENTORY_TRANSFERS_HAND = 'inventory.transfers.hand' satisfies Permission
export const INVENTORY_TRANSFERS_PERMISSIONS: readonly Permission[] = Object.freeze([INVENTORY_TRANSFERS_MANAGE, INVENTORY_TRANSFERS_HAND])
/** What a floor role may hold of them (FLOOR_SHARED_PERMISSIONS): at its own site. */
export const INVENTORY_TRANSFERS_FLOOR_PERMISSIONS: readonly Permission[] = Object.freeze([INVENTORY_TRANSFERS_HAND])

/**
 * The office's role templates that hold transfers.manage (design warehouse.transfers: the warehouse and shipping office). Office only; the Owner
 * from every(). One line per template, merged in auth/roles/templates.ts.
 */
export const TRANSFERS_ADDS: Readonly<Record<string, readonly Permission[]>> = Object.freeze({
  warehouse: [INVENTORY_TRANSFERS_MANAGE],
})
/** On the floor: who takes in a delivery today (inventory.receive) takes in, and sends off, a pallet of our own. */
export const TRANSFERS_FLOOR_ADDS: Readonly<Record<string, readonly Permission[]>> = Object.freeze({
  operator: [INVENTORY_TRANSFERS_HAND],
  team_leader: [INVENTORY_TRANSFERS_HAND],
})

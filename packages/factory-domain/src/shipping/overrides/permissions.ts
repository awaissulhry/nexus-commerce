import type { Permission } from '../../core/permissions'
import { definePermissions } from '../../auth/permissions/registry'

/**
 * owr-ov-d — the rights flow D's overrides name (design/finish-audit-2026-12-03 BLOCKS D8, D9, D11, D22, D45; the Owner 2026-12-04:
 * "in manufacturing, everything should be able to be overridden"). Each lets its holder pass ONE business stop with a reason, kept on
 * the act's audit row (the override kit, core/overrides.ts); none passes a wall, the law (Reg. (EU) 2016/425, Reg. (EU) 1007/2011),
 * a money rule or the four eyes. Checked with can() over the act's company and site (and the cell's customer).
 *
 *   quality.inspections.override       sign a PASS over failed size or care labels, zips, hangtags or packaging, with the sign's own
 *                                      written reason (D8); never a critical defect, the law's labels, the armour, the reflectives,
 *                                      the user information or a check of a plan. Its release asks a second person where the
 *                                      company's four eyes name overrides. The bench too (a floor inspector at its own site).
 *   quality.garments.release.override  release garments from an OPEN or FAILED inspection (D9); never a cancelled one or none; a
 *                                      second person always releases it
 *   quality.garments.overs.override    release overproduction above the cell's planned pieces (D11), within the inspection's lot
 *   shipping.unreleased.override       ship a batch style's garments before quality released them (D22), or record goods made
 *                                      elsewhere over that (D45); quality is told. Never a serial-tracked style's garments.
 *   shipping.ship.undo                 owr-ov-dundo (D44): "Undo shipped" — the same day, made in Nexus, no invoice on its DDT, no
 *                                      carrier scan, the day's sheet still open: back to PACKED, the stock and the cost of sales
 *                                      reversed at the same standard cost, the DDT live
 *   shipping.delivery.undo             owr-ov-dundo (D47): "Undo delivered / returned" — back to SHIPPED, the proof of delivery
 *                                      cleared, kept in the history; never once a carrier return was received
 */
export const FLOW_D_OVERRIDE_DEFINITIONS = [
  ...definePermissions('quality', {
    'inspections.override': {
      risk: 'write',
      description: "Sign a PASS over failed size or care labels, zips, hangtags or packaging, with a written reason; never a critical defect, the law's labels, the armour, the reflectives or the user information.",
    },
    'garments.release.override': {
      risk: 'write',
      description: 'Release garments from an inspection that is open or failed, with a reason; never from a cancelled one, and a second person always releases them.',
    },
    'garments.overs.override': {
      risk: 'write',
      description: "Release overproduction above a size's planned pieces, with a reason; only within the lot the inspection judged.",
    },
  }),
  ...definePermissions('shipping', {
    'unreleased.override': {
      risk: 'write',
      description: "Ship a batch style's garments before quality released them, with a reason (quality is told); never a serial-tracked style's garments.",
    },
    'ship.undo': {
      risk: 'write',
      description: 'Undo a shipment marked shipped by mistake, the same day, with a reason: back to packed, its stock and cost of sales reversed; never once invoiced, scanned by the carrier or handed over on a closed day sheet.',
    },
    'delivery.undo': {
      risk: 'write',
      description: 'Undo a delivery or a return marked by mistake, with a reason: back to shipped, the proof of delivery cleared; never once the returned garments were received.',
    },
  }),
]

export const QUALITY_INSPECTIONS_OVERRIDE = 'quality.inspections.override' satisfies Permission
export const QUALITY_GARMENTS_RELEASE_OVERRIDE = 'quality.garments.release.override' satisfies Permission
export const QUALITY_GARMENTS_OVERS_OVERRIDE = 'quality.garments.overs.override' satisfies Permission
export const SHIPPING_UNRELEASED_OVERRIDE = 'shipping.unreleased.override' satisfies Permission
export const SHIPPING_SHIP_UNDO = 'shipping.ship.undo' satisfies Permission
export const SHIPPING_DELIVERY_UNDO = 'shipping.delivery.undo' satisfies Permission

export const FLOW_D_OVERRIDE_PERMISSIONS: readonly Permission[] = Object.freeze([QUALITY_INSPECTIONS_OVERRIDE, QUALITY_GARMENTS_RELEASE_OVERRIDE, QUALITY_GARMENTS_OVERS_OVERRIDE, SHIPPING_UNRELEASED_OVERRIDE, SHIPPING_SHIP_UNDO, SHIPPING_DELIVERY_UNDO])

/** What a floor role may hold of them (FLOOR_SHARED_PERMISSIONS): the bench's sign (D8) at its own site. */
export const FLOW_D_OVERRIDE_FLOOR_PERMISSIONS: readonly Permission[] = Object.freeze([QUALITY_INSPECTIONS_OVERRIDE])

/** The role templates that hold them (the owner holds every office permission). */
export const FLOW_D_OVERRIDE_ADDS: Readonly<Record<string, readonly Permission[]>> = Object.freeze({
  quality_inspector: [QUALITY_INSPECTIONS_OVERRIDE, QUALITY_GARMENTS_RELEASE_OVERRIDE, QUALITY_GARMENTS_OVERS_OVERRIDE],
  warehouse: [SHIPPING_UNRELEASED_OVERRIDE, SHIPPING_SHIP_UNDO, SHIPPING_DELIVERY_UNDO],
})

/** The floor templates: the floor inspector signs the bench's PASS over soft items. */
export const FLOW_D_OVERRIDE_FLOOR_ADDS: Readonly<Record<string, readonly Permission[]>> = Object.freeze({
  floor_inspector: [QUALITY_INSPECTIONS_OVERRIDE],
})

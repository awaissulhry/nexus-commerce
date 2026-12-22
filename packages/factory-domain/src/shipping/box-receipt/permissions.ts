import { definePartnerPermissions } from '../../auth/partners/permissions'
import type { Permission } from '../../core/permissions'

/**
 * A brand's own people say which boxes arrived (box labels with a QR, 2026-12-22). The PARTNER's (area `portal`, flagged `partner`:
 * held only by partner roles). Reading a box needs only portal.salesOrders.view; this right marks it received and takes that back,
 * for the boxes of the person's own organisation. The office does the same with shipping.manage.
 *
 * Given to the customer Buyer, Quality and Production: the people who open the boxes and act on what came; the customer Admin follows
 * by itself. Finance, Designer and Viewer read.
 */
export const PORTAL_BOXES_DEFINITIONS = definePartnerPermissions('portal', {
  'boxes.receive': {
    risk: 'write',
    description: "Mark the boxes of your organisation's shipments as received, and undo it. With the last box the shipment is delivered.",
  },
})

export const PORTAL_BOXES_RECEIVE = 'portal.boxes.receive' satisfies Permission
export const PORTAL_BOXES_PERMISSIONS: readonly Permission[] = Object.freeze([PORTAL_BOXES_RECEIVE])

/** The partner templates that receive boxes (template key → permissions; the customer Admin follows). */
export const PORTAL_BOXES_ADDS: Readonly<Record<string, readonly Permission[]>> = Object.freeze({
  'customer-buyer': [PORTAL_BOXES_RECEIVE],
  'customer-quality': [PORTAL_BOXES_RECEIVE],
  'customer-production': [PORTAL_BOXES_RECEIVE],
})

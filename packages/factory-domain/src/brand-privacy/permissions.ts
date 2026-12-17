import type { Permission } from '../core/permissions'
import { definePartnerPermissions } from '../auth/partners/permissions'

/**
 * N22 (the Owner, 2026-12-17: "designers do not see private things"; owner round session 6, plan "all 3 A"): what the designers of a
 * brand's orders see. Two rights of the PARTNER's (area `portal`, flagged `partner`: held only by partner roles), checked against the
 * person's own party:
 *   designerShares.manage   share prices, addresses or the brand's customers' contact details with the designers, always or on one
 *                           order, and stop it: the customer ADMIN alone (the brand's designer never shares with itself; the office has
 *                           no such right and the database no grant for it)
 *   privateDetails.view     see addresses and the brand's customers' contact details without a share: every customer role but the
 *                           Designer. A role without it reads as a designer does (./rules): a copied role must be given it.
 * Prices need no right here: the price grain of the role decides them, as everywhere.
 */
export const BRAND_PRIVACY_DEFINITIONS = definePartnerPermissions('portal', {
  'designerShares.manage': {
    risk: 'write',
    description:
      "Decide what the designers see: share prices, addresses or your customers' contact details with your designers and the factory's, always or on one order, and stop it at any time. The factory cannot switch it.",
  },
  'privateDetails.view': {
    risk: 'read',
    description: "See the delivery and billing addresses of your orders and the contact details of your own customers. A person without it, such as a Designer, sees them only when your Admin shares them.",
  },
})

export const PORTAL_DESIGNER_SHARES_MANAGE = 'portal.designerShares.manage' satisfies Permission
export const PORTAL_PRIVATE_DETAILS_VIEW = 'portal.privateDetails.view' satisfies Permission

export const BRAND_PRIVACY_PERMISSIONS: readonly Permission[] = Object.freeze([PORTAL_DESIGNER_SHARES_MANAGE, PORTAL_PRIVATE_DETAILS_VIEW])

/** The customer roles that see private details without a share (template keys; the Admin follows): every one but the Designer. */
export const PRIVATE_DETAILS_TEMPLATES: readonly string[] = Object.freeze(['customer-buyer', 'customer-finance', 'customer-quality', 'customer-production', 'customer-viewer'])

/** The partner templates (template key → permissions; the customer Admin holds the union of the others, and the sharing alone). */
export const BRAND_PRIVACY_ADDS: Readonly<Record<string, readonly Permission[]>> = Object.freeze({
  ...Object.fromEntries(PRIVATE_DETAILS_TEMPLATES.map((key): [string, readonly Permission[]] => [key, [PORTAL_PRIVATE_DETAILS_VIEW]])),
  'customer-admin': [PORTAL_DESIGNER_SHARES_MANAGE],
})

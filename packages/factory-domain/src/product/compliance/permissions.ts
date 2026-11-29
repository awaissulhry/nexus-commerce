import { CERTIFICATES_VIEW } from '../../compliance/certificates/permissions'
import type { Permission } from '../../core/permissions'
import { definePermissions } from '../../auth/permissions/registry'

/**
 * The style compliance tab's permissions (B-W1-20; A2 SCR-045). Declared with their descriptions in
 * `auth/permissions/catalogue.ts` (COMPLIANCE_DEFINITIONS), checked with can() against the style's company (a
 * tenant-wide style is written only by a grant over every company).
 *
 * Reading reuses the certificate register's view permission: the tab is the style's certificate coverage, its PPE class
 * and the paperwork that cites the certificate, and whoever may see the register may see this. Writing is its own
 * permission: a signed EU Declaration of Conformity and the user information leaflet are the maker's declarations that
 * travel with the goods (Reg. (EU) 2016/425 art. 8(7)(8), art. 15), not a notified body's certificate, and the W2b
 * declaration generator (PRD-292) extends the same area.
 */

/** See a style's PPE class, its certificate coverage per colourway and size, its DoC and leaflet files. */
export const STYLE_COMPLIANCE_VIEW: Permission = CERTIFICATES_VIEW
/** Upload a style revision's signed DoC and user information leaflet per language, and replace them with a new version. */
export const DECLARATIONS_MANAGE = 'compliance.declarations.manage' satisfies Permission

// ── owb-b-f1d (the Owner's "Narrow it", 2026-11-28): a product's Compliance tab, never the Compliance area ─────────────────────
/**
 *   product.compliance.view   read a product's Compliance tab: its PPE class, the certificates that cover it, its signed DoC and
 *                             leaflet (GET /product/styles/:styleId/compliance, …/documents, …/documents/:documentId and the file's
 *                             download). Those four reads take compliance.certificates.view OR this right; the Compliance AREA
 *                             (the certificate register, declarations, labels, sourcing, rules, tests …) stays
 *                             compliance.certificates.view only. Office only; it carries no money and writes nothing.
 */
export const PRODUCT_COMPLIANCE_DEFINITIONS = definePermissions('product', {
  'compliance.view': {
    risk: 'read',
    description: "Read a product's Compliance tab: its certificates and its documents. Never the Compliance area.",
  },
})

export const PRODUCT_COMPLIANCE_VIEW = 'product.compliance.view' satisfies Permission

export const PRODUCT_COMPLIANCE_PERMISSIONS: readonly Permission[] = Object.freeze([PRODUCT_COMPLIANCE_VIEW])

/** The rights that read a style's Compliance tab (the register's reader, or the tab's own narrow right). */
export const STYLE_COMPLIANCE_READERS: readonly Permission[] = Object.freeze([STYLE_COMPLIANCE_VIEW, PRODUCT_COMPLIANCE_VIEW])

/**
 * The role templates (roles/templates addedFor; the Owner from every(), read-only takes the read from every()). Sales reads the
 * product's Compliance tab (design § 5q "Who": Overview, Sizes, Compliance, Versions & changes) and nothing of the Compliance area.
 * owr- D11 line 1 (the Owner's yes on plan.md, 2026-11-29; prototype prodTabs: the designer's tabs hold Compliance): the office
 * Factory designer reads the tab too — never the Compliance area, never a write.
 */
export const PRODUCT_COMPLIANCE_ADDS: Readonly<Record<string, readonly Permission[]>> = Object.freeze({
  sales: [PRODUCT_COMPLIANCE_VIEW],
  designer: [PRODUCT_COMPLIANCE_VIEW],
})
// ── end owb-b-f1d ──

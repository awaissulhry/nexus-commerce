import type { Permission } from '../core/permissions'
import { definePartnerPermissions } from '../auth/partners/permissions'

/**
 * Your customers — the brand's own private book of its end customers and the money they owe it (owr- order workflow, the rest:
 * plan.md § 1 group 1, § 3 D10 + D11 line 5, the Owner's yes of 2026-11-29; R3 § 3 A and decision 5 (a); base settles 4 and 5).
 * The brand is the controller: the factory reads NOTHING of it (no office grant, no audit row, no outbox event, no search entry,
 * no notification, no export, and no office preview of a portal: auth/partners/rules previewPermissions leaves the book out).
 * S3 builds the routes and the pages (owr-s3-1 … owr-s3-3); these are only their rights. Every route also waits for the brand's
 * logged art. 28 acceptance (BrandBookAgreement).
 *
 * The PARTNER's (area `portal`, flagged `partner`: held only by partner roles), checked against the person's own party:
 *   brandCustomers.view     see Your customers (the book's customers, their contacts, addresses and links, the orders linked to
 *                           each) and, with the price grain of the role only, Payments and every amount ("You sell it for",
 *                           what each customer paid and owes)
 *   brandCustomers.manage   keep the book: add, change, archive, bring back and delete a customer, its contacts, addresses and
 *                           links; link an order and say who it is for; record, change and take out a payment (amounts only
 *                           with the price grain); export the book and erase one customer
 *
 * D11 line 5 / R3 decision 5 (a), as the prototype: the customer Buyer, Finance and Designer hold both; the customer Admin follows
 * by itself. Money only with the price grain: Buyer, Finance and Admin hold it, the Designer does not, so the Designer keeps the
 * book and sees no amount (no Payments row, no "You sell it for", no paid or owed). Never the customer's Quality, Production or
 * Viewer, never a supplier, workshop or guest role, never an office or floor role.
 */
export const BRAND_BOOK_DEFINITIONS = definePartnerPermissions('portal', {
  'brandCustomers.view': {
    risk: 'read',
    description:
      "See your own customers: the book of your organisation's end customers with their contacts, addresses and the orders linked to them; Payments and every amount only for roles that show prices. The factory never reads it.",
  },
  'brandCustomers.manage': {
    risk: 'write',
    description:
      'Keep your own customers: add, change, archive or delete a customer, its contacts and addresses; link an order to a customer; record its payments (amounts only for roles that show prices); export the book or erase one customer.',
  },
})

export const PORTAL_BRAND_CUSTOMERS_VIEW = 'portal.brandCustomers.view' satisfies Permission
export const PORTAL_BRAND_CUSTOMERS_MANAGE = 'portal.brandCustomers.manage' satisfies Permission

export const BRAND_BOOK_PERMISSIONS: readonly Permission[] = Object.freeze([PORTAL_BRAND_CUSTOMERS_VIEW, PORTAL_BRAND_CUSTOMERS_MANAGE])

/** The customer roles that open the book (template keys; the Admin follows). D11 line 5: Buyer, Finance, Designer. */
export const BRAND_BOOK_TEMPLATES: readonly string[] = Object.freeze(['customer-buyer', 'customer-finance', 'customer-designer'])

/** The partner templates (template key → permissions; the customer Admin follows by itself). */
export const BRAND_BOOK_ADDS: Readonly<Record<string, readonly Permission[]>> = Object.freeze(
  Object.fromEntries(BRAND_BOOK_TEMPLATES.map((key): [string, readonly Permission[]] => [key, [PORTAL_BRAND_CUSTOMERS_VIEW, PORTAL_BRAND_CUSTOMERS_MANAGE]])),
)

/** The partner reads an office preview of a portal never takes (settle 5: the book is invisible to the factory). */
export const NEVER_PREVIEWED: readonly Permission[] = Object.freeze([PORTAL_BRAND_CUSTOMERS_VIEW])

import type { Permission } from '@nexus/factory-domain/core/permissions'
import { PORTAL_ACCOUNTING_VIEW } from '@nexus/factory-domain/accounting/guest/permissions'
import { PORTAL_JOBS_VIEW } from '@nexus/factory-domain/purchasing/portal-jobs/permissions'
import { PORTAL_PURCHASE_ORDERS_VIEW } from '@nexus/factory-domain/purchasing/portal-orders/permissions'
import { PORTAL_SHIP_NOTICES_VIEW } from '@nexus/factory-domain/purchasing/ship-notices/permissions'
import { PORTAL_ACCOUNTING_FILTERS, PORTAL_JOBS_FILTERS, PORTAL_PURCHASE_ORDERS_FILTERS, PORTAL_SHIP_NOTICES_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal-supplier'
import type { ListFilterSpec } from '@nexus/factory-domain/views/filters/spec'
import { portalJobProducts } from '../../modules/purchasing/portal-jobs/read'
import { portalOrderMaterials } from '../../modules/purchasing/portal-orders/read'
import { portalNoticeOrders } from '../../modules/purchasing/ship-notices/portal'
import type { PortalChoicesRead, PortalFilterSource } from './portal'
import type { Choices, ChoicesAsk, FilterChoice, ReadKey } from './source'

/**
 * N33 F3 + F4 — the choices of the supplier's, the workshop's and the accountant's filter bars (GET /portal/list-filters/:list/:field,
 * ./portal.ts: the page's right over the session's party first). The brand wall: every choice is read from the session party's own rows
 * in the session's own scope (row-level security), the names in the system scope for THOSE ids only, as the list names them — an
 * article by its code and name, a style as the job card says it (never a private-label name), a purchase order by its number. No
 * customer, no brand and no price is ever a choice, and the party is never a parameter. The accountant's bar has fixed values only.
 */

/** A short list read whole as choices (./portal.ts `listedChoices`, handed in: this file is read by ./portal.ts, never the other way). */
type Listed = (rows: readonly FilterChoice[], ask: ChoicesAsk) => Choices

const source = <const Spec extends ListFilterSpec>(spec: Spec, permission: Permission, choices: { readonly [Key in ReadKey<Spec>]: PortalChoicesRead }): PortalFilterSource => ({
  spec,
  permission,
  choices: choices as Readonly<Record<string, PortalChoicesRead>>,
})

/** The four lists' sources, for ./portal.ts's SOURCES. */
export const portalSupplierSources = (listed: Listed): readonly PortalFilterSource[] => [
  source(PORTAL_PURCHASE_ORDERS_FILTERS, PORTAL_PURCHASE_ORDERS_VIEW, {
    material: async (portal, ask) => listed(await portalOrderMaterials(portal.request), ask),
  }),
  source(PORTAL_JOBS_FILTERS, PORTAL_JOBS_VIEW, {
    product: async (portal, ask) => listed(await portalJobProducts(portal.request), ask),
  }),
  source(PORTAL_SHIP_NOTICES_FILTERS, PORTAL_SHIP_NOTICES_VIEW, {
    order: async (portal, ask) => listed(await portalNoticeOrders(portal.request), ask),
  }),
  // The accountant's e-invoices: every field has its own values (no choices read); listed for its right and the guard of its fields.
  source(PORTAL_ACCOUNTING_FILTERS, PORTAL_ACCOUNTING_VIEW, {}),
]

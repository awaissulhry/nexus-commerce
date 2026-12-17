import { defineManifest } from '../../../core/manifest'

/**
 * owr-s4-f8 (finish audit PORTAL H10): "A new design… → Ask the factory" makes the customer's own DRAFT product — the right of a person who
 * keeps the customer's drafts (portal.orderDrafts.edit: the Buyer and the Designer, the Admin follows; the same right the window had for
 * its draft order), never in an office preview (checked in the handler). The product is written by the tenant's system after the checks.
 */
export const manifest = defineManifest({
  'POST /portal/catalogue/designs': { audiences: ['partner'], permission: 'portal.orderDrafts.edit', scope: 'party' },
  // s2-grid (session 2 PR 1): the factory's own product types the window offers (names only, never a price).
  'GET /portal/catalogue/design-kinds': { audiences: ['partner'], permission: 'portal.orderDrafts.edit', scope: 'party' },
})

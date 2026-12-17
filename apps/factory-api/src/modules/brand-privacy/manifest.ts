import { defineManifest } from '../../core/manifest'

/**
 * What the designers see (N22, owner round 2026-12-17, session 6): the brand's own switches. Partner sessions only, inside their party
 * (row-level security). Every person of the brand reads what is shared; only its Admin shares and stops
 * (portal.designerShares.manage, checked again in the handler, refused in an office preview). The factory has no route that writes one,
 * no right and no database grant.
 */
export const manifest = defineManifest({
  'GET /portal/designer-shares': { audiences: ['partner'], permission: 'portal.colleagues.view', scope: 'party' },
  'POST /portal/designer-shares': { audiences: ['partner'], permission: 'portal.designerShares.manage', scope: 'party' },
  'POST /portal/designer-shares/:id/end': { audiences: ['partner'], permission: 'portal.designerShares.manage', scope: 'party' },
})

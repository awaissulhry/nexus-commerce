import { z } from 'zod'
import { defineEvent } from '../events/define'
import { TECH_PACK_AUDIENCES } from '../product/techpack/rules'

/**
 * The tech pack's event (B-W2b-230; the code is factory-domain product/techpack). A module folder of its own, as
 * product-measures and product-lifecycle (the event guard wants `src/<module>/events.ts`). apps/factory-api's
 * modules/product/techpack emits it in the command that keeps a new PDF version.
 *
 *   style.tech_pack_made        a new version of a revision's tech pack PDF was kept (for an audience and a language)
 *   style.artwork_changed       owr-s4-7s: a logo row of the style was added, changed, taken out or put back (round 38 "Logos and
 *                               artwork"; modules/product/artwork)
 *
 * Live on the style's Tech pack and Documents tabs for product.bom.view. Ids, codes and what was made only: no person, no
 * party, no money.
 */
export const events = [
  defineEvent({
    type: 'style.tech_pack_made',
    context: 'product-techpack',
    description: "A new version of a style revision's tech pack PDF was kept, for an audience (internal, a workshop, a brand) and a language.",
    payload: z.strictObject({
      styleId: z.uuid(),
      code: z.string(),
      revisionId: z.uuid(),
      revision: z.number().int(),
      generatedDocumentId: z.uuid(),
      version: z.number().int(),
      audience: z.enum(TECH_PACK_AUDIENCES),
      language: z.string(),
    }),
    live: { permission: 'product.bom.view', fields: ['styleId', 'code', 'revisionId', 'revision', 'generatedDocumentId', 'version', 'audience', 'language'] },
  }),
  defineEvent({
    type: 'style.artwork_changed',
    context: 'product-techpack',
    description: 'A logo row of a style (Logos and artwork) was added, changed, taken out or put back.',
    payload: z.strictObject({ styleId: z.uuid(), artworkId: z.uuid(), change: z.enum(['ADDED', 'CHANGED', 'TAKEN_OUT', 'PUT_BACK']) }),
    live: { permission: 'product.styles.view', fields: ['styleId', 'artworkId', 'change'] },
  }),
] as const

import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { NEW_DESIGN_KINDS, NEW_DESIGN_NAME_MAX } from '@nexus/factory-domain/product/portal-designs/rules'

/**
 * owr-s4-f8 (finish audit PORTAL H10; prototype prod.js:153-167 `prodNew`): the customer's "A new design… → Ask the factory" — the name
 * and the kind of the window; the answer names the draft product made (its page opens next). The shape is FIXED (the web's
 * portal/customer/catalogue/api.ts codes against it).
 */
export const newDesignBody = input({
  name: z.string().trim().min(1).max(NEW_DESIGN_NAME_MAX),
  /** One of the window's fixed kinds — or (s2-grid) `productTypeId`, one of the factory's own product types: one of the two. */
  kind: z.enum(NEW_DESIGN_KINDS).optional(),
  /** s2-grid (session 2 PR 1, the Owner's plan item 3): one of the factory's own product types (GET /portal/catalogue/design-kinds). */
  productTypeId: id().optional(),
  /** s2-grid: a picture of one of the customer's own drafts (JPEG, PNG or WebP): copied onto the design as its main picture. */
  pictureFileId: id().optional(),
})
export type NewDesignBody = z.output<typeof newDesignBody>

export const newDesignView = output({
  styleId: id(),
  code: z.string(),
  /** s2-grid: the design's main picture (the copy of the draft's file); null: none asked, or not carried (`pictureWords` says why). */
  picture: output({ fileId: id() }).nullable().optional(),
  pictureWords: output({ it: z.string(), en: z.string() }).nullable().optional(),
})
export type NewDesignView = z.infer<typeof newDesignView>

export const newDesignContract = defineContract({ body: newDesignBody, response: { 201: newDesignView } })

/** s2-grid: the factory's own product types a new design may be (ACTIVE; tenant-wide or of the portal's company), by name. */
export const designKindsView = output({ kinds: z.array(output({ id: id(), code: z.string(), name: z.string(), nameI18n: output({ it: z.string().optional(), en: z.string().optional() }).nullable(), productType: z.string() })) })
export const designKindsContract = defineContract({ response: { 200: designKindsView } })

import { z } from 'zod'
import { id, instant, output } from '@nexus/factory-domain/core/contracts'

/** A basket's picture as every screen gets it (./pictures.ts); no picture (or one that no browser draws) is null. A PDF's `src` is the PDF: the browser draws its first page. */
export const basketPictureView = output({
  fileId: id(),
  src: z.string(),
  expiresAt: instant(),
  contentType: z.string(),
  /** Whose it is: the basket's own line, its order (a line without a design), or the product. */
  of: z.enum(['LINE', 'ORDER', 'PRODUCT']),
  /** Since when the floor has it, when it is not the one the basket was printed with; null: the same one. */
  since: instant().nullable(),
})
export type BasketPictureView = z.infer<typeof basketPictureView>

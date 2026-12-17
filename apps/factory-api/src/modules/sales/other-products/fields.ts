import { COLOUR_NAME_MAX, OTHER_PRODUCT_KINDS, OTHER_PRODUCT_NAME_MAX } from '@nexus/factory-domain/sales/other-products/rules'
import { z } from 'zod'
import { id, input, output } from '@nexus/factory-domain/core/contracts'

/**
 * s2-lines-tabs (session 2 PR 3, the Owner's plan D3 and D7): the body fields of "Make it a new product" and "Add the colour", shared by
 * the Confirm of a draft's rows (portal-ordering) and of the new lines asked after it (line-asks). ./make.ts makes them.
 */

/** A new product for this customer: named by `key` from each line made with it; equal words of one kind are ONE product. */
export const newProductInput = input({
  key: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  /** The row's words, or what the office types. */
  name: z.string().trim().min(1).max(OTHER_PRODUCT_NAME_MAX),
  /** Its kind: one of the window's seven, or (`productTypeId`) one of the factory's own product types. Exactly one. */
  kind: z.enum(OTHER_PRODUCT_KINDS).optional(),
  productTypeId: id().optional(),
})
export const newProductsInput = z.array(newProductInput).max(200)

/** A colour the line's product does not have, in words: the product's colour of that name when it has one, else added to it. */
export const newColourInput = input({ name: z.string().trim().min(1).max(COLOUR_NAME_MAX) })

/** "Did you mean …?": a product of this customer whose name is the row's words (`same`) or close to them. */
export const closeProductView = output({ styleId: id(), code: z.string(), name: z.string(), same: z.boolean() })

import { z } from 'zod'
import { defineContract, id, input, output, quantity } from '@nexus/factory-domain/core/contracts'
import { UOMS } from '@nexus/factory-domain/product/units/units'

/**
 * "You want 20 always" (factory-domain planning/settings/always): the number of a material at a site, one for every colour or one for each.
 * Quantities are texts in the material's base unit. No money.
 */
const alwaysView = output({
  /** null: every colour of it. */
  colour: output({ id: id(), code: z.string(), name: z.string() }).nullable(),
  always: z.string().nullable(),
  /** Buy up to this many; null with a number: by lots, as somebody set by hand. */
  upTo: z.string().nullable(),
})
const answer = output({
  site: output({ id: id(), code: z.string(), name: z.string() }),
  item: output({ id: id(), code: z.string(), name: z.string(), baseUom: z.enum(UOMS), colours: z.array(output({ id: id(), code: z.string(), name: z.string() })) }),
  numbers: z.array(alwaysView),
  /** The reader may change them. */
  may: z.boolean(),
})

export const getAlwaysContract = defineContract({ querystring: input({ siteId: id(), itemId: id() }), response: { 200: answer } })

export const setAlwaysContract = defineContract({
  body: input({ siteId: id(), itemId: id(), itemColourId: id().nullable(), /** null: no number any more, it is bought for the orders only. */ always: quantity().nullable(), upTo: quantity().nullable().optional() }),
  response: { 200: answer },
})

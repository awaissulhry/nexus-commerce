import { z } from 'zod'
import { defineContract, id, input, output, quantity } from '@nexus/factory-domain/core/contracts'
import { LEFT_OUT } from '@nexus/factory-domain/inventory/stock-now/for-work'
import { UOMS } from '@nexus/factory-domain/product/units/units'
import { givenLine, leftOutLine } from '../../inventory/stock-now/contract'

/** "All used?", asked where a basket was cut (./used.ts). Quantities are decimal texts in the material's base unit; nothing here is money. */

const decimal = z.string()
const params = input({ bundleId: id() })

export const usedAskContract = defineContract({
  params,
  response: {
    200: output({
      bundleId: id(),
      code: z.string(),
      /** Somebody answered for this basket, and the answer stands. */
      answered: z.boolean(),
      /** Nothing to ask: it was answered, all of it was given before, or nothing of it is cut. */
      asks: z.array(output({ itemId: id(), itemColourId: id().nullable(), name: z.string(), colour: z.string().nullable(), uom: z.enum(UOMS), /** By the plan of the work, for this basket. */ planned: decimal, /** What leaves the stock with a yes: a hide goes whole. */ quantity: decimal,
        /** Kept hide by hide. The hides a yes takes (none: the person says which), and what one may choose from. */
        byHide: z.boolean(), hideIds: z.array(id()), hides: z.array(output({ hideId: id(), code: z.string(), quantity: decimal, lot: z.string().nullable(), place: z.string().nullable() })) })),
    }),
  },
})

/** Before the first cut: which material, how much, from which lot, and where it lies. */
export const cutFromContract = defineContract({
  params,
  response: {
    200: output({
      bundleId: id(),
      code: z.string(),
      /** Empty: nothing of it is cut, or it is cut already. */
      materials: z.array(
        output({
          itemId: id(), itemColourId: id().nullable(), name: z.string(), colour: z.string().nullable(), uom: z.enum(UOMS),
          /** By the plan of the work, for this basket. */
          quantity: decimal,
          /** Approved substitutes that are cut in its place, by name. */
          instead: z.array(z.string()),
          /** The work was given it already. */
          given: z.boolean(),
          /** Leather kept hide by hide: how many would go. */
          hides: z.number().int(),
          lots: z.array(z.string()), hideCodes: z.array(z.string()), places: z.array(z.string()),
          /** Why the app names no lot: a person of the warehouse says it. */
          why: z.enum(LEFT_OUT).nullable(),
        }),
      ),
    }),
  },
})

export const sayUsedContract = defineContract({
  params,
  /** Left out: as planned. Else how much of each: what is not named is as planned. */
  body: input({ materials: z.array(input({ itemId: id(), itemColourId: id().nullish(), quantity: quantity().optional(), /** Leather kept hide by hide: which ones were cut; none: nothing of it. */ hideIds: z.array(id()).max(50).optional() })).max(20).optional(), /** Far more than the plan, and it is right. */ sure: z.boolean().optional() }).nullish(),
  response: { 201: output({ /** Its one way back; null: nothing left the stock. */ actId: id().nullable(), given: z.array(givenLine), leftOut: z.array(leftOutLine), /** Somebody answered for this basket before. */ before: z.boolean() }) },
})

import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { PARTS } from '@nexus/factory-domain/org/parts'

/** The parts of the app a company uses, each with why it is on or off, and one choice (its own way back). No money, no person's figure. */

const part = z.enum(PARTS)
const version = () => z.number().int().min(0)

export const partView = output({
  part,
  on: z.boolean(),
  /** The company has records of this part. While nobody chose, this alone decides. */
  inUse: z.boolean(),
  /** How much work of it is not finished yet; asked only where somebody switched it off. */
  open: z.number().int().min(0),
  /** What somebody chose; null: nobody, or they took it back. */
  chosen: z.boolean().nullable(),
  /** 0: never chosen. Send it back with the next choice. */
  version: version(),
  changedAt: instant().nullable(),
  changedBy: output({ id: id(), name: z.string() }).nullable(),
})
export type PartView = z.infer<typeof partView>

export const partsContract = defineContract({
  params: input({ companyId: id() }),
  response: { 200: output({ parts: z.array(partView), mayChange: z.boolean() }) },
})

export const choosePartContract = defineContract({
  params: input({ companyId: id(), part }),
  /** `on: null` takes a choice back: the part is as if nobody had chosen. */
  body: input({ on: z.boolean().nullable(), version: version() }),
  response: { 200: output({ part: partView, before: z.boolean().nullable() }) },
})
export type ChoosePartBody = { readonly on: boolean | null; readonly version: number }

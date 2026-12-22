import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { DOCUMENT_KINDS } from '@nexus/factory-domain/numbering/kinds'
import { READY_DEPARTMENTS } from '@nexus/factory-domain/production/departments/ready'
import { departmentView } from '../../../modules/production/departments/contract'
import { startNumbers } from '../../numbering/contract'

/**
 * "Get the factory ready" (Admin › All settings): what "Fill in the usual things" finds missing, by part, and what one press makes.
 * A part is null when it is not the person's to read; `may` says whether they may fill it.
 */

const number = () => z.number().int()

export const numbersPart = output({
  companies: z.array(
    output({
      companyId: id(),
      code: z.string(),
      name: z.string(),
      may: z.boolean(),
      /** How many series one order needs, and those the company has none of; a fiscal one is made only with a start number the person saw. */
      needed: number(),
      missing: z.array(output({ kind: z.enum(DOCUMENT_KINDS), fiscal: z.boolean(), pattern: z.string() })),
    }),
  ),
})

export const sizesPart = output({
  may: z.boolean(),
  /** The size lists in use the person sees. */
  lists: number(),
  /** The usual lists a press makes: only for a factory with no list at all. */
  missing: z.array(output({ code: z.string(), name: z.string() })),
})

export const departmentsPart = output({
  may: z.boolean(),
  departments: z.array(departmentView),
  /** The kinds of the open departments that a plant has no work centre of. */
  missingCentres: z.array(output({ siteId: id(), siteCode: z.string(), kind: z.string() })),
})

export const basketsPart = output({
  /** The active plants, and whether a print makes the baskets there. */
  sites: z.array(output({ siteId: id(), companyId: id(), name: z.string(), on: z.boolean(), may: z.boolean() })),
})

export const machinesPart = output({
  may: z.boolean(),
  types: number(),
  /** The types and signs of trouble a press adds: only for a factory with no type at all. */
  missing: number(),
})

export const setupView = output({
  numbers: numbersPart.nullable(),
  sizes: sizesPart.nullable(),
  departments: departmentsPart.nullable(),
  baskets: basketsPart.nullable(),
  machines: machinesPart.nullable(),
})
export type SetupView = z.infer<typeof setupView>

export const readSetupContract = defineContract({ response: { 200: setupView } })

export const FILL_PARTS = ['numbers', 'sizes', 'departments', 'baskets', 'machines'] as const
export type FillPart = (typeof FILL_PARTS)[number]

/** What the person saw in the list and pressed for. What is there already is left as it is; a part outside their rights is left out. */
export const fillBody = input({
  numbers: z.array(input({ companyId: id(), starts: startNumbers().optional() })).max(50).optional(),
  sizes: z.boolean().optional(),
  /** Ready departments, by the list's number. */
  departments: z.array(number().min(1).max(READY_DEPARTMENTS.length)).max(READY_DEPARTMENTS.length).optional(),
  /** Work centres for the kinds of the departments that are there already (a new department brings its own). */
  workCentres: z.boolean().optional(),
  /** The sites where a print makes the baskets from now on. */
  baskets: z.array(id()).max(200).optional(),
  machines: z.boolean().optional(),
})
export type FillBody = z.output<typeof fillBody>

export const fillResult = output({
  made: output({ numbers: number(), sizes: number(), departments: number(), workCentres: number(), baskets: number(), machines: number() }),
  /** The parts asked for that the person has no right to fill: nothing was done for them. */
  left: z.array(z.enum(FILL_PARTS)),
})
export type FillResult = z.infer<typeof fillResult>

export const fillContract = defineContract({ body: fillBody, response: { 200: fillResult } })

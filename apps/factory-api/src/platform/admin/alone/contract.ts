import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { ALONE_LIST, ALONE_RIGHTS, type AloneRight } from '@nexus/factory-domain/approvals/alone'

/**
 * "While you are the only person who may say yes, you may say yes to your own ask" (factory-domain approvals/alone): the switch of a company.
 * `on`: since when and by whom; null: off. `others`: another active person could say yes to a request now, so it does nothing at the moment.
 */
export const aloneView = output({
  companyId: id(),
  company: z.string(),
  on: output({ at: instant(), by: z.string().nullable() }).nullable(),
  /** The number of the list of doors they said yes to (factory-domain approvals/alone ALONE_DOORS); null: off. A newer one asks once more. */
  list: z.number().int().nullable(),
  offAt: instant().nullable(),
  others: z.boolean(),
  /** The reader is the Owner and keeps this company's settings: only they switch it on. */
  maySwitchOn: z.boolean(),
  /**
   * The workers of the reader's own name on the floor of this company, joined to nobody: until the Owner says which of them they are, the program
   * counts them as somebody else. `sure`: there is exactly one, so the question comes with its answer ticked.
   */
  workers: z.array(output({ id: id(), name: z.string(), site: z.string() })),
  sure: z.boolean(),
  /** A worker the reader makes now under their own name is joined to them at once. */
  joinsNew: z.boolean(),
})
const params = input({ companyId: id() })
export const getAloneContract = defineContract({ params, response: { 200: aloneView } })
/** On asks a fresh code, and so does joining a worker while it is on; off never does. The same press twice says the same. */
export const setAloneContract = defineContract({ params, body: input({ on: z.boolean(), /** With `on`: the list the page showed, which is what the yes is to. */ list: z.number().int().min(1).max(ALONE_LIST).optional(), /** With `on`: the workers of their own name who are the Owner. */ workerIds: z.array(id()).max(20).optional() }), response: { 200: aloneView } })
/** A second person opened the list of the yeses said alone: their Today says it no more. */
export const lookedAloneContract = defineContract({ params, response: { 200: output({ looked: z.boolean() }) } })
const aloneRight = z.enum(Object.keys(ALONE_RIGHTS) as [AloneRight, ...AloneRight[]])
/** The rights for which the reader is alone in this company now, so that their own waits for nobody else: what a page lets them press. */
export const aloneMineContract = defineContract({ params, querystring: input({ /** For a thing of the whole group: alone in every company, and each said yes. */ everywhere: z.enum(['true', 'false']).optional() }), response: { 200: output({ rights: z.array(aloneRight), /** They would be, once they switch it on: this reader is the Owner. */ offers: z.array(output({ right: aloneRight, /** The company to switch it on for. */ companyId: id() })) }) } })

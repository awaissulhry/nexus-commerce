import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'

/**
 * "While you are the only person who may say yes, you may say yes to your own ask" (factory-domain approvals/alone): the switch of a company.
 * `on`: since when and by whom; null: off. `others`: another active person could say yes to a request now, so it does nothing at the moment.
 */
export const aloneView = output({
  companyId: id(),
  on: output({ at: instant(), by: z.string().nullable() }).nullable(),
  offAt: instant().nullable(),
  others: z.boolean(),
  /** The reader is the Owner and keeps this company's settings: only they switch it on. */
  maySwitchOn: z.boolean(),
})
const params = input({ companyId: id() })
export const getAloneContract = defineContract({ params, response: { 200: aloneView } })
/** On asks a fresh code; off never does. The same press twice says the same. */
export const setAloneContract = defineContract({ params, body: input({ on: z.boolean() }), response: { 200: aloneView } })

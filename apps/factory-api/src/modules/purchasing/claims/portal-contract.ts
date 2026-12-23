import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { UOMS } from '@nexus/factory-domain/product/units/units'
import { ANSWER_FILES, PORTAL_CLAIM_ANSWERS, PORTAL_CLAIM_SHOWS, PORTAL_CLAIM_STATES } from '@nexus/factory-domain/purchasing/claims/portal'
import { CLAIM_LIMITS, CLAIM_REMEDIES } from '@nexus/factory-domain/purchasing/claims/rules'

/** A claim in the supplier's portal (./portal says who reads it and what is never in it). */
const card = {
  id: id(),
  number: z.string(),
  state: z.enum(PORTAL_CLAIM_STATES),
  sentAt: instant().nullable(),
  /** What is wrong, in both languages; null: only in our words. */
  what: output({ it: z.string(), en: z.string() }).nullable(),
  order: output({ id: id(), number: z.string() }).nullable(),
  things: z.number().int(),
  first: output({ name: z.string(), colour: z.string().nullable(), quantity: z.string(), uom: z.enum(UOMS) }).nullable(),
  /** What we asked for (after a yes: what comes). */
  asked: z.enum(CLAIM_REMEDIES),
  /** The goods go back to the supplier. */
  goodsBack: z.boolean(),
  canAnswer: z.boolean(),
  version: z.number().int(),
}
const claim = output({
  ...card,
  company: z.string(),
  words: z.string().nullable(),
  /** The supplier's own delivery note the goods came with. */
  delivery: output({ number: z.string(), day: businessDate().nullable() }).nullable(),
  /** Our delivery note the goods went back with. */
  returnNote: output({ number: z.string(), day: businessDate().nullable() }).nullable(),
  lines: z.array(output({ id: id(), name: z.string(), code: z.string(), yourCode: z.string().nullable(), colour: z.string().nullable(), quantity: z.string(), uom: z.enum(UOMS), yourLot: z.string().nullable(), yourHide: z.string().nullable(), words: z.string().nullable() })),
  /** `ready` false: the supplier's file is still checked for viruses. */
  files: z.array(output({ id: id(), name: z.string(), kind: z.enum(['LETTER', 'PHOTO', 'YOURS', 'OURS']), contentType: z.string(), sizeBytes: z.number().int(), ready: z.boolean() })),
  /** The last answer; `words` only when it was given in the portal. */
  answer: output({ said: z.enum(PORTAL_CLAIM_ANSWERS), /** New goods: the day they come by. */ by: businessDate().nullable(), words: z.string().nullable(), at: instant() }).nullable(),
  askedAgain: z.boolean(),
})
const params = input({ claimId: id() })
const one = output({ claim })

export const portalClaimsContract = defineContract({
  querystring: input({ show: z.enum(PORTAL_CLAIM_SHOWS).default('open') }),
  response: { 200: output({ asOf: instant(), counts: output({ waiting: z.number().int(), open: z.number().int(), all: z.number().int() }), items: z.array(output(card)), more: z.boolean(), live: output({ events: z.array(z.string()) }) }) },
})
export const portalClaimContract = defineContract({ params, response: { 200: one } })
export const answerPortalClaimContract = defineContract({
  params,
  body: input({ version: z.number().int().min(1), answer: z.enum(PORTAL_CLAIM_ANSWERS), words: z.string().trim().max(CLAIM_LIMITS.answer).nullable().optional(), /** REPLACEMENT: the day the new goods come by, today at the earliest. */ by: businessDate().nullable().optional(), fileIds: z.array(id()).max(ANSWER_FILES).optional() }),
  response: { 200: one },
})

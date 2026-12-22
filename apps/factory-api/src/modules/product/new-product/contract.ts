import { z } from 'zod'
import { businessDate, defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { NEW_PRODUCT_PARTS } from '@nexus/factory-domain/product/new-product/rules'
import { PRODUCT_TYPES } from '@nexus/factory-domain/product/styles/rules'
import { TITLE_MAX } from '@nexus/factory-domain/tasks/rules'

/** A new product in one press (./make.ts, ./fill.ts) and what its window shows (./offer.ts). No price and no cost anywhere. */

const picture = output({ fileId: id(), src: z.string().nullable() }).nullable()
const name = z.string().trim().min(1).max(200)

/** A product as the window offers it. */
const product = output({
  id: id(),
  code: z.string(),
  name: z.string(),
  productType: z.enum(PRODUCT_TYPES),
  /** Its kind in the factory's own words; null: none named. */
  kind: z.string().nullable(),
  customer: output({ id: id(), name: z.string() }).nullable(),
  picture,
  /** The day it was last ordered. */
  ordered: businessDate().nullable(),
  sizes: z.array(z.string()),
  madeToMeasure: z.boolean(),
  colours: z.array(z.string()),
  /** What comes along when it is copied; null: it has none to give. */
  parts: output({ steps: z.number().int(), materials: z.number().int(), label: z.string().nullable(), pictures: z.number().int() }),
  /** Certificates that cover it now, by number ("same cut, same leather"). */
  certificates: z.array(z.string()),
  /** The law asks a certificate before its first print. */
  needsCertificate: z.boolean(),
})

export const offerContract = defineContract({
  /** `designId`: the draft the guess is for; `find`: words of a name or a code. */
  querystring: input({ designId: id().optional(), find: z.string().trim().max(100).optional() }),
  response: {
    200: output({
      /** Products that are made already, the ones ordered last first. */
      products: z.array(product),
      /** Drafts that a customer's order or the portal made and nobody filled yet, oldest first. */
      designs: z.array(output({ id: id(), code: z.string(), name: z.string(), productType: z.enum(PRODUCT_TYPES), kind: z.string().nullable(), customer: output({ id: id(), name: z.string() }).nullable(), picture, order: output({ id: id(), number: z.string() }).nullable(), madeOn: businessDate(), files: z.number().int() })),
      /** The product the design named is most like, by the app; null: no guess. */
      guess: id().nullable(),
      may: output({
        /** The new product goes into use in the same press; else the production manager is asked. */
        release: z.boolean(),
        /** May say that a certificate covers it too. */
        certificate: z.boolean(),
      }),
    }),
  },
})

const made = output({
  product: output({ id: id(), code: z.string(), name: z.string(), version: z.number().int() }),
  /** In use now: it can be ordered and printed. */
  released: z.boolean(),
  /** Why it stays a draft, in words; empty: it is in use, or the person may not release (then ask). */
  stops: z.array(output({ code: z.string(), words: z.string() })),
  /** What came along. */
  copied: output({ steps: z.number().int(), materials: z.number().int(), colours: z.number().int(), label: z.boolean(), pictures: z.number().int(), certificates: z.array(z.string()) }),
  /** What could not come along, in words. */
  notes: z.array(z.string()),
})

export const likeContract = defineContract({
  body: input({
    fromStyleId: id(),
    name,
    /** For one customer only; null: every customer. */
    brandPartyId: id().nullable(),
    parts: z.array(z.enum(NEW_PRODUCT_PARTS)).max(NEW_PRODUCT_PARTS.length),
    /** "The certificate covers it too: same cut, same leather." Only who may change certificates. */
    certificate: z.boolean().optional(),
  }),
  response: { 201: made },
})

export const fillContract = defineContract({
  params: input({ styleId: id() }),
  body: input({ fromStyleId: id(), parts: z.array(z.enum(NEW_PRODUCT_PARTS)).max(NEW_PRODUCT_PARTS.length), certificate: z.boolean().optional() }),
  response: { 200: made },
})

export const ASKS = ['RELEASE', 'CERTIFICATE'] as const
export const askContract = defineContract({
  params: input({ styleId: id() }),
  body: input({ what: z.enum(ASKS), title: z.string().trim().min(3).max(TITLE_MAX) }),
  response: { 201: output({ task: output({ id: id(), version: z.number().int() }), asked: z.string().nullable() }) },
})

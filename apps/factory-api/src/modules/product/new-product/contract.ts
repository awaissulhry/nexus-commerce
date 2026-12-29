import { z } from 'zod'
import { businessDate, defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { OPEN_CODES, OPEN_STOPS } from '@nexus/factory-domain/product/new-product/open'
import { COVER_WAITS, NEW_PRODUCT_PARTS } from '@nexus/factory-domain/product/new-product/rules'
import { PRODUCT_TYPES } from '@nexus/factory-domain/product/styles/rules'
import { TITLE_MAX } from '@nexus/factory-domain/tasks/rules'

/** A new product in one press (./make.ts, ./fill.ts) and what its window shows (./offer.ts). No price and no cost anywhere. */

export const ASKS = ['RELEASE', 'CERTIFICATE'] as const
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
  kindId: id().nullable(),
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
  /** `designId`: the draft the guess is for; `customerId`: only this customer's drafts; `find`: words of a name or a code. */
  querystring: input({ designId: id().optional(), customerId: id().optional(), find: z.string().trim().max(100).optional() }),
  response: {
    200: output({
      /** Products that are made already, the ones ordered last first. */
      products: z.array(product),
      /** Drafts that a customer's order or the portal made and nobody filled yet, oldest first. */
      designs: z.array(output({ id: id(), code: z.string(), name: z.string(), productType: z.enum(PRODUCT_TYPES), kind: z.string().nullable(), kindId: id().nullable(), customer: output({ id: id(), name: z.string() }).nullable(), picture, order: output({ id: id(), number: z.string() }).nullable(), madeOn: businessDate(), files: z.number().int() })),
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
  /** "The certificate covers it too" was ticked and is not written: it is not in use yet, or its parts are not the same. null: it is, or nobody ticked it. */
  certificateWaits: z.enum(COVER_WAITS).nullable(),
  /** What could not come along, in words. */
  notes: z.array(z.string()),
  /** Who was asked in the same press, and for what; `name` null: nobody holds the right yet, the card waits for one. */
  asked: z.array(output({ what: z.enum(ASKS), name: z.string().nullable() })),
  /** A card that could not be written: the product is made all the same, and the page says that nobody was asked. */
  askFailed: z.boolean(),
  /** The person may take it back while no order has it (POST …/:styleId/undo). A design that was filled has no way back. */
  mayUndo: z.boolean(),
})

/** One card for who may do what the person may not, in the person's own language. */
const ask = input({ what: z.enum(ASKS), title: z.string().trim().min(3).max(TITLE_MAX) })

export const likeContract = defineContract({
  body: input({
    fromStyleId: id(),
    name,
    /** For one customer only; null: every customer. */
    brandPartyId: id().nullable(),
    /** The customer whose order or quote asks for it: any customer then, also a plain one. */
    ownCustomer: z.literal(true).optional(),
    /** The factory's own kind; absent: the kind of the product it is copied from. */
    kindId: id().optional(),
    parts: z.array(z.enum(NEW_PRODUCT_PARTS)).max(NEW_PRODUCT_PARTS.length),
    /** "The certificate covers it too: same cut, same leather." Only who may change certificates. */
    certificate: z.boolean().optional(),
    asks: z.array(ask).max(ASKS.length).optional(),
  }),
  response: { 201: made },
})

export const fillContract = defineContract({
  params: input({ styleId: id() }),
  body: input({ fromStyleId: id(), parts: z.array(z.enum(NEW_PRODUCT_PARTS)).max(NEW_PRODUCT_PARTS.length), certificate: z.boolean().optional(), asks: z.array(ask).max(ASKS.length).optional() }),
  response: { 200: made },
})

export const undoContract = defineContract({
  params: input({ styleId: id() }),
  body: input({}),
  response: { 200: output({ product: output({ id: id(), version: z.number().int() }) }) },
})

export const openContract = defineContract({
  params: input({ styleId: id() }),
  response: {
    200: output({
      things: z.array(
        output({
          code: z.enum(OPEN_CODES),
          stops: z.enum(OPEN_STOPS),
          /** CHECK: what is wrong, in the release check's own words. */
          words: z.string().nullable(),
          /** The person may solve it here. */
          mine: z.boolean(),
          /** Who else can, by name; null: nobody holds the right, or the person may do it. */
          who: z.string().nullable(),
          /** One press asks them (POST …/ask); null: there is no card for it. */
          ask: z.enum(ASKS).nullable(),
        }),
      ),
      /** It is an empty draft that an order or the portal made: it can be filled from a product like it. */
      waits: z.boolean(),
      /** What it was copied or filled from. */
      like: output({ id: id(), code: z.string(), name: z.string() }).nullable(),
      has: output({ sizes: z.number().int(), steps: z.number().int(), materials: z.number().int(), colours: z.number().int(), label: z.boolean() }),
    }),
  },
})

export const askContract = defineContract({
  params: input({ styleId: id() }),
  body: ask,
  response: { 201: output({ task: output({ id: id(), version: z.number().int() }), asked: z.string().nullable() }) },
})

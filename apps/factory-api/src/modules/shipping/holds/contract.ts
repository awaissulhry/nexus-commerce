import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { money } from '@nexus/factory-domain/money/marked'
import { CREDIT_FINDINGS } from '@nexus/factory-domain/sales/credit/credit'
import { HOLD_LIMITS, HOLD_REFUSALS, SHIPMENT_HOLD_REASONS } from '@nexus/factory-domain/shipping/holds/holds'
import { shipmentOrdersSchema, statusSchema } from '../views'

/**
 * Shipment holds (B-W2b-386; LOG-017, FIN-079; design warehouse.shipments selection row "Hold", the ready check "no hold").
 * No money, but what a customer over the credit limit has open, for who may see prices. A refusal is a 409 whose issue path names its code (`refusal/<CODE>`, factory-domain shipping/holds
 * HOLD_REFUSALS); a request that misses its words is a 400.
 */

const reason = z.enum(SHIPMENT_HOLD_REASONS)
const words = z.string().max(HOLD_LIMITS.words + 200)

const holdSchema = output({
  id: id(),
  reason,
  reasonWords: z.string(),
  words: z.string().nullable(),
  inForce: z.boolean(),
  /** Placed by the system (the balance before shipping, the account on hold, over the credit limit). */
  bySystem: z.boolean(),
  placedAt: instant(),
  /** The person's name (null: the system), shown inside this one shipment only. */
  placedBy: z.string().nullable(),
  releasedAt: instant().nullable(),
  releasedBySystem: z.boolean(),
  releasedBy: z.string().nullable(),
  releaseWords: z.string().nullable(),
  version: z.number().int(),
  /** The reader may release it (its kind's permission: a money hold or the system's needs shipping.holds.release). */
  mayRelease: z.boolean(),
  /**
   * In force, and the app's own for the customer's credit: it goes with a yes. Who asked, since when and with which word (for who may say yes), or who said no and why; whether the reader
   * may say it now, or could but asked for it or planned the goods alone (`own`); who may, by name. null: any other hold.
   */
  yes: output({
    why: z.enum(CREDIT_FINDINGS).nullable(),
    asked: output({ by: z.string().nullable(), at: instant(), note: z.string().nullable() }).nullable(),
    no: output({ en: z.string(), it: z.string() }).nullable(),
    may: z.boolean(),
    own: z.boolean(),
    /** The reader could say it, but nobody asked and nobody is known who planned the goods: somebody asks first. */
    askFirst: z.boolean(),
    /** So many pieces were added after a yes: they need a new one. */
    added: z.number().int().nullable(),
    /** The reader is the only one who may say it, and nobody says yes to their own ask. */
    alone: z.boolean(),
    /** The customer, when the reader may change what they may owe: a higher limit lets the goods go by itself. */
    raiseLimitOf: id().nullable(),
    /** The pieces this answer shows: the press sends it back (`CHANGED` when they are others by then). */
    seen: z.string(),
    people: z.array(z.string()),
    /** What is open and since when (minor units of `currency`): null for who may not see prices. */
    money: output({
      currency: z.string(),
      open: money.price(z.number().int()),
      limit: money.price(z.number().int().nullable()),
      overBy: money.price(z.number().int()),
      notPaid: money.price(z.number().int()),
      since: businessDate().nullable(),
      late: z.boolean(),
    }).nullable(),
  }).nullable(),
})

export const holdsSchema = output({
  shipmentId: id(),
  number: z.string(),
  status: statusSchema,
  /** A hold is in force: the ready check's "no hold" fails. */
  held: z.boolean(),
  reasons: z.array(reason),
  /** Those in force first, then the released ones (newest first). */
  holds: z.array(holdSchema),
  mayPlace: z.boolean(),
  reasonChoices: z.array(output({ reason, words: z.string(), wordsRequired: z.boolean(), releasedBy: z.string() })),
})

const shipmentParams = input({ shipmentId: id() })

export const getHoldsContract = defineContract({ params: shipmentParams, response: { 200: output({ holds: holdsSchema }) } })

export const placeHoldContract = defineContract({
  params: shipmentParams,
  body: input({ reason, words: words.nullish() }),
  response: { 201: output({ holdId: id(), holds: holdsSchema }) },
})

export const releaseHoldContract = defineContract({
  params: input({ shipmentId: id(), holdId: id() }),
  body: input({ words }),
  response: { 200: output({ holds: holdsSchema }) },
})

export const letGoContract = defineContract({
  params: input({ shipmentId: id(), holdId: id() }),
  /** `seen`: the pieces the page showed, as its read said them. */
  body: input({ note: words.nullish(), seen: z.string().max(200_000) }),
  /** `said`: whose yes lets them go now (somebody else's, pressed in the same moment); null: the credit lets them go by itself. */
  response: { 200: output({ holds: holdsSchema, said: output({ by: z.string().nullable(), mine: z.boolean() }).nullable() }) },
})

export const undoLetGoContract = defineContract({
  params: input({ shipmentId: id(), holdId: id() }),
  body: input({}).nullish(),
  /** `left`: so many parts that were split off under this yes are not here any more. */
  response: { 200: output({ holds: holdsSchema, left: z.number().int() }) },
})

export const placeHoldsContract = defineContract({
  body: input({ shipmentIds: z.array(id()).min(1).max(HOLD_LIMITS.bulk), reason, words: words.nullish() }),
  response: {
    201: output({
      placed: z.array(output({ shipmentId: id(), number: z.string(), holdId: id() })),
      /** Left as they were: already held for that reason, or no longer open. */
      skipped: z.array(output({ shipmentId: id(), number: z.string(), code: z.enum(HOLD_REFUSALS), message: z.string() })),
    }),
  },
})

export const listHoldsContract = defineContract({
  querystring: input({
    siteId: id().optional(),
    reason: reason.optional(),
    /** IN_FORCE (default): held shipments that have not left; RELEASED; ALL. */
    state: z.enum(['IN_FORCE', 'RELEASED', 'ALL']).optional(),
    /** Only the system's (true) or only the people's (false). */
    bySystem: z.enum(['true', 'false']).optional(),
    cursor: id().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  }),
  response: {
    200: output({
      holds: z.array(
        output({
          id: id(),
          reason,
          inForce: z.boolean(),
          bySystem: z.boolean(),
          placedAt: instant(),
          releasedAt: instant().nullable(),
          mayRelease: z.boolean(),
          shipment: output({
            id: id(),
            number: z.string(),
            status: statusSchema,
            siteId: id(),
            salesOrderId: id(),
            salesOrderNumber: z.string(),
            customerRef: z.string().nullable(),
            partyCode: z.string(),
            partyName: z.string(),
            /** B-OP-041 (N6): every order the shipment carries, the first (salesOrderId) first. */
            salesOrders: shipmentOrdersSchema,
          }),
        }),
      ),
      nextCursor: id().nullable(),
    }),
  },
})

import { z } from 'zod'
import { CREDIT_FINDINGS } from '@nexus/factory-domain/sales/credit/credit'
import { HOLD_REFUSALS, SHIPMENT_HOLD_REASONS } from '@nexus/factory-domain/shipping/holds/holds'
import { SHIPMENT_STATUSES } from '@nexus/factory-domain/shipping/shipments'
import type { ApiClient } from '../../../../lib/api/client'

/**
 * A shipment's holds (B-W2b-386; LOG-017, FIN-079; apps/factory-api modules/shipping/holds): those in force and released,
 * who may release each, the reasons a person may place; place one, release one with the words why, hold many from the
 * list's selection. The API's English `reasonWords` and `words` of a choice are not drawn: the screen says the codes.
 */

const reason = z.enum(SHIPMENT_HOLD_REASONS)

const creditYesSchema = z.object({
  why: z.enum(CREDIT_FINDINGS).nullable(),
  asked: z.object({ by: z.string().nullable(), at: z.string(), note: z.string().nullable() }).nullable(),
  no: z.object({ en: z.string(), it: z.string() }).nullable(),
  may: z.boolean(),
  own: z.boolean(),
  /** The reader could say it, but nobody asked and nobody is known who planned the goods. */
  askFirst: z.boolean(),
  /** So many pieces were added after a yes. */
  added: z.number().nullable(),
  /** The reader is the only one who may say it, and nobody says yes to their own ask. */
  alone: z.boolean(),
  /** The customer, when the reader may change their credit limit. */
  raiseLimitOf: z.string().nullable(),
  /** The pieces this answer shows: the press sends it back. */
  seen: z.string(),
  people: z.array(z.string()),
  /** What is open and since when, in minor units; null for who may not see prices, and a sum alone may be left out for them too. */
  money: z.object({ currency: z.string(), open: z.number().optional(), limit: z.number().nullable().optional(), overBy: z.number().optional(), notPaid: z.number().optional(), since: z.string().nullable(), late: z.boolean() }).nullable(),
})
/** Who asked for the yes to goods held for credit, or who said no; whether the reader may say it now, and who may. */
export type CreditYes = z.infer<typeof creditYesSchema>

const holdSchema = z.object({
  id: z.string(),
  reason,
  words: z.string().nullable(),
  inForce: z.boolean(),
  bySystem: z.boolean(),
  placedAt: z.string(),
  placedBy: z.string().nullable(),
  releasedAt: z.string().nullable(),
  releasedBySystem: z.boolean(),
  releasedBy: z.string().nullable(),
  releaseWords: z.string().nullable(),
  version: z.number(),
  mayRelease: z.boolean(),
  /** The app's own hold for the customer's credit, in force: it goes with a yes. */
  yes: creditYesSchema.nullable().default(null),
})
export type Hold = z.output<typeof holdSchema>

export const holdsSchema = z.object({
  shipmentId: z.string(),
  number: z.string(),
  status: z.enum(SHIPMENT_STATUSES),
  held: z.boolean(),
  reasons: z.array(reason),
  holds: z.array(holdSchema),
  mayPlace: z.boolean(),
  reasonChoices: z.array(z.object({ reason, wordsRequired: z.boolean(), releasedBy: z.string() })),
})
export type Holds = z.output<typeof holdsSchema>
export type HoldReason = Holds['reasons'][number]

const base = (shipmentId: string) => `/shipping/shipments/${encodeURIComponent(shipmentId)}/holds`

export const readHolds = (api: ApiClient, shipmentId: string): Promise<Holds> => api.get(base(shipmentId), { schema: z.object({ holds: holdsSchema }) }).then((answer) => answer.holds)

export function placeHold(api: ApiClient, shipmentId: string, body: { reason: HoldReason; words: string | null }, idempotencyKey: string): Promise<Holds> {
  return api.post(base(shipmentId), { body, schema: z.object({ holdId: z.string(), holds: holdsSchema }), idempotencyKey }).then((answer) => answer.holds)
}

export function releaseHold(api: ApiClient, shipmentId: string, holdId: string, wordsWhy: string, idempotencyKey: string): Promise<Holds> {
  return api.post(`${base(shipmentId)}/${encodeURIComponent(holdId)}/release`, { body: { words: wordsWhy }, schema: z.object({ holds: holdsSchema }), idempotencyKey }).then((answer) => answer.holds)
}

/** "Yes, let it go": the yes to the credit where the hold stands (a fresh code when the rule asks for one). */
const saidSchema = z.object({ holds: holdsSchema, said: z.object({ by: z.string().nullable(), mine: z.boolean() }).nullable() })
/** `said`: whose yes lets the goods go now (somebody else's, pressed in the same moment); null: the credit lets them go by itself. */
export type LetGo = z.output<typeof saidSchema>
export function letGo(api: ApiClient, shipmentId: string, holdId: string, seen: string, idempotencyKey: string): Promise<LetGo> {
  return api.post(`${base(shipmentId)}/${encodeURIComponent(holdId)}/let-go`, { body: { seen }, schema: saidSchema, idempotencyKey })
}
/** Undo of it, by who said it, while the goods are here. */
export function takeYesBack(api: ApiClient, shipmentId: string, holdId: string, idempotencyKey: string): Promise<{ readonly holds: Holds; /** Parts split off under this yes that are not here any more. */ readonly left: number }> {
  return api.post(`${base(shipmentId)}/${encodeURIComponent(holdId)}/let-go/undo`, { body: {}, schema: z.object({ holds: holdsSchema, left: z.number() }), idempotencyKey })
}

const placedSchema = z.object({
  placed: z.array(z.object({ shipmentId: z.string(), number: z.string(), holdId: z.string() })),
  skipped: z.array(z.object({ shipmentId: z.string(), number: z.string(), code: z.enum(HOLD_REFUSALS) })),
})
export type Placed = z.infer<typeof placedSchema>

/** The list's selection "Hold": ONE command for every shipment picked (those already held or gone are skipped, said why). */
export function placeHolds(api: ApiClient, body: { shipmentIds: string[]; reason: HoldReason; words: string | null }, idempotencyKey: string): Promise<Placed> {
  return api.post('/shipping/holds', { body, schema: placedSchema, idempotencyKey })
}

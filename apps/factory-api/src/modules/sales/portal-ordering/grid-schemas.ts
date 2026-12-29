import { saidAlways } from '@nexus/factory-domain/core/errors'
import { z } from 'zod'
import { id, input, output } from '@nexus/factory-domain/core/contracts'
import { LINE_STATES } from '@nexus/factory-domain/sales/change-requests/line-state'
import { LINE_SHIP_TO_MAX } from '@nexus/factory-domain/sales/portal-ordering/grid'

// s2-grid (session 2 PR 1): the lines grid's shapes as read, shared by the draft's contracts (./contract.ts) and the order's (office
// orders/contract.ts, portal portal-orders/contract.ts).

/** A line's own delivery address: a copy in the order's shipTo shape (quotes/send ShipToSnapshot); parts left out are empty. */
export const lineShipToView = output({
  name: z.string().optional(),
  line1: z.string(),
  line2: z.string().optional(),
  postalCode: z.string(),
  city: z.string(),
  province: z.string().optional(),
  country: z.string(),
  contactName: z.string().optional(),
  phone: z.string().optional(),
})
/** N22 (session 6): in place of a line's own address, for a reader the brand does not share addresses with (brand-privacy/mask.ts). */
export const hiddenAddressView = output({ hidden: z.literal(true) })
/** A line's own delivery address as read: the address, or the marker that it is hidden from this reader. */
export const lineShipToRead = z.union([lineShipToView, hiddenAddressView])

const addressPart = z.string().trim().min(1).max(LINE_SHIP_TO_MAX)
/** A line's own delivery address typed for this line only (never added to the address book). */
export const lineShipToInput = input({
  name: addressPart.nullish(),
  line1: addressPart,
  line2: addressPart.nullish(),
  postalCode: addressPart,
  city: addressPart,
  province: addressPart.nullish(),
  country: z.string().regex(/^[A-Z]{2}$/, saidAlways('A two-letter country code.', 'Il paese è un codice di due lettere.')),
  contactName: addressPart.nullish(),
  phone: addressPart.nullish(),
})
/** The lines grid's layout of one record: hidden columns, their order, labels of built-in AND own columns (`own:<column id>`). */
export const lineLayoutView = output({ hidden: z.array(z.string()).optional(), order: z.array(z.string()).optional(), labels: z.record(z.string(), z.string()).optional() })
export type LineLayoutView = z.infer<typeof lineLayoutView>
/** A stored layout as an answer carries it (the JSON column; checked when it was written: grid lineLayoutProblems). */
export const layoutView = (value: unknown): LineLayoutView | null => (value ?? null) as LineLayoutView | null

/** s2-lines-tabs: a line's state, on both doors (orders/contract.ts lineView.status, portal-orders/contract.ts line.status; read by orders/line-states.ts). */
export const lineStateOut = output({
  code: z.enum(LINE_STATES),
  words: output({ it: z.string(), en: z.string() }),
  /** The customer's change or cancel that gives the state (the Answer… and the counter-offer's own record); null: none. */
  request: output({ id: id(), kind: z.string(), status: z.string(), version: z.number().int() }).nullable(),
  /** REFUSED: the factory's words. */
  reason: z.string().nullable(),
  /** While it waits: the values asked, beside the line's own; null: nothing waits. */
  asked: output({
    /** The line (or the whole order) is asked to be taken out: with `sizes`, only those pieces. */
    cancel: z.boolean(),
    sizes: z.array(output({ size: z.string(), now: z.number().int(), asked: z.number().int() })),
    colourway: output({ id: id(), code: z.string(), name: z.string() }).nullable(),
    /** The note as it should read (empty: none any more); null: not asked. */
    note: output({ asked: z.string() }).nullable(),
    materialText: z.string().nullable(),
    /** Where it should go (`asked` null: as the order again); null: not asked. Session 6 masks it with the line's own address. */
    shipTo: output({ asked: lineShipToView.nullable(), addressId: id().nullable() }).nullable(),
  }).nullable(),
})

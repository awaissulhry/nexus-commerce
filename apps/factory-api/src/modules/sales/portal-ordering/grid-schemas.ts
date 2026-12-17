import { z } from 'zod'
import { output } from '@nexus/factory-domain/core/contracts'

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
/** The lines grid's layout of one record: hidden columns, their order, labels of built-in AND own columns (`own:<column id>`). */
export const lineLayoutView = output({ hidden: z.array(z.string()).optional(), order: z.array(z.string()).optional(), labels: z.record(z.string(), z.string()).optional() })
export type LineLayoutView = z.infer<typeof lineLayoutView>
/** A stored layout as an answer carries it (the JSON column; checked when it was written: grid lineLayoutProblems). */
export const layoutView = (value: unknown): LineLayoutView | null => (value ?? null) as LineLayoutView | null

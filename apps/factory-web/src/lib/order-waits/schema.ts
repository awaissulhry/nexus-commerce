import { z } from 'zod'

/**
 * N14 (owner round 2026-12-17, Session 3 PR 2; contract pr2-page-contract.md § 9.1, § 9.2) — what waits on an order, and for whom, as
 * both doors' reads carry it: the rows on an order's own read, their number on a list's row. The server sorts them (the late ones
 * first) and counts the rows it sends, so the button, the window, the list's chip and the tab's badge say ONE number.
 */
export const orderWaitSchema = z.object({
  /** One of the domain's kinds (sales/orders/waits.ts); one this page does not know keeps its words and counts. */
  kind: z.string(),
  label: z.object({ it: z.string(), en: z.string() }),
  since: z.string(),
  late: z.boolean().default(false),
  door: z.object({ to: z.string(), id: z.string() }),
})
export type OrderWait = z.infer<typeof orderWaitSchema>

export const orderWaitsSchema = z.object({ forYou: z.array(orderWaitSchema).default([]), onOther: z.array(orderWaitSchema).default([]) })
export type OrderWaits = z.infer<typeof orderWaitsSchema>

/** Spread into an order's (or a Draft / Sent order's) read; absent: an older answer, then no button. */
export const waitsField = { waits: orderWaitsSchema.optional().catch(undefined) }

/** Spread into a list row's read: the numbers alone. */
export const waitCountsField = { waitCounts: z.object({ forYou: z.number().default(0), onOther: z.number().default(0) }).optional().catch(undefined) }
export type OrderWaitCounts = { readonly forYou: number; readonly onOther: number }

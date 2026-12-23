import { z } from 'zod'

/** What stands behind a missing thing, as every page that says it is to buy reads it (the API's planning/readiness/cover). Quantities in the base unit. */
export const coverFields = {
  onHold: z.string(),
  comes: z.string(),
  comesOn: z.string().nullable(),
  /** How much of `comes` is past its day. */
  late: z.string(),
  /** On orders that did not go to the supplier yet. */
  written: z.string(),
  orders: z.array(z.object({ id: z.string(), number: z.string(), waitsYes: z.boolean() })),
  toBuy: z.string(),
}
const coverSchema = z.object(coverFields)
export type MissingCover = z.infer<typeof coverSchema>

/** One thing to say of it; a page says it in its own words (`behind.<say>`). */
export interface Behind {
  readonly say: 'waits' | 'comesOn' | 'late' | 'partLate' | 'written' | 'waitsYes'
  readonly quantity: string
  readonly day: string | null
  /** The orders' numbers. */
  readonly orders: string
}
const some = (quantity: string): boolean => Number(quantity) > 0
/** What is already done about it, in the order a person asks: is it here, does it come, did somebody write the order. */
export function behindOf(cover: MissingCover): Behind[] {
  const orders = cover.orders.map((order) => order.number).join(', ')
  const all = Number(cover.late) >= Number(cover.comes)
  return [
    ...(some(cover.onHold) ? [{ say: 'waits' as const, quantity: cover.onHold, day: null, orders }] : []),
    ...(some(cover.comes) ? [{ say: all ? ('late' as const) : ('comesOn' as const), quantity: cover.comes, day: cover.comesOn, orders }] : []),
    ...(some(cover.late) && !all ? [{ say: 'partLate' as const, quantity: cover.late, day: null, orders }] : []),
    ...(some(cover.written) ? [{ say: cover.orders.every((order) => order.waitsYes) ? ('waitsYes' as const) : ('written' as const), quantity: cover.written, day: null, orders }] : []),
  ]
}
/** The order to open when nothing is left to buy and somebody wrote it already; null: no such order. */
export const writtenOrderOf = (cover: MissingCover | null): MissingCover['orders'][number] | null => (cover && !some(cover.toBuy) && some(cover.written) ? (cover.orders.find((order) => !order.waitsYes) ?? cover.orders[0] ?? null) : null)

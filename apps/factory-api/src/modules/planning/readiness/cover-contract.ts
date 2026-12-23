import { z } from 'zod'
import { businessDate, id, output } from '@nexus/factory-domain/core/contracts'
import type { MissingCover } from '@nexus/factory-domain/planning/readiness/missing'

/** What stands behind a missing thing (./cover), as every page that says it is to buy gets it. Base unit; no price, no customer, no supplier. */
export const coverFields = {
  onHold: z.string(),
  comes: z.string(),
  /** The day all of `comes` is here. */
  comesOn: businessDate().nullable(),
  /** How much of `comes` is past its day. */
  late: z.string(),
  /** On orders that did not go to the supplier yet. */
  written: z.string(),
  orders: z.array(output({ id: id(), number: z.string(), waitsYes: z.boolean() })),
  toBuy: z.string(),
}
export const coverView = (cover: MissingCover) => ({ ...cover, orders: [...cover.orders] })

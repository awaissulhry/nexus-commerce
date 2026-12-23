import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { FACTS } from './facts'

/** A fact as its own route answers it: its answer, or that it is refused (its own status and code, never more). A fact that failed is left out: the page asks its route. */
const refused = output({ status: z.union([z.literal(403), z.literal(404), z.literal(409)]), code: z.string() })
const factView = <Schema extends z.ZodType>(view: Schema) => z.union([output({ value: view }), output({ refused })]).optional()

export const firstLookContract = defineContract({
  params: input({ orderId: id() }),
  response: {
    200: output({
      deliverTo: factView(FACTS.deliverTo.view),
      links: factView(FACTS.links.view),
      depth: factView(FACTS.depth.view),
      source: factView(FACTS.source.view),
      floorAsks: factView(FACTS.floorAsks.view),
      paymentNotices: factView(FACTS.paymentNotices.view),
      told: factView(FACTS.told.view),
      paperMail: factView(FACTS.paperMail.view),
      labelsOwed: factView(FACTS.labelsOwed.view),
    }),
  },
})

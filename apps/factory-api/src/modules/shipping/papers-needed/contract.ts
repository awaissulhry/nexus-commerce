import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { CUSTOMS_PAPERS_BY } from '@nexus/factory-domain/shipping/customs/makers'
import { DESTINATION_CLASSES } from '@nexus/factory-domain/shipping/customs/rules'
import { NEEDED_PAPERS, PAPER_MAKERS, PAPER_STATES } from '@nexus/factory-domain/shipping/papers-needed/rules'

/**
 * The papers a shipment needs, each with who makes it (factory-domain shipping/papers-needed), before the packing too.
 *
 *   GET  /shipping/shipments/:shipmentId/papers-needed   shipping.view
 *   POST /shipping/papers-needed/ask                     shipping.view over the shipment (or the order the window packs): "Ask Quality…",
 *                                                        one task for who may make it; asked again while it waits: the same task
 */

export const neededView = output({
  paper: z.enum(NEEDED_PAPERS),
  state: z.enum(PAPER_STATES),
  by: z.enum(PAPER_MAKERS),
  stops: z.boolean(),
  /** A paper of the EU's law that is missing for goods that go outside the EU: they may leave without it, with a reason. */
  passable: z.boolean(),
  mine: z.boolean(),
  product: output({ styleId: id(), code: z.string(), name: z.string(), revision: z.number().int().nullable() }).nullable(),
  number: z.string().nullable(),
  /** Somebody was asked for it and it is still open. */
  asked: output({ name: z.string().nullable(), at: instant() }).nullable(),
})

export const papersView = output({
  papers: z.array(neededView),
  /** How many of them stop it now. */
  stops: z.number().int(),
  /** `fromSaid` false: the site (`site`) does not say its country, the company's is taken. */
  customs: output({ from: z.string(), fromSaid: z.boolean(), /** The site says Italy, its company stands here. */ other: z.string().nullable(), /** The place has customs rules of its own: ask the agent. */ ownRules: z.boolean(), site: z.string().nullable(), to: z.string().nullable(), destination: z.enum(DESTINATION_CLASSES).nullable(), by: z.enum(CUSTOMS_PAPERS_BY) }),
})
export type PapersView = z.infer<typeof papersView>

export const papersNeededContract = defineContract({ params: input({ shipmentId: id() }), response: { 200: papersView } })

export const askContract = defineContract({
  body: input({
    paper: z.enum(['DECLARATION', 'LEAFLET', 'CUSTOMS_INVOICE', 'POSTAL_FORM', 'EXPORT_ENTRY']),
    /** The product, for a paper of the law. */
    styleId: id().optional(),
    shipmentId: id().optional(),
    /** The pieces of it that left our warehouse on their own, for their own customs papers. */
    partId: id().optional(),
    /** Before there is a shipment: the order the window packs. */
    salesOrderId: id().optional(),
  }).refine((body) => (body.shipmentId === undefined) !== (body.salesOrderId === undefined), 'Name the shipment, or the order that is packed.').refine((body) => body.partId === undefined || body.shipmentId !== undefined, 'Name the shipment of these pieces.'),
  response: { 200: output({ taskId: id(), name: z.string().nullable() }), 201: output({ taskId: id(), name: z.string().nullable() }) },
})

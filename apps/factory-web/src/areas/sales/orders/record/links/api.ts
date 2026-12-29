import { z } from 'zod'
import { COMPLIANCE_GATES } from '@nexus/factory-domain/compliance/requirements/rules'
import { PROPOSAL_STATES } from '@nexus/factory-domain/planning/promise-keep/repromise'
import type { ApiClient } from '../../../../../lib/api/client'

/**
 * B-TH-256 — what points at a sales order, as GET /sales/orders/:orderId/links answers it (B-TH-077, orders.view): its complaints and
 * its returns (each null when the reader holds no right to them: the section is not drawn), planning's re-promises still waiting for
 * sales (accept / decline with orders.manage, never by the planner who proposed it; `tell` also needs email.send), and the compliance
 * gates' refusals that still block its work orders and shipments (the event's id only with the compliance view right: words only
 * without). Wall W27: only the order's own customer's records come back.
 */

const enc = encodeURIComponent
const person = z.object({ id: z.string(), name: z.string() })

// F-OS-104 (B-OS-004, optional until the server's S1 lands): a complaint names the shipment it is about (null: the whole order); a
// return says how many of THIS order's pieces it takes back and the replacement order made from it (a return line names no shipment).
const ref = z.object({ id: z.string(), number: z.string() })
// owr-s2-39a (look round 7 W-14f; the server's record-links.ts, additive): each one's words and who logged it — the design's claim row
// (ship.js:169). Absent in an older answer: the row says the kind alone.
const complaint = z.object({ id: z.string(), number: z.string(), status: z.string(), receivedAt: z.string(), category: z.string().nullable(), severity: z.string().nullable(), answerDueOn: z.string().nullable(), shipment: ref.nullable().optional() /* F-OS-104 */, text: z.string().optional() /* owr-s2-39a */, by: person.nullable().optional() /* owr-s2-39a */ })
const returned = z.object({ id: z.string(), number: z.string(), status: z.string(), requestedAt: z.string(), closedAt: z.string().nullable(), outcomeWanted: z.string().nullable(), pieces: z.number().optional() /* F-OS-104 */, replacementOrder: ref.nullable().optional() /* F-OS-104 */, text: z.string().nullable().optional() /* owr-s2-39a */, by: person.nullable().optional() /* owr-s2-39a */ })
const rePromise = z.object({
  id: z.string(),
  state: z.enum(PROPOSAL_STATES),
  line: z.object({ id: z.string(), seq: z.number(), styleCode: z.string().nullable() }),
  sizes: z.array(z.object({ size: z.string().nullable(), from: z.string().nullable(), to: z.string() })),
  reasonCode: z.string(),
  /** The planner's note (office only). */
  reason: z.string().nullable(),
  words: z.string(),
  proposedAt: z.string(),
  proposedBy: person.nullable(),
  may: z.object({ accept: z.boolean(), decline: z.boolean(), tell: z.boolean() }),
})
const gate = z.object({
  eventId: z.string().nullable(),
  gate: z.enum(COMPLIANCE_GATES),
  place: z.string(),
  at: z.string(),
  subject: z.object({ type: z.enum(['WorkOrder', 'Shipment']), id: z.string(), number: z.string().nullable() }),
  styleCode: z.string().nullable(),
  reason: z.string(),
  /** The same sentence for both readers. */
  said: z.object({ en: z.string(), it: z.string() }),
})

export const linksSchema = z.object({
  order: z.object({ id: z.string(), number: z.string() }),
  complaints: z.array(complaint).nullable(),
  returns: z.array(returned).nullable(),
  rePromises: z.array(rePromise),
  gates: z.array(gate),
  asOf: z.string(),
  // F-OS-104 (B-OS-004, optional): a list cut at its limit says so ("Showing the latest 50"); absent: not said.
  truncated: z.object({ complaints: z.boolean().optional(), returns: z.boolean().optional() }).optional(),
})
export type OrderLinks = z.infer<typeof linksSchema>
export type OrderComplaint = z.infer<typeof complaint>
export type OrderReturn = z.infer<typeof returned>
export type OrderRePromise = z.infer<typeof rePromise>
export type OrderGate = z.infer<typeof gate>

/** GET /sales/orders/:orderId/links. */
export const getOrderLinks = (api: ApiClient, orderId: string, signal?: AbortSignal): Promise<OrderLinks> => api.get(`/sales/orders/${enc(orderId)}/links`, { schema: linksSchema, signal })

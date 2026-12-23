import { z } from 'zod'
import { ORDER_LIFE } from '@nexus/factory-domain/sales/order-life'
import { newIdempotencyKey, type ApiClient } from '../../../../../lib/api/client'
import type { LegFacts } from './model'

/**
 * owb-of5 — the order band's reads and its one command, each with this web's own zod (a field the server adds later is ignored):
 *  - S3's warehouse legs of an order (`GET /shipping/warehouse-legs?salesOrderId=`, owb-ss1 Shape, shipping.view): the band's
 *    "It arrived" / "Send on" at our warehouse. A reader without shipping.view, or a server before ss1: no leg (no act drawn).
 *  - S2's band of a Draft or Sent order (`GET /sales/orders/requests/:requestId/band`, owb-of1 Shape, FIXED).
 *  - S2's Restrict on the floor (`POST /sales/orders/:id/restrict { version, restricted }`, owb-of1 step 4, orders.manage).
 */

const legSchema = z.object({
  shipmentId: z.string(),
  version: z.number(),
  warehouse: z.object({ siteId: z.string(), name: z.string(), city: z.string().nullable() }).optional(),
  state: z.enum(['ON_THE_WAY', 'AT_OUR_WAREHOUSE', 'SENT_ON']),
  may: z.object({ arrived: z.boolean(), sendOn: z.boolean(), label: z.boolean().optional() }),
  // owr-s2-f3 (row 11; P rec.js:511): the customer's shipping label once it came (S3's leg read); absent: an older read (no row then).
  label: z.object({ sentAt: z.string() }).passthrough().nullable().optional().catch(undefined),
})
const legsSchema = z.object({ legs: z.array(legSchema) })

/** The order's warehouse legs as the band reads them. */
export async function readWarehouseLegs(api: ApiClient, orderId: string, signal?: AbortSignal): Promise<LegFacts[]> {
  const answer = await api.get('/shipping/warehouse-legs', { query: { salesOrderId: orderId }, schema: legsSchema, signal })
  return answer.legs.map((leg) => ({ shipmentId: leg.shipmentId, state: leg.state, may: { arrived: leg.may.arrived, sendOn: leg.may.sendOn }, ...(leg.label !== undefined ? { label: leg.label !== null } : {}) /* owr-s2-f3 (row 11) */, ...(leg.warehouse ? { place: leg.warehouse.name } : {}) /* owr-buildc-f5 (row 15) */ }))
}

const pictureSchema = z.object({ fileId: z.string(), contentType: z.string(), small: z.boolean() })

export const requestBandSchema = z.object({
  id: z.string(),
  version: z.number(),
  number: z.string().nullable(),
  subject: z.string().nullable(),
  party: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  life: z.enum(ORDER_LIFE),
  picture: pictureSchema.nullable(),
  open: z.object({
    count: z.number(),
    confirmHeld: z.boolean(),
    lines: z.array(z.object({ lineId: z.string(), seq: z.number(), what: z.enum(['PRODUCT', 'MATERIAL', 'SIZES', 'PIECES']) })),
  }),
  may: z.object({ confirm: z.boolean(), picture: z.boolean() }),
  // owr-s2-4 step 5 (O14; server owr-s2-1 sheet-contract.ts): the people on the Draft / Sent order — its followers, office people and the
  // customer's own, by name (letters only); absent in an older answer: no faces.
  people: z.array(z.object({ id: z.string(), name: z.string(), customer: z.boolean() })).optional(),
  // owr-s2-fl2 (full list row 7): the customer's Factory designer (or backup) follows it (the sheet's "With the designer"); absent: an older read.
  withDesigner: z.boolean().optional(),
  /** A person of the office started it: a draft waits for us, not for the customer. */
  ours: z.boolean().optional(),
  // owr-s2-f1 (finish row 1; prototype rec.js:81): the band's "Customer on hold"; absent: an older read, no tag.
  customerOnHold: z.boolean().optional(),
  // owr-s1-r5-3 (no-stops row 5): what "Send the design for approval" sends — the request's own chosen picture and its customer's language;
  // null: no picture chosen yet; absent: an older read (no send then).
  send: z.object({ pictureFileId: z.string(), language: z.enum(['it', 'en']) }).nullable().optional().catch(undefined),
})
export type RequestBand = z.infer<typeof requestBandSchema>

/** The band of a Draft or Sent order (the request's own number, subject, picture, life, open details and what this reader may do). */
export const readRequestBand = (api: ApiClient, requestId: string, signal?: AbortSignal): Promise<RequestBand> =>
  api.get(`/sales/orders/requests/${encodeURIComponent(requestId)}/band`, { schema: requestBandSchema, signal })

/** Restrict on the floor (only the named workers) or Open it to the department again; the page reads the order again after it. */
export const restrictOrder = (api: ApiClient, orderId: string, body: { version: number; restricted: boolean }, idempotencyKey: string = newIdempotencyKey()): Promise<unknown> =>
  api.post(`/sales/orders/${encodeURIComponent(orderId)}/restrict`, { body, idempotencyKey })

/**
 * owr-s2-f1 (finish row 3; prototype rec.js:104 + core.js:746 designHelp): "Give the graphics to the designer" — ONE press: the order (or
 * the Draft / Sent order) goes to its customer's Factory designer (POST /sales/orders/designer without a person; 409 in words when the
 * customer has none). The page reads the order again after it.
 */
export const giveToCustomersDesigner = (api: ApiClient, record: { readonly kind: 'ORDER' | 'REQUEST'; readonly id: string }, idempotencyKey: string = newIdempotencyKey()): Promise<unknown> =>
  api.post('/sales/orders/designer', { body: record.kind === 'ORDER' ? { orderIds: [record.id] } : { requestIds: [record.id] }, idempotencyKey })

// ---- owb-of6 step 3: the customer's "I paid" notices (owb-of1 step 4 Shape, FIXED) --------------------------------------------------

export const paymentNoticeSchema = z.object({
  id: z.string(),
  version: z.number(),
  step: z.object({ id: z.string(), words: z.string() }).nullable(),
  paidOn: z.string(),
  method: z.string().nullable(),
  note: z.string().nullable(),
  fileId: z.string().nullable(),
  /** Only with the price grain (never for sales or the designer). */
  amount: z.number().optional(),
  currency: z.string(),
  state: z.enum(['OPEN', 'RECORDED', 'DISMISSED', 'TAKEN_BACK']),
  /** The invoice it pays; null: the order, or its `step`. Absent from an older answer. */
  invoice: z.object({ id: z.string(), number: z.string() }).nullable().optional(),
  at: z.string(),
})
export type PaymentNotice = z.infer<typeof paymentNoticeSchema>
const noticesSchema = z.object({ notices: z.array(paymentNoticeSchema) })

/** The order's "I paid" notices (orders.view; the amount only with the price grain). */
export const readPaymentNotices = (api: ApiClient, orderId: string, signal?: AbortSignal): Promise<PaymentNotice[]> =>
  api.get(`/sales/orders/${encodeURIComponent(orderId)}/payment-notices`, { schema: noticesSchema, signal }).then((answer) => answer.notices)

/** Recorded (seen: the person then records the payment with Record a payment…) or Dismissed (payments.record). */
export const answerPaymentNotice = (api: ApiClient, orderId: string, noticeId: string, body: { version: number; state: 'RECORDED' | 'DISMISSED'; /** owr-s3-asks (N14 item 5): the words the customer reads with the answer. */ words?: string }, idempotencyKey: string = newIdempotencyKey()): Promise<unknown> =>
  api.post(`/sales/orders/${encodeURIComponent(orderId)}/payment-notices/${encodeURIComponent(noticeId)}/answer`, { body, idempotencyKey })

// ---- owb-of6 step 4: Download all (owb-of1 step 5; L5: one zip of what the reader may open) ----------------------------------------

/**
 * The zip's bytes and how many files were left out (`x-left-out`: priced without the grain, locked body data) or could not be read from
 * the store (`x-missing`, gh-s1-money-tab C7: before, the zip silently held fewer files).
 */
export async function downloadOrderZip(api: ApiClient, orderId: string): Promise<{ bytes: Uint8Array; leftOut: number; missing: number }> {
  let leftOut = 0
  let missing = 0
  const countOf = (raw: string | null) => {
    const value = Number(raw ?? '0')
    return Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0
  }
  const bytes = await api.bytes(`/sales/orders/${encodeURIComponent(orderId)}/files/zip`, {
    method: 'POST',
    body: {},
    idempotencyKey: newIdempotencyKey(),
    onHeaders: (headers) => {
      leftOut = countOf(headers.get('x-left-out'))
      missing = countOf(headers.get('x-missing'))
    },
  })
  return { bytes, leftOut, missing }
}

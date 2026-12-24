import { z } from 'zod'
import { browserAddress } from '../../../lib/api/browser-address'
import { ORDER_LIFE } from '@nexus/factory-domain/sales/order-life' // owr-s1-f12a: a card's state
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'

/**
 * owb-of7 step 1 — the Design desk's reads and its two floor acts, with this web's own zod (a field the server adds later is ignored):
 *  - `GET /design-desk` (owb-of2 step 4, Shape FIXED): Asked · Waits for approval · Scan codes (`codes: null` until S3's placements) ·
 *    From the floor — each list only orders the reader may see (the designer: the orders he is on); no price, ever.
 *  - the floor's asks to the designer: "I take it" = today's `POST /production/calls/:callId/on-the-way` (S5's takeAsk) · "Done — tell
 *    the worker" = today's `POST /production/calls/:callId/solve` with `resolutionCode: 'ANSWERED'` and the words the worker reads
 *    (S5's answerAsk, owb-fl3 notes; production.calls.answer). Never a call written another way.
 *  - owr-s2-5 (O4; prototype office.js:79): "It is clear now" on a "Design not clear" ask = the same answer with no words (`answerAsk`
 *    with ''): the ask is solved, the worker sees it done.
 */

const pictureSchema = z.object({ fileId: z.string(), contentType: z.string(), small: z.boolean() })
/** The reader's own design that waits for the office's look ("Take it back"); null or absent: none does. */
const waitsSchema = z.object({ passId: z.string(), version: z.number(), since: z.string().optional().catch(undefined) }).nullable().optional().catch(undefined)
/** What a card carries to work from: the customer's newest word the office passed on, and the files (the first ones; how many in all). */
const workParts = {
  passed: z.object({ by: z.string().nullable(), at: z.string(), words: z.string() }).nullable().optional().catch(undefined),
  sentBack: z.object({ by: z.string().nullable(), at: z.string(), words: z.string().nullable() }).nullable().optional().catch(undefined),
  files: z.array(z.object({ id: z.string(), name: z.string(), contentType: z.string(), sizeBytes: z.number() })).optional().catch(undefined),
  fileCount: z.number().int().optional().catch(undefined),
}

export const deskSchema = z.object({
  asked: z.array(
    z.object({
      kind: z.enum(['ORDER', 'REQUEST']),
      id: z.string(),
      number: z.string().nullable(),
      subject: z.string().nullable(),
      party: z.object({ code: z.string(), name: z.string() }),
      why: z.enum(['HELP_ASKED', 'GIVEN', 'ON_IT', 'CONFIRMED']).catch('ON_IT'),
      since: z.string(),
      picture: pictureSchema.nullable(),
      // owr-s1-f12a (P office.js:81): the card's "N pieces · state"; absent: an older answer (the card says what it said before).
      pieces: z.number().int().optional().catch(undefined),
      life: z.enum(ORDER_LIFE).optional().catch(undefined),
      // owr-s1-f12b: an order's "Send the design for approval" at once (its picture, its language); null: no picture yet; absent: older.
      send: z.object({ pictureFileId: z.string(), language: z.enum(['it', 'en']) }).nullable().optional().catch(undefined),
      // The designer's wall: the press gives the design to the office, which sends it to the customer; absent: older.
      toOffice: z.boolean().optional().catch(undefined),
      waits: waitsSchema,
      companyId: z.string().optional().catch(undefined),
      language: z.enum(['it', 'en']).optional().catch(undefined),
      // Who gave them the work; when the customer said yes to its newest design.
      givenBy: z.string().nullable().optional().catch(undefined),
      approvedAt: z.string().nullable().optional().catch(undefined),
      ...workParts,
    }),
  ),
  // owr-s1-r5-3: `record` REQUEST — a Draft / Sent order's own design request (`orderId` is the request's id); absent: an older answer (ORDER).
  approvals: z.array(z.object({ record: z.enum(['ORDER', 'REQUEST']).optional().catch(undefined), approvalId: z.string(), orderId: z.string(), number: z.string(), subject: z.string().nullable(), kind: z.enum(['PROOF', 'ARTWORK']), sentAt: z.string(), state: z.string(), changed: z.boolean().optional().catch(undefined),
    // owr-s1-f12a (P office.js:81): "customer · N pieces · state" on its card too; absent: an older answer.
    party: z.object({ code: z.string(), name: z.string() }).optional().catch(undefined), pieces: z.number().int().optional().catch(undefined), life: z.enum(ORDER_LIFE).optional().catch(undefined),
    send: z.object({ pictureFileId: z.string(), language: z.enum(['it', 'en']) }).nullable().optional().catch(undefined) /* owr-s1-f12b */, toOffice: z.boolean().optional().catch(undefined), change: z.string().nullable().optional().catch(undefined), waits: waitsSchema, companyId: z.string().optional().catch(undefined), language: z.enum(['it', 'en']).optional().catch(undefined), answeredAt: z.string().nullable().optional().catch(undefined), ...workParts })),
  // The designs the customers approved this week, each with its scan codes; absent: an older answer.
  done: z.array(z.object({ record: z.enum(['ORDER', 'REQUEST']), approvalId: z.string(), orderId: z.string(), number: z.string(), subject: z.string().nullable(), party: z.object({ code: z.string(), name: z.string() }), at: z.string(), code: z.object({ placed: z.number(), pages: z.number() }).nullable(), notOnPaper: z.boolean().optional().catch(undefined), /** Its products have pages of the approved drawing, and it is not printed: they can be chosen again. */ pages: z.boolean().optional().catch(undefined) })).optional().catch(undefined),
  codes: z.array(z.object({ orderId: z.string(), number: z.string(), subject: z.string().nullable(), placed: z.number(), pages: z.number() })).nullable(),
  // owr-s2-5 (O4, O6): each floor ask's order id (its Chat, its Mockup, its picture) and its basket's number ("B-0405"); absent: an older answer.
  floor: z.array(
    z.object({
      callId: z.string(),
      orderId: z.string().nullable().optional().default(null),
      // Where a file for the worker goes: the order's company, its work order and the basket that asks.
      companyId: z.string().nullable().optional().catch(undefined),
      workOrderId: z.string().nullable().optional().catch(undefined),
      basketId: z.string().nullable().optional().catch(undefined),
      orderNumber: z.string().nullable(),
      basketCode: z.string().nullable().optional().default(null),
      what: z.string(),
      since: z.string(),
      // owr-s5-f1 (FLOOR finish audit rows 1-2; P fplus.js:50 ASK_STATE.cust): WITH_CUSTOMER once the office passed it to the customer.
      state: z.enum(['ASKED', 'TAKEN', 'WITH_CUSTOMER']),
      /** What the basket is ("Race suit"), and its picture: the design of its OWN line, never the order's one picture; null or absent: none. */
      label: z.string().nullable().optional().default(null),
      picture: z.object({ fileId: z.string(), src: z.string().transform(browserAddress), expiresAt: z.string(), contentType: z.string() }).nullable().optional().default(null),
      // owr-s5-f1 (P office.js:86 `STG(b.stage).short`): the department the basket stands at now; absent: an older answer.
      department: z.object({ number: z.number(), shortName: z.string(), tone: z.string(), nameI18n: z.record(z.string(), z.string()) }).nullable().optional().default(null),
      // owr-s5-f1 (P fplus.js:180 askCustBtns): the order page's doors — Ask the customer · Give the answer to the floor…; absent: none.
      may: z.object({ askCustomer: z.boolean(), giveAnswer: z.boolean() }).optional().default({ askCustomer: false, giveAnswer: false }),
    }),
  ),
})
export type DeskRead = z.infer<typeof deskSchema>

export const readDesk = (api: ApiClient, signal?: AbortSignal): Promise<DeskRead> => api.get('/design-desk', { schema: deskSchema, signal })

/** "I take it": the ask is on its way (the worker sees that the designer took it). */
export const takeAsk = (api: ApiClient, callId: string, idempotencyKey: string = newIdempotencyKey()): Promise<unknown> =>
  api.post(`/production/calls/${encodeURIComponent(callId)}/on-the-way`, { body: {}, idempotencyKey })

/** "Done — tell the worker": the ask is answered; the words are what the worker reads ("An answer for you"). */
export const answerAsk = (api: ApiClient, callId: string, words: string, idempotencyKey: string = newIdempotencyKey()): Promise<unknown> =>
  api.post(`/production/calls/${encodeURIComponent(callId)}/solve`, { body: { resolutionCode: 'ANSWERED', ...(words.trim() ? { resolutionNote: words.trim() } : {}) }, idempotencyKey })

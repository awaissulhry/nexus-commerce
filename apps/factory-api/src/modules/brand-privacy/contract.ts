import { z } from 'zod'
import { DESIGNER_SHARE_RECORDS, DESIGNER_SHARE_WHATS } from '@nexus/factory-domain/brand-privacy/rules'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'

/**
 * What the designers see — the routes' shapes (N22). One answer for the three: what is open now, what is open on the order asked for, and
 * the history (the brand's own people by name). No price, no address, no customer in it: only which of the three things, and on which of
 * the brand's own orders ("Your order 13").
 */

const what = z.enum(DESIGNER_SHARE_WHATS)
const recordType = z.enum(DESIGNER_SHARE_RECORDS)

const order = output({ recordType, recordId: id(), /** "Your order 13" (null: a Draft or Sent order has none yet). */ yourNumber: z.number().int().nullable(), subject: z.string().nullable(), customerRef: z.string().nullable() })

const share = output({
  id: id(),
  version: z.number().int(),
  what,
  /** Null: always, on every order. */
  order: order.nullable(),
  sharedAt: instant(),
  sharedByName: z.string().nullable(),
  /** Null while it is open. */
  endedAt: instant().nullable(),
  endedByName: z.string().nullable(),
})

export const designerSharesAnswer = output({
  /** The person may share and stop (the brand's Admin, never an office preview). */
  mayManage: z.boolean(),
  /** Open on every order. */
  always: z.array(share),
  /** Open on the order asked for (none asked: empty). */
  onOrder: z.array(share),
  /** Newest first, open and stopped: of the order asked for and the "always" ones; none asked: every one. */
  history: z.array(share),
})

/** An order (with the request it came from) or an order request: both or neither. */
const record = { recordType: recordType.optional(), recordId: id().optional() }
const bothOrNeither = (value: { readonly recordType?: string | undefined; readonly recordId?: string | undefined }) => (value.recordType === undefined) === (value.recordId === undefined)
const PAIR = 'Send recordType and recordId together, or neither.'

export const listContract = defineContract({ querystring: input(record).refine(bothOrNeither, PAIR), response: { 200: designerSharesAnswer } })
export const shareContract = defineContract({ body: input({ what, ...record }).refine(bothOrNeither, PAIR), response: { 201: designerSharesAnswer } })
export const endContract = defineContract({ params: input({ id: id() }), body: input({ version: z.number().int().min(1) }), response: { 200: designerSharesAnswer } })

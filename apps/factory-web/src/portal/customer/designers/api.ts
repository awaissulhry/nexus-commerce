import { z } from 'zod'
import { DESIGNER_SHARE_RECORDS, DESIGNER_SHARE_WHATS, type DesignerShareRecord, type DesignerShareWhat } from '@nexus/factory-domain/brand-privacy/rules'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'

/**
 * N22 (owner round 2026-12-17, session 6) — what the designers see: the brand's shares (the API's modules/brand-privacy). One answer for
 * the three calls: what is open on every order, what is open on the order asked for, and the history. The calls name the order or leave
 * it out ("always"); only the brand's Admin may share and stop (`mayManage`). zod keeps only what is named here; a row of a kind this web
 * does not know is left out, never an error.
 */

const shareSchema = z.object({
  id: z.string(),
  version: z.number().int(),
  what: z.enum(DESIGNER_SHARE_WHATS),
  /** Null: on every order ("always"). */
  order: z
    .object({
      recordType: z.enum(DESIGNER_SHARE_RECORDS),
      recordId: z.string(),
      yourNumber: z.number().int().nullable().catch(null),
      subject: z.string().nullable().catch(null),
      customerRef: z.string().nullable().catch(null),
    })
    .nullable(),
  sharedAt: z.string(),
  sharedByName: z.string().nullable().catch(null),
  /** Null while it is open. */
  endedAt: z.string().nullable(),
  endedByName: z.string().nullable().catch(null),
})
export type DesignerShare = z.infer<typeof shareSchema>

/** The rows this web can read; one it cannot (a later kind) is left out. */
const sharesSchema = z.array(z.unknown()).transform((rows): DesignerShare[] =>
  rows.flatMap((row) => {
    const read = shareSchema.safeParse(row)
    return read.success ? [read.data] : []
  }),
)

export const designerSharesSchema = z.object({ mayManage: z.boolean(), always: sharesSchema, onOrder: sharesSchema, history: sharesSchema })
export type DesignerShares = z.infer<typeof designerSharesSchema>

/** The order a share is for: a confirmed order, or a Draft / Sent one. */
export interface SharedOrderRef {
  readonly recordType: DesignerShareRecord
  readonly recordId: string
}

const PATH = '/portal/designer-shares'

/** GET /portal/designer-shares[?recordType=&recordId=] — the shares of one order with the "always" ones; no order: the brand's. */
export const fetchDesignerShares = (api: ApiClient, order: SharedOrderRef | null, signal?: AbortSignal): Promise<DesignerShares> =>
  api.get(PATH, { ...(order ? { query: { recordType: order.recordType, recordId: order.recordId } } : {}), schema: designerSharesSchema, signal })

/** POST /portal/designer-shares — one of the three things, on one order or (no order) always. */
export const shareWithDesigners = (api: ApiClient, what: DesignerShareWhat, order: SharedOrderRef | null): Promise<DesignerShares> =>
  api.post(PATH, { body: { what, ...(order ? { recordType: order.recordType, recordId: order.recordId } : {}) }, schema: designerSharesSchema, idempotencyKey: newIdempotencyKey() })

/** POST /portal/designer-shares/:id/end — stops one share (its version: an ended or older one is refused with 409). */
export const stopSharing = (api: ApiClient, share: Pick<DesignerShare, 'id' | 'version'>): Promise<DesignerShares> =>
  api.post(`${PATH}/${encodeURIComponent(share.id)}/end`, { body: { version: share.version }, schema: designerSharesSchema, idempotencyKey: newIdempotencyKey() })

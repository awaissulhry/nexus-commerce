import { z } from 'zod'
import { LABEL_WAITS } from '@nexus/factory-domain/quality/release/basket'
import type { ApiClient } from '../../lib/api/client'

/**
 * Labels still to print (API modules/production/serials/owed): the garments that were released before their label was on them, or whose label
 * the printer did not print. Of one order, work order, shipment or basket; of nothing named: the company's.
 */
const lineSchema = z.object({
  workOrder: z.object({ id: z.string(), number: z.string() }),
  style: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  workOrderSizeId: z.string(),
  colourway: z.object({ code: z.string(), name: z.string() }),
  size: z.string(),
  tracking: z.string(),
  owed: z.number(),
  left: z.number(),
  /** Without a label, here or gone: "from elsewhere" is said of these at most. */
  unlabelled: z.number(),
  printerFailed: z.boolean(),
  elsewhere: z.array(z.object({ id: z.string(), quantity: z.number(), reason: z.string(), at: z.string() })),
  /** Went without their label, have it now, and nobody looked at it yet; and what was said of it today, press by press. */
  toLook: z.number(),
  /** Garments with a number of their own: which ones are to be looked at. */
  looks: z.array(z.object({ id: z.string(), serial: z.string() })),
  /** `by`: for the office, where the site names its people; `mine`: this reader said it. */
  looked: z.array(z.object({ at: z.string(), quantity: z.number(), by: z.string().nullable(), mine: z.boolean() })),
  may: z.object({ print: z.boolean(), elsewhere: z.boolean(), look: z.boolean() }),
})
export type OwedLine = z.infer<typeof lineSchema>
export const labelsOwedSchema = z.object({ total: z.number(), /** Still to be looked at: where goods leave, nothing is done before both are 0. */ toLook: z.number(), lines: z.array(lineSchema) })
export type LabelsOwedRead = z.infer<typeof labelsOwedSchema>

export interface OwedSubject {
  readonly orderId?: string
  readonly workOrderId?: string
  readonly shipmentId?: string
  readonly bundleId?: string
  readonly companyId?: string
}

export const readLabelsOwed = (api: ApiClient, on: OwedSubject, signal?: AbortSignal): Promise<LabelsOwedRead> => api.get('/production/serials/owed', { query: { ...on }, schema: labelsOwedSchema, signal })

const waitSchema = z.object({
  workOrderSizeId: z.string(),
  label: z.enum(LABEL_WAITS),
  labelWhy: z.object({ size: z.string().nullable(), scaleId: z.string().nullable(), profileId: z.string().nullable().optional(), parts: z.array(z.string()).optional(), materials: z.array(z.object({ id: z.string(), code: z.string(), name: z.string(), lacks: z.enum(['FIBRES', 'WEIGHT', 'SUBSTITUTE']), by: z.string().optional() })).optional(), printer: z.object({ id: z.string() }).nullable() }).nullable(),
})
export type OwedWait = z.infer<typeof waitSchema>
export const owedPrintedSchema = z.object({ printed: z.number(), problem: z.boolean(), /** The label has no room for all its languages: a taller one is to be made. */ saysOnce: z.boolean().optional(), waits: z.array(waitSchema), /** Made as a PDF: the page prints them itself (lib/garment-labels-pdf). */ pdf: z.array(z.string()).optional() })
export type OwedPrinted = z.infer<typeof owedPrintedSchema>

/** The labels of one size, or of the whole work order. */
export const printLabelsOwed = (api: ApiClient, body: { readonly workOrderId: string; readonly workOrderSizeId?: string; readonly shipmentId?: string }, idempotencyKey: string): Promise<OwedPrinted> => api.request('POST', '/production/serials/owed/print', { body, schema: owedPrintedSchema, idempotencyKey })

export const sayFromElsewhere = (api: ApiClient, body: { readonly workOrderSizeId: string; readonly bundleId?: string; readonly shipmentId?: string; readonly quantity: number; readonly reason: string }, idempotencyKey: string): Promise<{ id: string; quantity: number }> =>
  api.request('POST', '/production/serials/owed/elsewhere', { body, schema: z.object({ id: z.string(), quantity: z.number() }), idempotencyKey })

/** "Not good": the label is printed again, with the reason, and is looked at when it is there. */
export interface NotGoodBody {
  readonly workOrderSizeId: string
  readonly bundleId?: string
  readonly shipmentId?: string
  readonly quantity: number
  readonly serialIds?: readonly string[]
  readonly reason: string
}
export const printNotGood = (api: ApiClient, body: NotGoodBody, idempotencyKey: string): Promise<OwedPrinted> => api.request('POST', '/production/serials/owed/not-good', { body, schema: owedPrintedSchema, idempotencyKey })

/** "The label is on and good", for the garments on the card that went without it. */
export const lookedSchema = z.object({ quantity: z.number(), at: z.string() })
export interface LookedBody {
  readonly workOrderSizeId: string
  readonly bundleId?: string
  readonly shipmentId?: string
  /** As it stands on the card: the server refuses when it is another one by now. */
  readonly quantity: number
}
export const sayLookedAt = (api: ApiClient, body: LookedBody, idempotencyKey: string): Promise<{ quantity: number; at: string }> => api.request('POST', '/production/serials/owed/looked', { body, schema: lookedSchema, idempotencyKey })
export const takeBackLookedAt = (api: ApiClient, body: { readonly workOrderSizeId: string; readonly at: string }, idempotencyKey: string): Promise<{ quantity: number }> =>
  api.request('POST', '/production/serials/owed/looked/undo', { body, schema: z.object({ quantity: z.number() }), idempotencyKey })

export const takeBackElsewhere = (api: ApiClient, noteId: string, idempotencyKey: string): Promise<{ quantity: number }> => api.request('POST', `/production/serials/owed/elsewhere/${encodeURIComponent(noteId)}/undo`, { schema: z.object({ quantity: z.number() }), idempotencyKey })

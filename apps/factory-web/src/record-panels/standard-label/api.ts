import { z } from 'zod'
import type { ApiClient } from '../../lib/api/client'

/**
 * "Make the standard label" (compliance.labels.manage). `GET /compliance/labels/standard`: before the press, what it makes and everything its
 * print will ask. `POST` the same address: one product's garment label from its own facts, and those of the order's other products that have
 * none; a label a product has is kept. The answer says again what is still open.
 */
const languageForSchema = z.object({ language: z.string(), country: z.string().nullable() })
const askSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('MEASURES'), scaleId: z.string(), sizes: z.array(z.string()), usual: z.boolean() }),
  z.object({ kind: z.literal('MEASURES_TO_CHECK'), scaleId: z.string(), sizes: z.array(z.string()) }),
  z.object({ kind: z.literal('PAPER'), paper: z.enum(['DECLARATION_OF_CONFORMITY', 'USER_INFORMATION']), languages: z.array(z.string()) }),
  z.object({ kind: z.literal('FIBRES'), parts: z.array(z.string()), materials: z.array(z.object({ id: z.string(), code: z.string(), name: z.string(), lacks: z.enum(['FIBRES', 'WEIGHT', 'SUBSTITUTE']), by: z.string().optional() })) }),
  z.object({ kind: z.literal('CERTIFICATE') }),
  z.object({ kind: z.literal('NO_PRINTER'), siteId: z.string(), site: z.string() }),
  z.object({ kind: z.literal('PRINTER_TOO_SMALL'), siteId: z.string(), site: z.string(), printer: z.object({ id: z.string(), code: z.string(), widthMm: z.number(), heightMm: z.number() }), label: z.object({ widthMm: z.string(), heightMm: z.string() }) }),
])
export type LabelAsk = z.infer<typeof askSchema>
const plan = {
  languages: z.object({ print: z.array(z.string()), from: z.string(), added: z.array(languageForSchema), law: z.array(languageForSchema) }),
  missing: z.array(z.string()),
  asks: z.array(askSchema),
}
const labelSchema = z.object({ id: z.string(), code: z.string(), revision: z.number() })
const planSchema = z.object({ ...plan, label: labelSchema.nullable(), maker: z.object({ kind: z.enum(['COMPANY', 'PARTY']), id: z.string() }).nullable().optional(), others: z.array(z.object({ styleId: z.string(), code: z.string(), name: z.string() })) })
export type LabelPlan = z.infer<typeof planSchema>
const madeSchema = z.object({ ...plan, label: labelSchema, made: z.boolean(), others: z.array(z.object({ styleId: z.string(), code: z.string(), name: z.string(), made: z.boolean(), missing: z.array(z.string()) })) })
export type StandardLabel = z.infer<typeof madeSchema>

export interface LabelQuestion {
  readonly styleId: string
  readonly companyId?: string
  /** The order whose garments wait for the label. */
  readonly orderId?: string
}

export const readLabelPlan = (api: ApiClient, question: LabelQuestion, signal?: AbortSignal): Promise<LabelPlan> => api.get('/compliance/labels/standard', { query: { ...question }, schema: planSchema, signal })

export const makeStandardLabel = (api: ApiClient, body: LabelQuestion & { readonly languages?: readonly string[] }, idempotencyKey: string): Promise<StandardLabel> =>
  api.request('POST', '/compliance/labels/standard', { body, schema: madeSchema, idempotencyKey })

/** `PATCH /product/size-scales/:id` (product.styles.manage): the usual body measures into the sizes of a list that have none. */
export async function fillUsualMeasures(api: ApiClient, scaleId: string, idempotencyKey: string): Promise<void> {
  const { scale } = await api.get(`/product/size-scales/${encodeURIComponent(scaleId)}`, { schema: z.object({ scale: z.object({ version: z.number() }) }) })
  await api.request('PATCH', `/product/size-scales/${encodeURIComponent(scaleId)}`, { body: { version: scale.version, usualMeasures: 'FILL_IN' }, schema: z.object({ scale: z.object({ version: z.number() }) }), idempotencyKey })
}

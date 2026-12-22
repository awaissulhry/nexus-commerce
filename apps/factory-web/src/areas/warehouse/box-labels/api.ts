import { z } from 'zod'
import { SHIPPING_MARK_FIELDS, type MarkTemplateRow } from '@nexus/factory-domain/shipping/packaging/rules'
import { readPublicBranding } from '../../../lib/api/branding'
import { browserAddress } from '../../../lib/api/browser-address'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { downloadLink, presignedSchema } from '../../../record-panels/api'
import { putToStore, sha256Hex } from '../../../record-panels/store'

/**
 * Shipping › Box labels (the Owner, 2026-12-22; apps/factory-api modules/shipping/packaging): what a box label shows, one label for
 * every customer (partyId null) and one of their own for the customers who asked for it. `rows` empty and no logo is a label too.
 */

const rowSchema = z.discriminatedUnion('kind', [
  z.object({ id: z.string(), kind: z.literal('FIELD'), field: z.enum(SHIPPING_MARK_FIELDS), on: z.boolean(), name: z.string().nullable(), big: z.boolean() }),
  z.object({ id: z.string(), kind: z.literal('OWN'), on: z.boolean(), name: z.string(), text: z.string().nullable(), perShipment: z.boolean(), big: z.boolean() }),
])

export const templateSchema = z.object({
  id: z.string(),
  companyId: z.string(),
  partyId: z.string().nullable(),
  party: z.object({ code: z.string(), legalName: z.string() }).nullable(),
  rows: z.array(rowSchema),
  logos: z.array(z.object({ fileId: z.string(), name: z.string() })),
  showCode: z.boolean(),
  language: z.string(),
  active: z.boolean(),
  version: z.number(),
})
export type LabelTemplate = z.infer<typeof templateSchema>

const templateAnswer = z.object({ template: templateSchema })
const TEMPLATES = '/shipping/packaging/mark-templates'

/** The labels that print; one switched off is not among them. */
export const listTemplates = (api: ApiClient, companyId: string, signal?: AbortSignal): Promise<LabelTemplate[]> =>
  api.get(TEMPLATES, { query: { companyId, active: 'true' }, schema: z.object({ templates: z.array(templateSchema) }), signal }).then((answer) => answer.templates)

/** What the label holds, as the API takes it (saved or tried on paper). */
export interface LabelBody {
  readonly rows: readonly MarkTemplateRow[]
  readonly logos: readonly { readonly fileId: string }[]
  readonly showCode: boolean
  readonly language: string
}

export const createTemplate = (api: ApiClient, companyId: string, partyId: string | null, body: LabelBody, key: string): Promise<LabelTemplate> =>
  api.post(TEMPLATES, { body: { companyId, partyId, ...body }, schema: templateAnswer, idempotencyKey: key }).then((answer) => answer.template)

export const changeTemplate = (api: ApiClient, template: Pick<LabelTemplate, 'id' | 'version'>, body: LabelBody, key: string): Promise<LabelTemplate> =>
  api.request('PATCH', `${TEMPLATES}/${encodeURIComponent(template.id)}`, { body: { version: template.version, ...body }, schema: templateAnswer, idempotencyKey: key }).then((answer) => answer.template)

/** A customer's own label off: their boxes print the label for all customers again. Kept as it was, never deleted; a new one may be made. */
export const switchOffTemplate = (api: ApiClient, template: Pick<LabelTemplate, 'id' | 'version'>, key: string): Promise<LabelTemplate> =>
  api.request('PATCH', `${TEMPLATES}/${encodeURIComponent(template.id)}`, { body: { version: template.version, active: false }, schema: templateAnswer, idempotencyKey: key }).then((answer) => answer.template)

/** The label as it stands on the screen, saved or not, on paper with sample facts: a PDF. */
export const testLabel = (api: ApiClient, companyId: string, partyId: string | null, body: LabelBody): Promise<Uint8Array> =>
  api.bytes(`${TEMPLATES}/test-label`, { method: 'POST', body: { companyId, partyId, ...body } })

const customerSchema = z.object({ id: z.string(), code: z.string(), legalName: z.string() })
export type Customer = z.infer<typeof customerSchema>

/** Every customer and brand that may get a label of their own (parties.view): all but the archived, as the API takes them; page by page. */
export async function listCustomers(api: ApiClient, companyId: string, signal?: AbortSignal): Promise<Customer[]> {
  const all: Customer[] = []
  let cursor: string | null = null
  do {
    const page: { parties: Customer[]; nextCursor: string | null } = await api.get('/parties', {
      query: { role: 'CUSTOMER,BRAND', companyId, limit: 200, ...(cursor ? { cursor } : {}) },
      schema: z.object({ parties: z.array(customerSchema), nextCursor: z.string().nullable() }),
      signal,
    })
    all.push(...page.parties)
    cursor = page.nextCursor
  } while (cursor)
  return all
}

export interface OurLogo {
  readonly fileId: string
  readonly src: string
}

/** The logo's file, from the address the branding names (`/branding/public/<company>/logo/<file>`). */
export function ourLogoOf(logoPath: string | null): OurLogo | null {
  const fileId = logoPath ? (/\/logo\/([^/?#]+)/.exec(logoPath)?.[1] ?? null) : null
  return fileId ? { fileId: decodeURIComponent(fileId), src: `/api${logoPath}` } : null
}

/** The company's own logo (Admin › Companies › Branding); null: it has none. */
export const readOurLogo = (api: ApiClient, companyId: string): Promise<OurLogo | null> => readPublicBranding(api, companyId).then((branding) => ourLogoOf(branding.logoPath))

/** A picture for a label: a file of the company, or of the customer whose own label it is for (the brand wall). */
export async function uploadLogo(api: ApiClient, companyId: string, partyId: string | null, file: File): Promise<{ fileId: string; available: boolean }> {
  const bytes = await file.arrayBuffer()
  const record = partyId === null ? { recordType: 'Company', recordId: companyId } : { recordType: 'Party', recordId: partyId }
  const announced = await api.post('/files', {
    body: { companyId, ...record, kind: 'PHOTO', originalName: file.name, contentType: file.type, sizeBytes: bytes.byteLength, sha256: await sha256Hex(bytes) },
    schema: z.object({ file: z.object({ id: z.string() }), upload: presignedSchema }),
    idempotencyKey: newIdempotencyKey(),
  })
  await putToStore(announced.upload, bytes)
  const done = await api.post(`/files/${encodeURIComponent(announced.file.id)}/complete`, { body: {}, schema: z.object({ file: z.object({ status: z.string() }) }), idempotencyKey: newIdempotencyKey() })
  return { fileId: announced.file.id, available: done.file.status === 'AVAILABLE' }
}

/** Where the browser reads a kept logo's picture (files.read): the local store's path goes through this app's `/api`. */
export const logoAddress = (api: ApiClient, fileId: string): Promise<string> => downloadLink(api, fileId).then((answer) => browserAddress(answer.download.url))

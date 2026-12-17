import { z } from 'zod'
import { completeUpload, presignedSchema, requestUpload } from '../../../record-panels/api'
import { putToStore, sha256Hex } from '../../../record-panels/store'
import { newIdempotencyKey, type ApiClient } from '../../api/client'
import { YOUR_ORDER, amountRequest, sendAmount } from '../api'
import type { Door, ReasonOption } from '../model'
import { photoTypeOf, type DeliveredItem, type DraftFile } from './model'

/**
 * s4 (N29) — the calls of "New return or claim": what may come back (the portal's own party, the office's chosen customer), the one create,
 * then an amount and a photo at a time. The portal's photos go through its case (the server checks the case, not a file right); the office's
 * through the files module, for the office only until somebody shares them.
 */

const words = z.object({ en: z.string(), it: z.string() })
const ID = z.string()

const portalDelivered = z.object({
  items: z.array(
    z.object({
      key: z.string(),
      invoiceLineId: ID.nullable(),
      salesOrderLineId: ID.nullable(),
      size: z.string().nullable(),
      description: z.string(),
      order: z.object({ id: ID, yourNumber: z.object({ seq: z.number(), words }).nullable(), yourRef: z.string().nullable() }).nullable(),
      canReturn: z.number(),
      deliveredOn: z.string().nullable(),
      windowWarning: z.string().nullable(),
    }),
  ),
  reasons: z.array(z.object({ code: z.string(), words, needsNote: z.boolean() })),
})
const officeDelivered = z.object({
  lines: z.array(
    z.object({
      invoiceLineId: ID.nullable(),
      salesOrderLineId: ID.nullable(),
      size: z.string().nullable(),
      description: z.string(),
      order: z.object({ id: ID, number: z.string() }).nullable(),
      left: z.number(),
      deliveredOn: z.string().nullable(),
      warning: z.string().nullable(),
    }),
  ),
})

/** One item, one key: the invoice's line, else the order's line and size (the server's soldKeyOf). */
const keyOf = (line: { readonly invoiceLineId: string | null; readonly salesOrderLineId: string | null; readonly size: string | null }): string => line.invoiceLineId ?? `${line.salesOrderLineId}|${line.size ?? ''}`

export interface Delivered {
  readonly items: readonly DeliveredItem[]
  /** The portal's read brings the reasons too; the office reads them apart. */
  readonly reasons: readonly ReasonOption[] | null
}

export async function readPortalDelivered(api: ApiClient, signal?: AbortSignal): Promise<Delivered> {
  const read = await api.get('/portal/returns/returnable', { schema: portalDelivered, signal })
  const items = read.items.map(({ order, windowWarning, ...item }): DeliveredItem => {
    const ref = order?.yourRef ? { en: order.yourRef, it: order.yourRef } : YOUR_ORDER
    return { ...item, order: order ? { id: order.id, label: order.yourNumber?.words ?? ref } : null, warning: windowWarning }
  })
  return { items, reasons: read.reasons }
}

export async function readOfficeDelivered(api: ApiClient, companyId: string, partyId: string, signal?: AbortSignal): Promise<Delivered> {
  const read = await api.get('/sales/returns/returnable', { query: { companyId, partyId }, schema: officeDelivered, signal })
  return { items: read.lines.map(({ left, order, ...line }): DeliveredItem => ({ ...line, key: keyOf(line), canReturn: left, order: order ? { id: order.id, label: { en: order.number, it: order.number } } : null })), reasons: null }
}

export interface CustomerOption {
  readonly id: string
  readonly name: string
  readonly code: string
}
/** The customers (and brands) a return may be for (parties.view). */
export const readCustomers = (api: ApiClient, signal?: AbortSignal): Promise<CustomerOption[]> =>
  api
    .get('/parties', { query: { role: 'CUSTOMER,BRAND', limit: 200 }, schema: z.object({ parties: z.array(z.object({ id: ID, code: z.string(), legalName: z.string(), tradeName: z.string().nullable() })) }), signal })
    .then((read) => read.parties.map((party) => ({ id: party.id, name: party.tradeName?.trim() || party.legalName, code: party.code })))

// ---- Send ---------------------------------------------------------------------------------------------------------------------------------

export interface Created {
  readonly id: string
  readonly number: string
  /** The new rows, in the body's order. */
  readonly lineIds: readonly string[]
}

export async function createCase(api: ApiClient, door: Door, body: Readonly<Record<string, unknown>>, idempotencyKey: string): Promise<Created> {
  if (door === 'portal') {
    const answer = await api.post('/portal/returns', { body, schema: z.object({ return: z.object({ id: ID }), sent: z.object({ number: z.string() }), lineIds: z.array(ID) }), idempotencyKey })
    return { id: answer.return.id, number: answer.sent.number, lineIds: answer.lineIds }
  }
  const answer = await api.post('/sales/returns', { body, schema: z.object({ return: z.object({ id: ID, number: z.string(), lines: z.array(z.object({ id: ID, seq: z.number() })) }) }), idempotencyKey })
  return { id: answer.return.id, number: answer.return.number, lineIds: [...answer.return.lines].sort((a, b) => a.seq - b.seq).map((line) => line.id) }
}

export const sendRowAmount = (api: ApiClient, door: Door, caseId: string, lineId: string, amount: number): Promise<unknown> =>
  sendAmount(api, amountRequest(door, { caseId, lineId }, { kind: 'set', amount }), newIdempotencyKey())

const portalUpload = z.object({ file: z.object({ id: ID }), upload: presignedSchema })

/** One photo: announced, its bytes to the store, confirmed. `lineId` null: a file of the whole case. */
export async function sendPhoto(api: ApiClient, door: Door, to: { readonly caseId: string; readonly lineId: string | null; readonly companyId: string | null }, file: DraftFile, bytes: ArrayBuffer): Promise<void> {
  const contentType = photoTypeOf(file) ?? file.type
  const sha256 = await sha256Hex(bytes)
  const body = new Blob([bytes], { type: contentType })
  if (door === 'portal') {
    const path = `/portal/returns/${encodeURIComponent(to.caseId)}/photos`
    const answer = await api.post(path, { body: { originalName: file.name, contentType, sizeBytes: bytes.byteLength, sha256, lineId: to.lineId }, schema: portalUpload, idempotencyKey: newIdempotencyKey() })
    await putToStore(answer.upload, body)
    await api.post(`${path}/${encodeURIComponent(answer.file.id)}/complete`, { schema: z.object({ file: z.object({ id: ID }) }), idempotencyKey: newIdempotencyKey() })
    return
  }
  const { file: announced, upload } = await requestUpload(api, {
    companyId: to.companyId,
    record: to.lineId === null ? { type: 'ReturnAuthorisation', id: to.caseId } : { type: 'ReturnLine', id: to.lineId },
    kind: 'PHOTO',
    name: file.name,
    contentType,
    sizeBytes: bytes.byteLength,
    sha256,
    visibility: ['OFFICE'],
    floorSiteId: null,
    partyId: null,
  })
  await putToStore(upload, body)
  await completeUpload(api, announced.id)
}

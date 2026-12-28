/**
 * The papers of a delivery (Inbound › a shipment › Files): a file from the computer or the phone, and taking one off again.
 *
 *   addDeliveryFile      POST   /fulfillment/inbound/:id/attachments/upload?kind=   kept where the papers of an order are kept
 *                        (routes/fulfillment.routes.ts, purchase-orders/:id/attachments): the same store, the same rule who opens it
 *   removeDeliveryFile   DELETE /fulfillment/inbound/:id/attachments/:fileId        the shipment's history says who took it off
 *
 *   papersFor            the papers and the history of a shipment as one person may see them (GET /fulfillment/inbound/:id)
 *
 * A customs paper names the value of the goods, so on a delivery it is closed like an invoice. The person who added a customs paper keeps it
 * open: they have read it already. A closed paper stays in the list by its kind; its name goes too when the name itself says an amount.
 * A paper that says what we pay (order-files.ts) opens only for people who may see that. Such a person's paper is not taken off by
 * somebody who cannot even open it; who added it can always take it off: a wrong file is put right by the one who chose it.
 */
import prisma from '../../db.js'
import { BuyingError } from '../buying/buying-error.js'
import { paperShowsWhatWePay } from '../buying/order-files.js'
import { isCloudinaryConfigured, uploadBufferToCloudinary } from '../cloudinary.service.js'
import { publishInboundEvent } from '../inbound-events.service.js'

export const DELIVERY_FILE_MAX_BYTES = 20 * 1024 * 1024
export const DELIVERY_FILE_KINDS = ['PHOTO', 'INVOICE', 'PACKING', 'CUSTOMS', 'ASN', 'OTHER'] as const
export const FILE_TOO_BIG = 'A file may have at most 20 MB.'

const NO_STORE = 'File storage is not set up on this server. Add a link to the file instead.'

async function openShipment(id: string): Promise<void> {
  const shipment = await prisma.inboundShipment.findUnique({ where: { id }, select: { deletedAt: true } })
  if (!shipment) throw new BuyingError('NOT_FOUND', 'This shipment is not there any more.', 404)
  if (shipment.deletedAt) throw new BuyingError('IN_TRASH', 'This shipment is in the trash. Restore it first.')
}

/** The papers of a delivery that say what we pay: those of an order, and the customs papers (the value of the goods stands on them). */
export const deliveryPaperShowsWhatWePay = (kind: string) => paperShowsWhatWePay(kind) || kind.trim().toUpperCase() === 'CUSTOMS'

/** "Invoice 4200 EUR.pdf", "€4,200.00": a file name that itself says an amount. A number alone is the number of a paper. */
const AMOUNT = /[€$£¥]|(?<![a-z])(eur|euros?|usd|dollars?|gbp|cny|rmb|chf|pln|sek|try)(?![a-z])|\d[.,]\d{2}(?!\d)/i
export const nameSaysMoney = (name: string | null | undefined) => !!name && AMOUNT.test(name.replace(/\.[a-z0-9]{2,5}$/i, ''))

type Paper = { kind: string; url: string; filename: string | null; uploadedBy: string | null }
type HistoryLine = { action: string; before: unknown }
/** The shipment as this person may see it: a closed paper has no address, and no name that says an amount. */
export function papersFor<S extends { attachments: Paper[]; history: HistoryLine[] }>(shipment: S, who: { mayMoney: boolean; actor: string | null }) {
  if (who.mayMoney) return shipment
  const own = (p: Paper) => who.actor !== null && p.uploadedBy === who.actor
  return {
    ...shipment,
    attachments: shipment.attachments.map((p) => {
      if (!deliveryPaperShowsWhatWePay(p.kind) || (!paperShowsWhatWePay(p.kind) && own(p))) return p
      return { ...p, url: null, filename: nameSaysMoney(p.filename) && !own(p) ? null : p.filename }
    }),
    history: shipment.history.map((h) => {
      const file = (h.before ?? {}) as { kind?: unknown; filename?: unknown }
      const closed = h.action === 'file-removed' && typeof file.kind === 'string' && deliveryPaperShowsWhatWePay(file.kind) && typeof file.filename === 'string' && nameSaysMoney(file.filename)
      return closed ? { ...h, before: { ...file, filename: null } } : h
    }),
  }
}

/** The last part of the name, without what a path or a line break would do to a list. */
const cleanName = (name: string | undefined) => (name ?? '').split(/[\\/]/).pop()!.replace(/\p{Cc}/gu, '').trim().slice(0, 200) || null

export async function addDeliveryFile(shipmentId: string, file: { bytes: Buffer; name?: string; mime?: string }, kindAsked: string | undefined, actor: string | null) {
  const kind = kindAsked?.trim().toUpperCase() ?? ''
  if (!(DELIVERY_FILE_KINDS as readonly string[]).includes(kind)) throw new BuyingError('BAD_INPUT', 'Say what kind of file it is.', 400)
  if (file.bytes.length === 0) throw new BuyingError('BAD_INPUT', 'This file is empty.', 400)
  if (file.bytes.length > DELIVERY_FILE_MAX_BYTES) throw new BuyingError('TOO_BIG', FILE_TOO_BIG, 413)
  await openShipment(shipmentId)
  if (!isCloudinaryConfigured()) throw new BuyingError('STORAGE_OFF', NO_STORE, 503)
  const mime = file.mime?.trim().toLowerCase() || null
  const stored = await uploadBufferToCloudinary(file.bytes, { folder: `inbound/${shipmentId}/files`, resourceType: mime?.startsWith('image/') ? 'image' : 'raw' })
    .catch(() => { throw new BuyingError('STORAGE_FAILED', 'The file store did not take the file. Nothing was added. Try again.', 503) })
  const row = await prisma.inboundShipmentAttachment.create({
    data: { inboundShipmentId: shipmentId, kind, url: stored.url, filename: cleanName(file.name), contentType: mime, sizeBytes: file.bytes.length, uploadedBy: actor },
    select: { id: true, kind: true, filename: true },
  })
  publishInboundEvent({ type: 'inbound.updated', shipmentId, reason: 'attachment', ts: Date.now() })
  return row
}

export async function removeDeliveryFile(shipmentId: string, fileId: string, who: { mayMoney: boolean; actor: string | null }): Promise<{ ok: true }> {
  await openShipment(shipmentId)
  const gone = () => new BuyingError('NOT_FOUND', 'This file is not there any more.', 404)
  await prisma.$transaction(async (tx) => {
    const file = await tx.inboundShipmentAttachment.findFirst({ where: { id: fileId, inboundShipmentId: shipmentId }, select: { kind: true, filename: true, uploadedBy: true } })
    if (!file) throw gone()
    const own = who.actor !== null && file.uploadedBy === who.actor
    if (deliveryPaperShowsWhatWePay(file.kind) && !who.mayMoney && !own) throw new BuyingError('NO_RIGHT', 'This file can show what we pay. You may not see that, so you cannot remove it.', 403)
    // Two presses at once: the second one finds nothing to take off and writes no second line.
    if ((await tx.inboundShipmentAttachment.deleteMany({ where: { id: fileId, inboundShipmentId: shipmentId } })).count !== 1) throw gone()
    await tx.auditLog.create({
      data: { userId: who.actor, entityType: 'InboundShipment', entityId: shipmentId, action: 'file-removed', before: { kind: file.kind, filename: file.filename }, metadata: { source: 'page' } },
    })
  })
  publishInboundEvent({ type: 'inbound.updated', shipmentId, reason: 'attachment-removed', ts: Date.now() })
  return { ok: true }
}

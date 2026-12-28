/**
 * The papers of a delivery (Inbound › a shipment › Files): a file from the computer or the phone, and taking one off again.
 *
 *   addDeliveryFile      POST   /fulfillment/inbound/:id/attachments/upload?kind=   kept where the papers of an order are kept
 *                        (routes/fulfillment.routes.ts, purchase-orders/:id/attachments): the same store, the same rule who opens it
 *   removeDeliveryFile   DELETE /fulfillment/inbound/:id/attachments/:fileId        the shipment's history says who took it off
 *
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
    if (paperShowsWhatWePay(file.kind) && !who.mayMoney && !own) throw new BuyingError('NO_RIGHT', 'This file can show what we pay. You may not see that, so you cannot remove it.', 403)
    // Two presses at once: the second one finds nothing to take off and writes no second line.
    if ((await tx.inboundShipmentAttachment.deleteMany({ where: { id: fileId, inboundShipmentId: shipmentId } })).count !== 1) throw gone()
    await tx.auditLog.create({
      data: { userId: who.actor, entityType: 'InboundShipment', entityId: shipmentId, action: 'file-removed', before: { kind: file.kind, filename: file.filename }, metadata: { source: 'page' } },
    })
  })
  publishInboundEvent({ type: 'inbound.updated', shipmentId, reason: 'attachment-removed', ts: Date.now() })
  return { ok: true }
}

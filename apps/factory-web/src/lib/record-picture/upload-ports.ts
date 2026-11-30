import { newIdempotencyKey, type ApiClient } from '../api/client'
import { completeUpload, requestUpload } from '../../record-panels/api'
import { putToStore, sha256Hex } from '../../record-panels/store'
import { contentTypeOf } from '../record-thread/attachments/model'
import type { OrderDraftPort } from '../order-draft/api-port'
import { pictureKindOf, type PictureChoice } from './order-picture'

/**
 * owr-s2-13 (step 3; prototype oplus.js `coverModal` "A picture from your computer or phone: Choose an image or a PDF…") — the upload
 * ports the hosts of "The picture of the order" give the window (owr-s2-11 built it in this folder; a host without a port shows no
 * "Choose an image or a PDF…"). Each is the host's TODAY's upload of a file of that record, then the window uses the new file at once:
 *   - a confirmed order (office): the order's own file through the files upload (`files.upload`; announce, the bytes to the store,
 *     confirm) — shared with the order's customer when the reader may share (`files.manage`): the customer sees the picture;
 *   - a Draft or Sent order (office or portal): a reference of the request through the draft's own upload (the New order window's).
 * A file the virus scan still holds is not a picture yet: the port refuses it (the window says the upload failed, nothing is used).
 * The portal's confirmed order uses its own order-file route in its page (OrderPage / OrdersPage): portal/ is not imported here.
 */
export type PictureUpload = (file: File) => Promise<PictureChoice>

/** A confirmed order's picture from the office: a file of the order (its company), shared with its customer for who may share. */
export function officeOrderPictureUpload(api: ApiClient, input: { readonly orderId: string; readonly companyId: string | null; readonly partyId: string | null; readonly share: boolean; readonly onDone?: () => void }): PictureUpload {
  return async (file) => {
    const contentType = contentTypeOf(file)
    const bytes = await file.arrayBuffer()
    const shared = input.share && input.partyId !== null
    const { file: announced, upload } = await requestUpload(api, {
      companyId: input.companyId,
      record: { type: 'SalesOrder', id: input.orderId },
      kind: 'ATTACHMENT',
      name: file.name,
      contentType,
      sizeBytes: file.size,
      sha256: await sha256Hex(bytes),
      visibility: shared ? ['OFFICE', 'PARTNER'] : ['OFFICE'],
      floorSiteId: null,
      partyId: shared ? input.partyId : null,
    })
    await putToStore(upload, new Blob([bytes], { type: contentType }))
    const done = await completeUpload(api, announced.id)
    if (done.file.status !== 'AVAILABLE') throw new Error('held by the virus scan')
    input.onDone?.()
    return { fileId: done.file.id, name: file.name, kind: pictureKindOf({ type: contentType, name: file.name }), small: null }
  }
}

/** A Draft or Sent order's picture (office or portal): a reference of the request, through the draft's own upload. */
export function draftPictureUpload(port: OrderDraftPort, requestId: string, onDone?: () => void): PictureUpload {
  return async (file) => {
    const contentType = file.type || 'application/octet-stream'
    const bytes = await file.arrayBuffer()
    const { file: announced, upload } = await port.announceFile(requestId, { part: 'REFERENCE', originalName: file.name, contentType, sizeBytes: file.size, sha256: await sha256Hex(bytes) }, newIdempotencyKey())
    await putToStore(upload, new Blob([bytes], { type: contentType }))
    await port.completeFile(requestId, announced.id, newIdempotencyKey())
    onDone?.()
    return { fileId: announced.id, name: file.name, kind: pictureKindOf({ type: contentType, name: file.name }), small: null }
  }
}

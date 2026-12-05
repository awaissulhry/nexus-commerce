import { newIdempotencyKey } from '../../../../../lib/api/client'
import type { OrderDraftPort } from '../../../../../lib/order-draft/api-port'
import { contentTypeOf } from '../../../../../lib/record-thread/attachments/model'
import { putToStore, sha256Hex } from '../../../../../record-panels/store'

/**
 * owr-s5-f1011 (plan-S2 F10 row 39; prototype sheet.js:99-101 + core.js:744 sizeFile — "Attach a size file (Excel or PDF) instead of
 * typing"): a size file picked with a line's paperclip on the office sheet goes onto that line of the Draft or Sent order, by the draft
 * page's own three steps (draft/OfficeDraftPage.tsx addFiles): announced as the line's SHEET (`POST /sales/order-requests/:id/files`), its
 * bytes PUT to the presigned address, then completed. The server checks the right (orders.manage + files.upload over the order's
 * customer), the file's type and size, the outside-upload gate, and that a SENT order takes a line's size file only. A refusal is
 * thrown as the API's or the store's error; the caller says it in the person's words.
 */
export async function attachSizeFile(port: Pick<OrderDraftPort, 'announceFile' | 'completeFile'>, requestId: string, lineId: string, file: File): Promise<void> {
  const bytes = await file.arrayBuffer()
  const contentType = contentTypeOf(file).split(';')[0]!.trim().toLowerCase()
  const { file: announced, upload } = await port.announceFile(requestId, { part: 'SHEET', lineId, originalName: file.name, contentType, sizeBytes: file.size, sha256: await sha256Hex(bytes) }, newIdempotencyKey())
  await putToStore(upload, new Blob([bytes], { type: contentType }))
  await port.completeFile(requestId, announced.id, newIdempotencyKey())
}

import type { Reader } from '../scans/store'

/**
 * owr-s5-6 step 4 (F4; P/floor.js floorBasket `nPh`: the basket's floor photos not deleted → the chip "Photos n") — how many photos the
 * floor sent about ONE basket, as a number only (no file id, no person):
 *
 *   a problem's photo   a PHOTO of a help call on the basket (recordType HelpCall: the Problem window's camera)
 *   the Photo button    a PHOTO a floor note names, on the work order's thread: the note is about this basket — the basket's own
 *                       chat line (aboutKind 'Bundle', the basket's id) or a floor note whose words name its code the way floornotes
 *                       noteText writes it ("Other (B-0412)", "Other (B-0412 at Op 20 Sewing)"); an erased message counts no more
 *
 * Only AVAILABLE files count (a deleted or quarantined one does not). Read in the tenant's system view (the floor role reads no thread,
 * message or help call file list); the caller has checked who reads the basket. At most MAX_NOTES notes are looked at.
 */

const MAX_NOTES = 200

export async function basketPhotoCount(db: Reader, basket: { readonly bundleId: string; readonly workOrderId: string; readonly code: string }): Promise<number> {
  const calls = await db.helpCall.findMany({ where: { bundleId: basket.bundleId }, select: { id: true } })
  const callPhotos = calls.length === 0 ? 0 : await db.storedFile.count({ where: { recordType: 'HelpCall', recordId: { in: calls.map((call) => call.id) }, kind: 'PHOTO', status: 'AVAILABLE' } })
  const thread = await db.thread.findFirst({ where: { recordType: 'WorkOrder', recordId: basket.workOrderId }, select: { id: true } })
  if (!thread) return callPhotos
  const notes = await db.message.findMany({
    where: {
      threadId: thread.id,
      forFloor: true,
      NOT: { attachmentFileIds: { isEmpty: true } },
      OR: [{ aboutKind: 'Bundle', aboutId: basket.bundleId }, { bodyText: { contains: `(${basket.code})` } }, { bodyText: { contains: `(${basket.code} at ` } }],
    },
    orderBy: [{ at: 'desc' }, { id: 'asc' }],
    take: MAX_NOTES,
    select: { id: true, attachmentFileIds: true },
  })
  if (notes.length === 0) return callPhotos
  const erased = new Set((await db.messageErasure.findMany({ where: { threadId: thread.id, messageId: { in: notes.map((note) => note.id) } }, select: { messageId: true } })).map((row) => row.messageId))
  const fileIds = [...new Set(notes.filter((note) => !erased.has(note.id)).flatMap((note) => note.attachmentFileIds))]
  const notePhotos = fileIds.length === 0 ? 0 : await db.storedFile.count({ where: { id: { in: fileIds }, kind: 'PHOTO', status: 'AVAILABLE' } })
  return callPhotos + notePhotos
}

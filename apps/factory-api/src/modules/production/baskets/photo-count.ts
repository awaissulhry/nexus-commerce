import { isUuid } from '@nexus/factory-domain/core/ids'
import type { Reader } from '../scans/store'
import { basketNameOfCode } from './name'

/**
 * owr-s5-6 step 4 (F4; P/floor.js floorBasket `nPh`: the basket's floor photos not deleted → the chip "Photos n") — how many photos the
 * floor sent about ONE basket, as a number only (no file id, no person):
 *
 *   a problem's photo   a PHOTO of a help call on the basket (recordType HelpCall: the Problem window's camera)
 *   the Photo button    a PHOTO a floor note names, on the work order's thread: the note is about this basket — the basket's own
 *                       chat line (aboutKind 'Bundle', the basket's id) or a floor note whose words name it the way floornotes
 *                       noteText writes it ("Other (B-0412)", "Other (B-0412 at Op 20 Sewing)"); an erased message counts no more.
 *                       owr-s5-24 step 1: a note names the basket's NAME (./name basketNameOfCode); a note written before names
 *                       its card code — both count. owr-s5-f4 (FLOOR finish plan row 8): the Photo button's note says "Photo: Patch &
 *                       print" (floornotes noteText, tile PHOTO) and no longer names the basket in words — its audit row
 *                       (production.postFloorNote: `after.messageId`, `after.bundleId`) names it, as From the floor reads it; such a
 *                       note counts too
 *
 * Only AVAILABLE files count (a deleted or quarantined one does not). Read in the tenant's system view (the floor role reads no thread,
 * message or help call file list); the caller has checked who reads the basket. At most MAX_NOTES notes are looked at.
 */

const MAX_NOTES = 200
/** The audit action of a floor note (../floornotes/notes.ts postFloorNote): its `after` names the message and the basket. */
const FLOOR_NOTE_ACTION = 'production.postFloorNote'

export async function basketPhotoCount(db: Reader, basket: { readonly bundleId: string; readonly workOrderId: string; readonly code: string }): Promise<number> {
  const calls = await db.helpCall.findMany({ where: { bundleId: basket.bundleId, perPerson: false }, select: { id: true } })
  const callPhotos = calls.length === 0 ? 0 : await db.storedFile.count({ where: { recordType: 'HelpCall', recordId: { in: calls.map((call) => call.id) }, kind: 'PHOTO', status: 'AVAILABLE' } })
  const thread = await db.thread.findFirst({ where: { recordType: 'WorkOrder', recordId: basket.workOrderId }, select: { id: true } })
  if (!thread) return callPhotos
  // owr-s5-24 step 1: the words name the basket (today's notes) or its card code (notes written before); each once.
  const named = [...new Set([basketNameOfCode(basket.code), basket.code])]
  // owr-s5-f4 (row 8): the notes whose audit row names this basket (the Photo button's "Photo: …" names it nowhere else).
  const audited = (
    await db.auditLog.findMany({ where: { action: FLOOR_NOTE_ACTION, recordType: 'WorkOrder', recordId: basket.workOrderId, after: { path: ['bundleId'], equals: basket.bundleId } }, orderBy: [{ at: 'desc' }, { id: 'asc' }], take: MAX_NOTES, select: { after: true } })
  ).flatMap((row) => {
    const messageId = row.after && typeof row.after === 'object' && !Array.isArray(row.after) ? (row.after as Record<string, unknown>).messageId : null
    return typeof messageId === 'string' && isUuid(messageId) ? [messageId] : []
  })
  const notes = await db.message.findMany({
    where: {
      threadId: thread.id,
      forFloor: true,
      NOT: { attachmentFileIds: { isEmpty: true } },
      OR: [{ aboutKind: 'Bundle', aboutId: basket.bundleId }, ...(audited.length > 0 ? [{ id: { in: audited } }] : []), ...named.flatMap((words) => [{ bodyText: { contains: `(${words})` } }, { bodyText: { contains: `(${words} at ` } }])],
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

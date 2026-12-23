import type { CommandCaller } from '../../../core/command'
import { processFiles } from '../../../platform/files/service'
import { wholePictureAddress } from '../../../platform/files/thumbs/small'
import { isOnFloor, PICTURE_FILE } from '../../sales/orders/floor-picture'
import { systemView } from '../scans/access'

/**
 * The pictures that came with an answer to a worker's question. They are files of the order, shared with the floor of the basket's site by the
 * act that answered (sales/orders/floor-ask-answer.ts); the question's own history (its audit row ANSWER_PICTURES) names them. Read after the
 * basket read's own checks (who may see this basket), in the tenant's system view: the floor reads no history and no order's file by itself.
 * A picture taken off the floor since is not shown.
 */
export const ANSWER_PICTURES = 'orders.floorAsk.answerPictures'
export const ANSWER_PICTURES_MAX = 3

export interface AnswerPicture {
  readonly fileId: string
  readonly src: string
}

export async function answerPicturesOf(caller: CommandCaller, callId: string, siteId: string): Promise<AnswerPicture[]> {
  const system = systemView(caller)
  const files = await system.withClient(async (db) => {
    const row = await db.auditLog.findFirst({ where: { action: ANSWER_PICTURES, recordType: 'HelpCall', recordId: callId }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { after: true } })
    const named = (row?.after as { readonly fileIds?: unknown } | null)?.fileIds
    const ids = Array.isArray(named) ? named.filter((id): id is string => typeof id === 'string').slice(0, ANSWER_PICTURES_MAX) : []
    if (ids.length === 0) return []
    const found = await db.storedFile.findMany({ where: { id: { in: ids } }, select: { ...PICTURE_FILE, storeAccountId: true, storageKey: true, thumbnailKey: true, originalName: true } })
    return ids.flatMap((id) => found.filter((file) => file.id === id && isOnFloor(file, siteId)))
  })
  return Promise.all(files.map(async (file) => ({ fileId: file.id, src: (await wholePictureAddress(processFiles(), system, file)).url })))
}

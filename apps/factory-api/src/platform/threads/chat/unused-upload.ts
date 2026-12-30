import { isUuid } from '@nexus/factory-domain/core/ids'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isOwnNewFile } from '@nexus/factory-domain/threads/chat/waiting'
import { command, type CommandCaller } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { OWN_FILE, picturesAmong } from '../../files/known-content'
import { removeContent } from '../../files/gone'
import type { FilesRuntime } from '../../files/service'
import { contextOf } from '../threads'

/** Also one that is still on its way, or whose arrival nobody confirmed: it would come to the record by itself later. */
const LIVE = ['AVAILABLE', 'PENDING_UPLOAD'] as const

/**
 * POST /threads/uploads/:fileId/discard (threads.post): what a person put into the box and took out again without sending is taken off the record: a photo
 * dropped into another customer's chat by mistake does not stay there. Only their own, plain, office-only upload of a moment ago, that no message carries,
 * waiting, passed on or sent, and that is no order's picture; anything else is left as it is (404, nothing said). It needs no right to delete files: it never was a file of the record.
 */
export async function discardUpload(files: FilesRuntime, caller: CommandCaller, fileId: string, idempotencyKey?: string): Promise<{ discarded: boolean }> {
  const context = contextOf(caller) as OfficeContext
  if (!isUuid(fileId)) throw new NotFoundError('File not found.', 'Il file non si trova.')
  const { result } = await command(caller, { name: 'threads.discardUpload', idempotencyKey, input: { fileId } }, async (tools) => {
    const { tx, now } = tools
    const file = await tx.storedFile.findFirst({ where: { id: fileId, createdById: context.actorId, status: { in: [...LIVE] }, supersededAt: null }, select: { ...OWN_FILE, id: true, companyId: true, recordType: true, recordId: true, visibility: true, status: true, version: true, legalHold: true } })
    if (!file || file.legalHold || file.visibility.some((audience) => audience !== 'OFFICE')) throw new NotFoundError('File not found.', 'Il file non si trova.')
    const carries = { attachmentFileIds: { has: fileId } }
    const onAMessage =
      (await tx.message.findFirst({ where: carries, select: { id: true } })) !== null ||
      (await tx.chatWait.findFirst({ where: { ...carries, state: { in: ['WAITS', 'GOING', 'FAILED'] } }, select: { id: true } })) !== null ||
      (await tx.designerPass.findFirst({ where: carries, select: { id: true } })) !== null ||
      (await picturesAmong(tx, [fileId])).size > 0
    if (!isOwnNewFile({ ...file, onAMessage }, context.actorId, now)) throw new NotFoundError('File not found.', 'Il file non si trova.')
    const gone = await tx.storedFile.updateMany({ where: { id: fileId, version: file.version, status: file.status, visibility: { equals: ['OFFICE'] } }, data: { status: 'DELETED', deletedAt: now, version: { increment: 1 }, updatedAt: now } })
    if (gone.count === 0) throw new NotFoundError('File not found.', 'Il file non si trova.')
    tools.audit({ recordType: 'StoredFile', recordId: fileId, companyId: file.companyId, before: { status: file.status }, after: { status: 'DELETED', neverSent: true } })
    // Every screen that reads the record's files reads them again.
    tools.emit({ type: 'file.removed', subject: fileId, companyId: file.companyId, payload: { fileId, recordType: file.recordType, recordId: file.recordId, fileIds: [fileId], partyId: null } })
    return { discarded: true }
  })
  await removeContent(files, caller, [fileId])
  return result
}

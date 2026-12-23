import { isUuid } from '@nexus/factory-domain/core/ids'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isOwnNewFile } from '@nexus/factory-domain/threads/chat/waiting'
import { command, type CommandCaller } from '../../../core/command'
import { OWN_FILE } from '../../files/known-content'
import { removeContent } from '../../files/gone'
import type { FilesRuntime } from '../../files/service'
import { contextOf } from '../threads'

/**
 * POST /threads/uploads/:fileId/discard (threads.post): what a person put into the box and took out again without sending is taken off the record: a photo
 * dropped into another customer's chat by mistake does not stay there. Only their own, plain, office-only upload of a moment ago, that no message carries,
 * waiting or sent; anything else is left as it is (404, nothing said). It needs no right to delete files: it never was a file of the record.
 */
export async function discardUpload(files: FilesRuntime, caller: CommandCaller, fileId: string, idempotencyKey?: string): Promise<{ discarded: boolean }> {
  const context = contextOf(caller)
  if (!isUuid(fileId)) throw new NotFoundError('File not found.')
  const { result } = await command(caller, { name: 'threads.discardUpload', idempotencyKey, input: { fileId } }, async (tools) => {
    const { tx, now } = tools
    const file = await tx.storedFile.findFirst({ where: { id: fileId, createdById: context.actorId, status: 'AVAILABLE', supersededAt: null }, select: { ...OWN_FILE, id: true, companyId: true, visibility: true, version: true, legalHold: true } })
    if (!file || file.legalHold || file.visibility.some((audience) => audience !== 'OFFICE')) throw new NotFoundError('File not found.')
    const onAMessage = (await tx.message.findFirst({ where: { attachmentFileIds: { has: fileId } }, select: { id: true } })) !== null || (await tx.chatWait.findFirst({ where: { attachmentFileIds: { has: fileId }, state: { in: ['WAITS', 'GOING', 'FAILED'] } }, select: { id: true } })) !== null
    if (!isOwnNewFile({ ...file, onAMessage }, context.actorId, now)) throw new NotFoundError('File not found.')
    await tx.storedFile.update({ where: { id: fileId }, data: { status: 'DELETED', deletedAt: now, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    tools.audit({ recordType: 'StoredFile', recordId: fileId, companyId: file.companyId, before: { status: 'AVAILABLE' }, after: { status: 'DELETED', neverSent: true } })
    return { discarded: true }
  })
  await removeContent(files, caller, [fileId])
  return result
}

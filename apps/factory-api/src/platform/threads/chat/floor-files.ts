import { FILES_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { DomainError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { isBodyData } from '@nexus/factory-domain/files/measurements'
import { chatDoorWords } from '@nexus/factory-domain/threads/chat/words'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { prepareFileCopy, recordGeneratedFile } from '../../files/files'
import { processFiles } from '../../files/service'
import { CHAT_FILE_KINDS } from '../floor/rules'
import { contextOf } from '../threads'

/**
 * A photo, a voice message or a paper of an ORDER's chat that goes to the floor. A note for the floor stands on a work order, and takes that
 * work order's own files, shared with its site's floor: the order's file gets a copy there (the same bytes, its source named, OFFICE + FLOOR), and
 * the note carries the copy. The order's own file stays as it was: nothing of the order opens to the floor.
 *
 *   never     a file with prices, with a person's measurements, or of a person's body: 409 refusal/FLOOR_FILE_STAYS, nothing is copied and nothing is written
 *   once      a copy this work order's floor has already is taken again (a press repeated after a lost answer, "everybody")
 *   the rest  a file that is not this order's, or not readable here, keeps its id: the note's own check names it, as for every note
 */
export async function filesForTheFloor(caller: CommandCaller, orderId: string, workOrder: { readonly id: string; readonly companyId: string; readonly siteId: string }, fileIds: readonly string[], idempotencyKey?: string): Promise<string[]> {
  if (fileIds.length === 0) return []
  const actor = actorOf(contextOf(caller))
  const { rows, copies } = await caller.withClient(async (client) => ({
    rows: await client.storedFile.findMany({ where: { id: { in: [...fileIds] }, recordType: 'SalesOrder', recordId: orderId, status: 'AVAILABLE' }, select: { id: true, companyId: true, kind: true, category: true, priced: true, durationSeconds: true } }),
    copies: await client.storedFile.findMany({ where: { sourceFileId: { in: [...fileIds] }, recordType: 'WorkOrder', recordId: workOrder.id, status: 'AVAILABLE', visibility: { has: 'FLOOR' }, floorSiteId: workOrder.siteId }, orderBy: { id: 'asc' }, select: { id: true, sourceFileId: true } }),
  }))
  const ours = new Map(rows.filter((row) => can(actor, FILES_READ, { companyId: row.companyId })).map((row) => [row.id, row] as const))
  if ([...ours.values()].some((row) => row.priced || isBodyData(row))) {
    const words = chatDoorWords('FLOOR_FILE_STAYS', 'office', 'en')
    throw new DomainError('conflict', words, [{ path: 'refusal/FLOOR_FILE_STAYS', message: words }])
  }
  const have = new Map(copies.map((copy) => [copy.sourceFileId!, copy.id] as const))
  const out: string[] = []
  for (const fileId of fileIds) {
    const file = ours.get(fileId)
    if (!file || have.has(fileId)) {
      out.push(have.get(fileId) ?? fileId)
      continue
    }
    const kind = (CHAT_FILE_KINDS as readonly string[]).includes(file.kind) ? file.kind : 'ATTACHMENT'
    const prepared = await prepareFileCopy(processFiles(), caller, fileId, { companyId: workOrder.companyId, recordType: 'WorkOrder', recordId: workOrder.id, kind, visibility: ['OFFICE', 'FLOOR'], floorSiteId: workOrder.siteId, partyId: null })
    const { result } = await command(caller, { name: 'threads.showFileToFloor', ...(idempotencyKey ? { idempotencyKey: `${idempotencyKey}:${workOrder.id}:${fileId}` } : {}), input: { fileId, workOrderId: workOrder.id } }, async (tools) => {
      const copy = await recordGeneratedFile(tools, prepared, { details: { shownToFloor: true, salesOrderId: orderId, sourceFileId: fileId } })
      // A voice message keeps its length.
      if (file.durationSeconds !== null) await tools.tx.storedFile.updateMany({ where: { id: copy.id, kind: 'AUDIO', durationSeconds: null }, data: { durationSeconds: file.durationSeconds } })
      return { id: copy.id }
    })
    out.push(result.id)
  }
  return out
}

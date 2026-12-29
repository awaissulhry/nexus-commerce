import { inWords, ConflictError, DomainError, ValidationError } from '@nexus/factory-domain/core/errors'
import { chatDoorWords } from '@nexus/factory-domain/threads/chat/words'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { knownContentOf, wordFor } from '../../files/known-content'
import { readOfficeReached, withRecordParty, type OfficeRow } from '../../files/files'
import { fileLivePartyId } from '../../files/record-scope'
import { normaliseVisibility } from '../../files/rules'

/**
 * The pictures that go with a message to the customer in the designer's wall: this one step, for these files of the order and its customer alone,
 * without the right to manage every file's sharing — the office's send of what a designer handed over (./passes.ts), and the own files of a
 * designer who may write (../replies.ts). Each is audited as every share, with what it was shown for, so the same act can hide it again.
 */
export interface FilesToShow {
  /** What they are shown for: the thing handed over, or the reply's own id. */
  readonly shownFor: string
  readonly record: { readonly type: string; readonly id: string }
  readonly partyId: string
  readonly fileIds: readonly string[]
  /** The person said that a file the factory has already is right for this customer. */
  readonly sameFileOk?: boolean
}

/** Shows these files of the record to its customer; one that is no current file of it, or not this customer's, refuses all. `only`: the others stay as they are. */
export async function showFiles(caller: CommandCaller, context: OfficeContext, input: FilesToShow, only: (file: OfficeRow) => boolean = () => true): Promise<void> {
  const { record, partyId } = input
  const show: { readonly file: OfficeRow; readonly visibility: string[] }[] = []
  for (const [index, fileId] of input.fileIds.entries()) {
    const file = await readOfficeReached(caller, fileId)
    if (file.recordType !== record.type || file.recordId !== record.id || file.status !== 'AVAILABLE') throw new ValidationError('A picture is no longer a file of this order.', [{ path: `body/attachments/${index}`, ...inWords('This picture is no longer a file of this order.', 'Questa immagine non è più tra i file di questo ordine.') }], 'Un’immagine non è più tra i file di questo ordine.')
    if ((file.visibility.includes('PARTNER') && file.partyId === partyId) || !only(file)) continue
    const sharing = await withRecordParty(caller, file, { visibility: normaliseVisibility([...file.visibility, 'PARTNER']), companyId: file.companyId, floorSiteId: file.floorSiteId, partyId }, 'body')
    if (sharing.partyId !== partyId) throw new ValidationError('A picture is not this customer’s.', [{ path: `body/attachments/${index}`, ...inWords('This picture is not of this customer.', 'Questa immagine non è di questo cliente.') }], 'Un’immagine non è di questo cliente.')
    show.push({ file, visibility: [...sharing.visibility] })
  }
  if (show.length === 0) return
  // The one step every file passes on its way to a customer in the chat: another customer's content is never shown in silence.
  const known = await caller.withClient((client) => knownContentOf(client, show.map(({ file }) => file), { partyId, writerId: context.actorId }))
  const words = new Map(show.map(({ file }) => [file.id, wordFor(actorOf(context), { companyId: file.companyId, partyId }, known.get(file.id)!.anothers)] as const))
  const held = show.find(({ file }) => words.get(file.id) === 'STAYS') ?? show.find(({ file }) => words.get(file.id) === 'ASK' && input.sameFileOk !== true)
  if (held) {
    const code = words.get(held.file.id) === 'ASK' ? 'SAME_FILE_ASK' : 'SAME_FILE_HERE'
    const said = chatDoorWords(code, 'office', 'en')
    throw new DomainError('conflict', said, [{ path: `refusal/${code}`, message: said }, { path: `body/attachments/${input.fileIds.indexOf(held.file.id)}`, message: said }])
  }
  await command(caller, { name: 'threads.designerPass.show', input: { shownFor: input.shownFor, fileIds: show.map(({ file }) => file.id) } }, async (tools) => {
    for (const { file, visibility } of show) {
      const moved = await tools.tx.storedFile.updateMany({ where: { id: file.id, version: file.version, status: 'AVAILABLE' }, data: { visibility: visibility as OfficeRow['visibility'], partyId, version: { increment: 1 }, updatedAt: tools.now } })
      if (moved.count === 0) throw new ConflictError('A picture changed meanwhile. Read it again.', 'Un’immagine è cambiata nel frattempo: va riletta.')
      tools.audit({ action: 'files.setVisibility', recordType: 'StoredFile', recordId: file.id, companyId: file.companyId, before: { visibility: file.visibility, partyId: file.partyId }, after: { visibility, partyId, shownFor: input.shownFor, ...(input.sameFileOk ? { sameFileOk: true } : {}) } })
      tools.emit({ type: 'file.visibility_changed', subject: file.id, companyId: file.companyId, payload: { fileId: file.id, recordType: file.recordType, recordId: file.recordId, audiences: visibility, partyId: await fileLivePartyId(tools.tx, context.tenantId, file) } })
    }
    return null
  })
}

/** Whether another message to the customer carries this file: one that went, or a mail in its ten seconds. A mail that was taken back carries nothing. */
async function carriedElsewhere(tx: CommandTools['tx'], fileId: string, exceptMessageId: string | null | undefined): Promise<boolean> {
  const carriers = (await tx.message.findMany({ where: { audience: 'PARTNER', attachmentFileIds: { has: fileId }, ...(exceptMessageId ? { id: { not: exceptMessageId } } : {}) }, select: { id: true } })).map((message) => message.id)
  if (carriers.length === 0) return false
  const back = new Set((await tx.emailOutbound.findMany({ where: { messageId: { in: carriers }, status: 'WITHDRAWN' }, select: { messageId: true } })).map((mail) => mail.messageId))
  return carriers.some((id) => !back.has(id))
}

/** What this act showed is the office's again — but for a file that another message to the customer carries. */
export async function hideFiles(tools: CommandTools, input: FilesToShow & { readonly companyId: string | null; readonly exceptMessageId?: string | null }): Promise<void> {
  const { tx } = tools
  if (input.fileIds.length === 0) return
  const shares = await tx.auditLog.findMany({ where: { action: 'files.setVisibility', recordType: 'StoredFile', recordId: { in: [...input.fileIds] }, after: { path: ['shownFor'], equals: input.shownFor } }, orderBy: { at: 'desc' }, select: { recordId: true, before: true } })
  const done = new Set<string>()
  for (const share of shares) {
    const before = (share.before ?? {}) as { visibility?: OfficeRow['visibility']; partyId?: string | null }
    const fileId = share.recordId
    if (!fileId || !before.visibility || done.has(fileId)) continue
    done.add(fileId)
    if (await carriedElsewhere(tx, fileId, input.exceptMessageId)) continue
    const hidden = await tx.storedFile.updateMany({ where: { id: fileId, partyId: input.partyId, visibility: { has: 'PARTNER' } }, data: { visibility: before.visibility, partyId: before.partyId ?? null, version: { increment: 1 }, updatedAt: tools.now } })
    if (hidden.count > 0) tools.audit({ action: 'files.setVisibility', recordType: 'StoredFile', recordId: fileId, companyId: input.companyId, after: { visibility: before.visibility, partyId: before.partyId ?? null, hiddenAgainFor: input.shownFor } })
  }
}

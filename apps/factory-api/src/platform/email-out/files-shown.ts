import { ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { command, type CommandCaller, type CommandTools } from '../../core/command'
import type { OfficeContext } from '../../core/context'
import { standingShares } from '../threads/chat/unsent-files'
import { hideFiles, showFiles, type FilesToShow } from '../threads/designer/show-files'
import { showProblemsOf } from '../threads/replies'
import type { RecordRef } from '../threads/threads'

/**
 * The files of an e-mail that are still the office's own: they go by the one rule of the chat (../threads/replies.ts: who may share files; who manages
 * the customer's orders, their own new ones; what the factory has already is asked about), and the customer is shown them as the mail is written. The
 * mail not written, or taken back in its ten seconds: they are the office's again. Until the mail leaves they stand in no list of the customer's
 * (../threads/chat/unsent-files.ts filesOfWaitingMails).
 */

/** Written on the mail, so that its Undo finds what it showed. */
const SHOWN_ACTION = 'email.showFiles'

export interface MailFiles extends FilesToShow {
  readonly companyId: string | null
}

/** Shows the files that are the office's own; null: none is. Refused in words, nothing written, when one may not go. */
export async function showForMail(caller: CommandCaller, context: OfficeContext, record: RecordRef, scope: { readonly companyId?: string | null; readonly partyId?: string | null }, body: { readonly attachments?: readonly string[] | undefined; readonly sameFileOk?: boolean | undefined }): Promise<MailFiles | null> {
  const all = [...new Set(body.attachments ?? [])]
  const partyId = scope.partyId ?? null
  if (all.length === 0 || partyId === null) return null
  const issues = await caller.withClient(async (client) => {
    const own = new Set((await client.storedFile.findMany({ where: { id: { in: all }, recordType: record.type, recordId: record.id, partyId: null }, select: { id: true } })).map((file) => file.id))
    const going = all.filter((id) => own.has(id))
    const held = going.length === 0 ? [] : await showProblemsOf(client, context, record, going, body.sameFileOk === true)
    // Said at the file's own place in the mail.
    return { going, held: held.map((issue) => ({ ...issue, path: issue.path.replace(/^body\/attachments\/(\d+)$/, (_all, at: string) => `body/attachments/${all.indexOf(going[Number(at)]!)}`) })) }
  })
  if (issues.held.length > 0) throw new ValidationError('The mail is not valid.', issues.held, 'L’e-mail non va bene.')
  if (issues.going.length === 0) return null
  const shown = { shownFor: newId(), record, partyId, fileIds: issues.going, companyId: scope.companyId ?? null }
  await showFiles(caller, context, { ...shown, sameFileOk: body.sameFileOk === true })
  return shown
}

/** Inside the send's command: the mail keeps what it showed. */
export function keepShown(tools: Pick<CommandTools, 'audit'>, outbound: { readonly id: string; readonly companyId: string | null }, shown: MailFiles | null): void {
  if (shown) tools.audit({ action: SHOWN_ACTION, recordType: 'EmailOutbound', recordId: outbound.id, companyId: outbound.companyId, after: { shownFor: shown.shownFor, partyId: shown.partyId, fileIds: [...shown.fileIds] } })
}

/** The mail was not written, or this press was answered before (its mail may be taken back since). */
export async function hideNotSent(caller: CommandCaller, shown: MailFiles | null): Promise<void> {
  if (!shown) return
  await command(caller, { name: 'threads.designerPass.hideAgain', input: { shownFor: shown.shownFor } }, async (tools) => {
    await hideFiles(tools, shown)
    tools.audit({ recordType: shown.record.type, recordId: shown.record.id, companyId: shown.companyId, after: { shownFor: shown.shownFor, notSent: true } })
    return null
  })
}

/**
 * Inside the Undo's command: what this mail carried and a mail showed is the office's again, but for what another message to the customer carries. The
 * mail that showed it may be another one, taken back before this. What somebody shared by hand stays shared.
 */
export async function hideTakenBack(tools: CommandTools, record: RecordRef, mail: { readonly id: string; readonly messageId: string; readonly companyId: string | null }): Promise<void> {
  const { tx } = tools
  const files = (await tx.message.findUnique({ where: { id: mail.messageId }, select: { attachmentFileIds: true } }))?.attachmentFileIds ?? []
  if (files.length === 0) return
  const carriers = await tx.message.findMany({ where: { thread: { recordType: record.type, recordId: record.id }, attachmentFileIds: { hasSome: files } }, select: { id: true } })
  const mails = await tx.emailOutbound.findMany({ where: { messageId: { in: carriers.map((message) => message.id) } }, select: { id: true } })
  const kept = await tx.auditLog.findMany({ where: { action: SHOWN_ACTION, recordType: 'EmailOutbound', recordId: { in: mails.map((one) => one.id) } }, select: { after: true } })
  const standing = await standingShares(tx, files)
  for (const { after } of kept) {
    const { shownFor, partyId, fileIds } = (after ?? {}) as { shownFor?: string; partyId?: string; fileIds?: string[] }
    if (!shownFor || !partyId) continue
    const shown = (fileIds ?? []).filter((id) => files.includes(id) && standing.get(id) === shownFor)
    await hideFiles(tools, { shownFor, record, partyId, fileIds: shown, companyId: mail.companyId, exceptMessageId: mail.messageId })
  }
}

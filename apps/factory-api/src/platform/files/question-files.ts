import { saidAlways, ConflictError } from '@nexus/factory-domain/core/errors'
import type { CommandTools } from '../../core/command'

/**
 * What a customer reads in a question (or read when they answered it) stays as it is: their yes is for those pictures and papers. None is changed,
 * renamed, taken away or put beside them: another picture is another question. A file of the question that only the office reads (the customer's mail an
 * answer was recorded from) comes and goes as any other.
 */
const STAYS = saidAlways('The customer reads the files of this question: they stay as they are. Take the question back and ask again with the new file.', 'Il cliente legge i file di questa domanda: restano come sono. Ritira la domanda e falla di nuovo con il file nuovo.')
const isShown = (file: { readonly recordType: string; readonly visibility: readonly string[] }): boolean =>
  file.recordType === 'ApprovalRequest' && file.visibility.some((audience) => audience === 'PARTNER' || audience === 'LINK')

/** `file`: what somebody wants to change, or to put beside a question's files. */
export function questionFileStays(file: { readonly recordType: string; readonly visibility: readonly string[] }): void {
  if (isShown(file)) throw new ConflictError(STAYS)
}

/** Who reads a question's file: it may always become the office's own again (a wrong picture is taken back at once); it is never shown anew. */
export function questionFileOnlyNarrows(before: { readonly recordType: string; readonly visibility: readonly string[] }, after: readonly string[]): void {
  if (isShown({ recordType: before.recordType, visibility: after.filter((audience) => !before.visibility.includes(audience)) })) throw new ConflictError(STAYS)
}

/**
 * A question that is taken back takes its files with it, in the same command; so does one that is over, when the office says so, or a design when its next one is asked after a no.
 * They are the office's again, and the customer opens none of them any more
 * (the wrong picture may be another customer's). They stay for the office and its history. A deleted one opens for nobody and changes no more.
 */
export async function takeQuestionFilesBack(tools: Pick<CommandTools, 'tx' | 'audit' | 'emit'>, requestId: string): Promise<number> {
  const files = await tools.tx.storedFile.findMany({ where: { recordType: 'ApprovalRequest', recordId: requestId, status: { not: 'DELETED' }, visibility: { hasSome: ['PARTNER', 'LINK'] } }, select: { id: true, companyId: true, recordType: true, recordId: true, visibility: true, partyId: true } })
  for (const file of files) {
    await tools.tx.storedFile.update({ where: { id: file.id }, data: { visibility: ['OFFICE'], partyId: null, floorSiteId: null, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'files.setVisibility', recordType: 'StoredFile', recordId: file.id, companyId: file.companyId, before: { visibility: file.visibility, partyId: file.partyId }, after: { visibility: ['OFFICE'], partyId: null, questionTakenBack: requestId } })
    tools.emit({ type: 'file.visibility_changed', subject: file.id, companyId: file.companyId, payload: { fileId: file.id, recordType: file.recordType, recordId: file.recordId, audiences: ['OFFICE'], partyId: file.partyId } })
  }
  return files.length
}

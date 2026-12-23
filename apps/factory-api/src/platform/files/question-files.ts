import { ConflictError } from '@nexus/factory-domain/core/errors'

/**
 * What a customer reads in a question (or read when they answered it) stays as it is: their yes is for those pictures and papers. None is changed,
 * renamed, taken away or put beside them: another picture is another question. A file of the question that only the office reads (the customer's mail an
 * answer was recorded from) comes and goes as any other.
 */
const isShown = (file: { readonly recordType: string; readonly visibility: readonly string[] }): boolean =>
  file.recordType === 'ApprovalRequest' && file.visibility.some((audience) => audience === 'PARTNER' || audience === 'LINK')

/** `files`: the file as it is, and as it would be (a change of who reads it). */
export function questionFileStays(...files: readonly { readonly recordType: string; readonly visibility: readonly string[] }[]): void {
  if (files.some(isShown)) throw new ConflictError('The customer reads the files of this question: they stay as they are. Take the question back and ask again with the new file.')
}

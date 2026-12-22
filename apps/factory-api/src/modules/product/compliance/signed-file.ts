import { DomainError } from '@nexus/factory-domain/core/errors'
import type { CommandCaller } from '../../../core/command'
import { PDF_CREATOR } from '../../../platform/documents/pdf'
import { storeCall } from '../../../platform/files/files'
import { processFiles } from '../../../platform/files/service'
import { TooLargeObjectError } from '../../../platform/files/port'

/**
 * A signed paper is looked into before it counts: until here only the browser had said what it is. A picture with the name of a PDF is no
 * paper; and the app's own draft, given back as it was printed, is no signed one (a draft signed by hand comes back as a scan, one signed on
 * the screen carries its signature: both are taken).
 */
export function signedFileProblem(bytes: Buffer): 'NOT_PDF' | 'OWN_DRAFT' | null {
  if (!bytes.subarray(0, 1024).includes('%PDF-')) return 'NOT_PDF'
  return bytes.includes(`(${PDF_CREATOR})`) && !bytes.includes('/ByteRange') ? 'OWN_DRAFT' : null
}

const WORDS = {
  NOT_PDF: 'This file is not a PDF inside, whatever its name says: scan or save the signed paper as a PDF.',
  OWN_DRAFT: 'This is the draft the app made, without a signature: sign it, then add the signed one.',
} as const

/** Refused before the upload is confirmed: a file that is refused here never was the paper in force. */
export async function assertSignedFile(caller: CommandCaller, file: { readonly storeAccountId: string; readonly storageKey: string; readonly sizeBytes: number }): Promise<void> {
  const bytes = await storeCall(() => processFiles().storage.read(caller, file.storeAccountId, file.storageKey, file.sizeBytes)).catch((error: unknown) => {
    // Larger than announced: the confirming itself says so and puts it aside.
    if (error instanceof TooLargeObjectError) return null
    throw error
  })
  const problem = bytes ? signedFileProblem(bytes) : null
  if (problem) throw new DomainError('conflict', WORDS[problem], [{ path: `refusal/${problem}`, message: WORDS[problem] }])
}

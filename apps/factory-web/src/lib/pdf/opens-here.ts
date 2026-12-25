import type { PdfDocumentLike } from '@nexus/ui/components/PdfViewer/index'

/**
 * How a PDF opens here, without a word from anybody:
 *   YES        it is shown and it prints
 *   NO_PRINT   it is shown, and it is locked against printing: a browser prints nothing of it, and says nothing
 *   PASSWORD   it asks for a password: it is drawn nowhere and printed by nobody here
 *   DAMAGED    it is no PDF that anybody can open
 *   UNREAD     this page could not look at it (its own code did not load): nothing is said about the file
 * Browser only.
 */
export type Opens = 'YES' | 'NO_PRINT' | 'PASSWORD' | 'DAMAGED' | 'UNREAD'
/** Of the permissions that a PDF gives: to print it. */
const PRINT = 0x04
/** What PDF.js says of a file itself, by the name of its error. */
const OF_THE_FILE: Readonly<Record<string, Opens>> = { PasswordException: 'PASSWORD', InvalidPDFException: 'DAMAGED', FormatError: 'DAMAGED' }

export async function opensHere(bytes: Uint8Array): Promise<Opens> {
  try {
    // Fetched when a PDF is looked at, and not before: a page that only may send one stays light.
    const [{ openPdf }, { loadPdfJs }] = await Promise.all([import('@nexus/ui/components/PdfViewer/index'), import('./load-pdfjs')])
    const document = (await openPdf(loadPdfJs, bytes.slice()).promise) as PdfDocumentLike & { readonly getPermissions?: () => Promise<readonly number[] | null> }
    try {
      const allowed = (await document.getPermissions?.()) ?? null
      return allowed === null || allowed.includes(PRINT) ? 'YES' : 'NO_PRINT'
    } finally {
      void document.destroy?.()
    }
  } catch (error) {
    return (error instanceof Error ? OF_THE_FILE[error.name] : undefined) ?? 'UNREAD'
  }
}

/** The file asks for a password: it goes nowhere, and the person reads what to do. */
export class AsksPassword extends Error {
  constructor(readonly fileName: string) {
    super('The PDF asks for a password.')
  }
}
/** Before a design goes up. A PDF that does not open for another reason goes on: only the person knows whether it is right. */
export async function refusePassword(file: File): Promise<void> {
  if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) return
  if ((await opensHere(new Uint8Array(await file.arrayBuffer()))) === 'PASSWORD') throw new AsksPassword(file.name)
}
